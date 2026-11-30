"""Blueprint for REST API v1 endpoints (tagging, streaming, metadata search, health)."""

import json
import queue
import threading
from flask import Blueprint, request, jsonify, Response

from tagger_app.config import is_safe_cbz_path
from tagger_app.scheduler.state import scheduler_config, scheduler_status
from tagger_app.persistence.scan_logs import write_scan_log
from tagger_app.persistence.tracking_db import mark_as_enhanced
from tagger_app.core.comicinfo import generate_comic_info_xml, write_comic_info
from tagger_app.core.tagger import process_single_cbz_file
from tagger_app.continuity.enricher import enrich_with_continuity

from tagger_app.core.metadata import normalize_metadata
from tagger_app.blueprints.search_dispatch import execute_external_search
from tagger_app.sources.comicvine import search_comicvine_multi
from tagger_app.sources.gcd import search_gcd_multi
from tagger_app.sources.lcg import search_lcg_multi
from tagger_app.sources.metron import search_metron_multi
from tagger_app.sources.goodreads import search_goodreads_multi
from tagger_app.sources.blackwells import search_blackwells_multi
from tagger_app.sources.waterstones import search_waterstones_multi
from tagger_app.sources.googlebooks import search_googlebooks_multi
from tagger_app.sources.amazon import search_amazon_multi
from tagger_app.sources.forbiddenplanet import search_forbiddenplanet_multi
from tagger_app.sources.mangadex import search_mangadex_multi
from tagger_app.sources.hardcover import search_hardcover_multi
from tagger_app.sources.openlibrary import search_openlibrary_multi
from tagger_app.sources.bedetheque import search_bedetheque_multi

api_v1_bp = Blueprint('api_v1', __name__)


def _extract_tag_request_params(data):
    """Extract normalized tagging credentials and options from an API request payload."""
    return {
        "comicvine_api_key": data.get("comicvine_api_key") or scheduler_config.get("comicvine_api_key"),
        "google_books_api_key": data.get("google_books_api_key") or scheduler_config.get("google_books_api_key"),
        "hardcover_api_key": data.get("hardcover_api_key") or scheduler_config.get("hardcover_api_key"),
        "metron_user": data.get("metron_user") or scheduler_config.get("metron_user"),
        "metron_pass": data.get("metron_pass") or scheduler_config.get("metron_pass"),
        "lower_threshold": float(data.get("lower_threshold") or scheduler_config.get("lower_threshold", 0.80)),
        "upper_threshold": float(data.get("upper_threshold") or scheduler_config.get("upper_threshold", 0.90)),
        "enabled_fields": scheduler_config.get("selected_fields"),
        "enabled_sources": data.get("enabled_sources") or scheduler_config.get("enabled_sources"),
        "force_reprocess": bool(data.get("force_reprocess", scheduler_config.get("force_reprocess", False))),
        "metadata_storage": data.get("metadata_storage") or scheduler_config.get("metadata_storage", "sidecar"),
        "publisher_codex": data.get("publisher_codex"),
        "cover_path": data.get("cover_path"),
    }


@api_v1_bp.route('/api/health', methods=['GET'])
def api_health():
    return jsonify({"status": "ok", "version": "1.0"})


@api_v1_bp.route('/api/homepage', methods=['GET'])
def homepage_widget():
    """Returns a JSON object compatible with the 'Homepage' dashboard custom widget."""
    history = scheduler_status.get("history", [])
    total_tagged = sum(h.get("tagged_count", 0) for h in history)

    status_text = "Idle"
    if scheduler_status.get("is_running"):
        status_text = "Scanning..."
    elif scheduler_config.get("enabled"):
        status_text = "Scheduled"

    return jsonify([
        {"label": "Status", "value": status_text},
        {"label": "Total Tagged", "value": total_tagged},
        {"label": "History", "value": len(history)}
    ])


@api_v1_bp.route('/api/tag-file', methods=['POST'])
def api_tag_file():
    data = request.json or {}
    file_path = data.get("path")
    if not is_safe_cbz_path(file_path):
        return jsonify({"error": "Invalid or unsupported .cbz file path."}), 400

    try:
        params = _extract_tag_request_params(data)
        skip_scan_log = bool(data.get("skip_scan_log", False))

        res = process_single_cbz_file(file_path=file_path, **params)

        if not skip_scan_log:
            write_scan_log(
                scan_type="single",
                target=file_path,
                total_files=1,
                tagged_count=1 if res.get("status") == "tagged" else 0,
                skipped_count=1 if res.get("status") in ["skipped", "review"] else 0,
                failed_count=1 if res.get("status") == "failed" else 0,
                results=[res]
            )

        return jsonify(res)
    except Exception as e:
        print(f"[-] Error tagging file: {e}")
        return jsonify({"error": "File tagging failed"}), 500


