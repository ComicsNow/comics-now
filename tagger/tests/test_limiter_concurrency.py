"""Concurrency tests for the per-domain rate limiter."""
import threading
import time

from tagger_app.core.limiter import DomainRateLimiter


def _run_together(calls):
    threads = [threading.Thread(target=call) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=5)
    assert not any(thread.is_alive() for thread in threads)


def test_waiting_on_one_domain_does_not_delay_another():
    limiter = DomainRateLimiter()
    limiter.set_domain_delay("slow.example", 0.6)
    limiter.wait_for_domain("slow.example", jitter=False)
    slow_is_waiting = threading.Event()
    finished = {}

    def slow():
        limiter.wait_for_domain(
            "slow.example", jitter=False, on_wait=lambda _msg: slow_is_waiting.set())
        finished["slow"] = time.monotonic()

    def fast():
        assert slow_is_waiting.wait(timeout=2)
        start = time.monotonic()
        limiter.wait_for_domain("fast.example", jitter=False)
        finished["fast_wait"] = time.monotonic() - start
        finished["fast"] = time.monotonic()

    _run_together([slow, fast])

    assert finished["fast_wait"] < 0.2
    assert finished["fast"] < finished["slow"]


def test_concurrent_requests_to_one_domain_stay_spaced_out():
    limiter = DomainRateLimiter()
    limiter.set_domain_delay("same.example", 0.2)
    times = []

    def call():
        limiter.wait_for_domain("same.example", jitter=False)
        times.append(time.monotonic())

    _run_together([call] * 5)

    times.sort()
    gaps = [later - earlier for earlier, later in zip(times, times[1:])]
    assert len(gaps) == 4
    assert min(gaps) >= 0.17
