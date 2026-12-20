"""External metadata search dispatcher for /api/search.

Supports concurrent "all" fan-out and single-provider lookups across all 14
metadata sources (including MangaDex, Hardcover, Open Library, and Bédéthèque),
accepting optional year, volume/issue_number, and isbn filters.
"""
from concurrent.futures import ThreadPoolExecutor, wait

DEFAULT_SEARCH_TIMEOUT = 15.0


def _append_results(dest, items, src_name):
    for item in (items or []):
        if isinstance(item, dict):
            item.setdefault("source", src_name)
            dest.append(item)


def _call_gcd(fn_gcd, query, gcd_user, gcd_pass, cv_key, metron_user, metron_pass):
    try:
        return fn_gcd(
            query,
            gcd_user=gcd_user,
            gcd_pass=gcd_pass,
            comicvine_api_key=cv_key,
            metron_user=metron_user,
            metron_pass=metron_pass,
        )
    except TypeError:
        try:
            return fn_gcd(
                query,
                comicvine_api_key=cv_key,
                metron_user=metron_user,
                metron_pass=metron_pass,
            )
        except TypeError:
            return fn_gcd(query)


def _call_with_optional_kwargs(fn, query, **kwargs):
    """Call a provider search function, falling back gracefully for monkeypatched stubs."""
    filtered = {k: v for k, v in kwargs.items() if v is not None and v != ""}
    if not filtered:
        return fn(query)
    try:
        return fn(query, **filtered)
    except TypeError:
        return fn(query)