@api_v1_bp.route('/api/tag-file-stream', methods=['POST'])
def api_tag_file_stream():
    data = request.json or {}
    file_path = data.get("path")
    if not is_safe_cbz_path(file_path):
        return jsonify({"error": "Invalid or unsupported .cbz file path."}), 400

    def generate():
        event_q = queue.Queue()

        def prog_cb(filename, source, msg, score=None):
            try:
                event_q.put({"type": "progress", "source": source, "message": msg, "score": score})
            except Exception:
                pass

        worker_res = {}
        worker_err = {}

        def run_worker():
            try:
                params = _extract_tag_request_params(data)
                skip_scan_log = bool(data.get("skip_scan_log", False))

                res = process_single_cbz_file(file_path=file_path, on_progress=prog_cb, **params)
                worker_res["result"] = res

                if not skip_scan_log:
                    write_scan_log(
                        scan_type="single",
                        target=file_path,
                        total_files=1,
                        tagged_count=1 if res.get("status") == "tagged" else 0,
                        skipped_count=1 if res.get("status") in ["skipped", "review"] else 0,
                        failed_count=1 if res.get("status") == "failed" else 0,
                        results=[res]
                    )
            except Exception as e:
                worker_err["error"] = str(e)
            finally:
                event_q.put({"type": "done"})

        worker_thread = threading.Thread(target=run_worker, daemon=True)
        worker_thread.start()

        while True:
            try:
                ev = event_q.get(timeout=0.4)
                if ev.get("type") == "done":
                    break
                yield f"data: {json.dumps(ev)}\n\n"
            except queue.Empty:
                if not worker_thread.is_alive() and event_q.empty():
                    break
                yield ": keepalive\n\n"

        worker_thread.join(timeout=5.0)

        if "error" in worker_err:
            yield f"data: {json.dumps({'type': 'error', 'error': worker_err['error']})}\n\n"
        elif "result" in worker_res:
            yield f"data: {json.dumps({'type': 'result', 'data': worker_res['result']})}\n\n"

    return Response(generate(), mimetype='text/event-stream')


@api_v1_bp.route('/api/apply-tag', methods=['POST'])
def api_apply_tag():
    data = request.json or {}
    file_path = data.get("path")
    metadata = data.get("metadata")
    if not is_safe_cbz_path(file_path):
        return jsonify({"error": "Invalid or unsupported .cbz file path."}), 400
    if not metadata:
        return jsonify({"error": "Metadata is required."}), 400

    metadata_storage = data.get("metadata_storage") or scheduler_config.get("metadata_storage", "archive")
    try:
        if not metadata.get("story_arc"):
            enrich_with_continuity(metadata, file_path)
        xml_str = generate_comic_info_xml(metadata, enabled_fields=scheduler_config.get("selected_fields"))
        write_comic_info(file_path, xml_str, metadata_storage)
        mark_as_enhanced(file_path, [metadata.get("source_url") or "Unknown"])
        return jsonify({"success": True})
    except Exception as e:
        print(f"[-] Error applying tag: {e}")
        return jsonify({"error": "Failed to apply tag"}), 500


@api_v1_bp.route('/api/search', methods=['POST'])
def api_search_external():
    data = request.json or {}
    source = str(data.get("source") or "").strip().lower()

    search_fns = {
        "comicvine": search_comicvine_multi,
        "gcd": search_gcd_multi,
        "lcg": search_lcg_multi,
        "metron": search_metron_multi,
        "goodreads": search_goodreads_multi,
        "blackwells": search_blackwells_multi,
        "waterstones": search_waterstones_multi,
        "googlebooks": search_googlebooks_multi,
        "amazon": search_amazon_multi,
        "forbiddenplanet": search_forbiddenplanet_multi,
        "mangadex": search_mangadex_multi,
        "hardcover": search_hardcover_multi,
        "openlibrary": search_openlibrary_multi,
        "bedetheque": search_bedetheque_multi,
    }

    try:
        status_code, payload = execute_external_search(data, scheduler_config, search_fns)
        if status_code != 200:
            return jsonify(payload), status_code

        publisher_codex = data.get("publisher_codex")
        normalized = []
        for r in payload:
            if r:
                src = r.get("source") or source
                norm = normalize_metadata(r, codex=publisher_codex)
                norm["source"] = src
                normalized.append(norm)

        return jsonify(normalized)
    except Exception as e:
        print(f"[-] Search error: {e}")
        return jsonify({"error": "Search failed"}), 500