def execute_external_search(data, scheduler_config, search_fns):
    """Execute /api/search dispatch and return (status_code, results_or_error_dict)."""
    source = str(data.get("source") or "").strip().lower()
    query = str(data.get("query") or "").strip()
    if not source or not query:
        return 400, {"error": "source and query are required."}

    year = data.get("year")
    volume = data.get("volume") or data.get("issue_number") or data.get("issueNumber")
    isbn = data.get("isbn")

    cv_key = data.get("comicvine_api_key") or scheduler_config.get("comicvine_api_key")
    gb_key = data.get("google_books_api_key") or scheduler_config.get("google_books_api_key")
    hc_key = data.get("hardcover_api_key") or scheduler_config.get("hardcover_api_key")
    metron_user = data.get("metron_user") or scheduler_config.get("metron_user")
    metron_pass = data.get("metron_pass") or scheduler_config.get("metron_pass")
    gcd_user = data.get("gcd_user") or scheduler_config.get("gcd_user")
    gcd_pass = data.get("gcd_pass") or scheduler_config.get("gcd_pass")

    fn_cv = search_fns["comicvine"]
    fn_gcd = search_fns["gcd"]
    fn_lcg = search_fns["lcg"]
    fn_metron = search_fns["metron"]
    fn_goodreads = search_fns["goodreads"]
    fn_blackwells = search_fns["blackwells"]
    fn_waterstones = search_fns["waterstones"]
    fn_googlebooks = search_fns["googlebooks"]
    fn_amazon = search_fns["amazon"]
    fn_forbiddenplanet = search_fns["forbiddenplanet"]
    fn_mangadex = search_fns["mangadex"]
    fn_hardcover = search_fns["hardcover"]
    fn_openlibrary = search_fns["openlibrary"]
    fn_bedetheque = search_fns["bedetheque"]

    results = []

    if source == "all":
        sources_to_run = [
            ("gcd", lambda: _call_gcd(fn_gcd, query, gcd_user, gcd_pass, cv_key, metron_user, metron_pass)),
            ("lcg", lambda: fn_lcg(query)),
            ("forbiddenplanet", lambda: fn_forbiddenplanet(query)),
            ("googlebooks", lambda: _call_with_optional_kwargs(fn_googlebooks, query, api_key=gb_key)),
            ("goodreads", lambda: fn_goodreads(query)),
            ("blackwells", lambda: fn_blackwells(query)),
            ("waterstones", lambda: fn_waterstones(query)),
            ("amazon", lambda: fn_amazon(query)),
            ("mangadex", lambda: _call_with_optional_kwargs(fn_mangadex, query, year=year, volume=volume)),
            ("openlibrary", lambda: _call_with_optional_kwargs(fn_openlibrary, query, year=year, isbn=isbn)),
            ("bedetheque", lambda: _call_with_optional_kwargs(fn_bedetheque, query, year=year, volume=volume, isbn=isbn)),
        ]

        if cv_key:
            sources_to_run.append(("comicvine", lambda: fn_cv(query, cv_key)))
        if metron_user and metron_pass:
            sources_to_run.append(("metron", lambda: _call_with_optional_kwargs(
                lambda q, **kw: fn_metron(q, metron_user, metron_pass, **kw), query, year=year
            )))
        if hc_key:
            sources_to_run.append(("hardcover", lambda: _call_with_optional_kwargs(
                fn_hardcover, query, api_key=hc_key, year=year, isbn=isbn
            )))

        raw_timeout = data.get("timeout") or scheduler_config.get("search_timeout")
        try:
            search_timeout = float(raw_timeout) if raw_timeout is not None else DEFAULT_SEARCH_TIMEOUT
            if search_timeout <= 0:
                search_timeout = DEFAULT_SEARCH_TIMEOUT
        except (TypeError, ValueError):
            search_timeout = DEFAULT_SEARCH_TIMEOUT

        executor = ThreadPoolExecutor(max_workers=max(1, len(sources_to_run)))
        future_to_src = {}
        try:
            for src_name, fn in sources_to_run:
                try:
                    future_to_src[executor.submit(fn)] = src_name
                except RuntimeError as exc:
                    print(f"[-] Search source '{src_name}' skipped (executor unavailable): {exc}")
            if future_to_src:
                done, not_done = wait(future_to_src, timeout=search_timeout)
                for future in done:
                    src_name = future_to_src[future]
                    try:
                        _append_results(results, future.result(), src_name)
                    except Exception as exc:
                        print(f"[-] Search source '{src_name}' error: {exc}")
                for future in not_done:
                    future.cancel()
                    src_name = future_to_src[future]
                    print(f"[-] Search source '{src_name}' timed out after {search_timeout}s")
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    elif source in ("comicvine", "src-comicvine"):
        if not cv_key:
            return 400, {"error": "ComicVine API key not set"}
        _append_results(results, fn_cv(query, cv_key), "comicvine")

    elif source in ("gcd", "src-gcd"):
        res = _call_gcd(fn_gcd, query, gcd_user, gcd_pass, cv_key, metron_user, metron_pass)
        _append_results(results, res, "gcd")

    elif source in ("lcg", "src-lcg"):
        _append_results(results, fn_lcg(query), "lcg")

    elif source in ("metron", "src-metron"):
        try:
            res = fn_metron(query, metron_user, metron_pass, year=year)
        except TypeError:
            res = fn_metron(query, metron_user, metron_pass)
        _append_results(results, res, "metron")

    elif source in ("goodreads", "src-goodreads"):
        _append_results(results, fn_goodreads(query), "goodreads")

    elif source in ("blackwells", "src-blackwells"):
        _append_results(results, fn_blackwells(query), "blackwells")

    elif source in ("waterstones", "src-waterstones"):
        _append_results(results, fn_waterstones(query), "waterstones")

    elif source in ("googlebooks", "src-googlebooks", "google_books", "google-books"):
        _append_results(results, _call_with_optional_kwargs(fn_googlebooks, query, api_key=gb_key), "googlebooks")

    elif source in ("amazon", "src-amazon", "amz"):
        _append_results(results, fn_amazon(query), "amazon")

    elif source in ("forbiddenplanet", "src-forbiddenplanet", "fp"):
        _append_results(results, fn_forbiddenplanet(query), "forbiddenplanet")

    elif source in ("mangadex", "src-mangadex", "md"):
        _append_results(results, _call_with_optional_kwargs(fn_mangadex, query, year=year, volume=volume), "mangadex")

    elif source in ("hardcover", "src-hardcover", "hc"):
        if not hc_key:
            return 400, {"error": "Hardcover API token not set"}
        _append_results(results, _call_with_optional_kwargs(fn_hardcover, query, api_key=hc_key, year=year, isbn=isbn), "hardcover")

    elif source in ("openlibrary", "src-openlibrary", "open_library", "open-library", "ol"):
        _append_results(results, _call_with_optional_kwargs(fn_openlibrary, query, year=year, isbn=isbn), "openlibrary")

    elif source in ("bedetheque", "src-bedetheque", "bdgest", "bd"):
        _append_results(results, _call_with_optional_kwargs(fn_bedetheque, query, year=year, volume=volume, isbn=isbn), "bedetheque")

    else:
        return 400, {"error": f"Unsupported search source: {source}"}

    return 200, results
