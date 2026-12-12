#!/usr/bin/env python3
"""Google Places API (New) Text Search prospecting tool.

Fetches merchant lists (name, address, phone, website, Maps URI, status, types)
for target countries/cities and optionally flags duplicates against an existing
workbook or existing_index.json.

Built-in cost controls:
- Local query cache (.cache/places_api/) to avoid duplicate API calls (0 cost on hit)
- Monthly usage ledger (logs/places_api_usage.csv)
- Hard monthly cap (default 1,250 calls = 1,000 free + ~$8.75 billed, within $10/mo budget)
"""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = PROJECT_ROOT / ".cache" / "places_api"
USAGE_LOG = PROJECT_ROOT / "logs" / "places_api_usage.csv"

ENDPOINT = "https://places.googleapis.com/v1/places:searchText"
SKU_NAME = "Text Search Enterprise"
FREE_MONTHLY_CALLS = 1000
UNIT_COST_USD = 0.035  # $35 / 1,000 requests (Enterprise tier)
DEFAULT_MONTHLY_CAP = 1250  # 1,000 free + 250 paid (~$8.75, safely under $10/mo)
DEFAULT_CACHE_TTL_DAYS = 90

DEFAULT_FIELDS = [
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.nationalPhoneNumber",
    "places.internationalPhoneNumber",
    "places.websiteUri",
    "places.googleMapsUri",
    "places.businessStatus",
    "places.types",
    "nextPageToken",
]

USAGE_HEADERS = [
    "timestamp_utc",
    "month",
    "query",
    "region",
    "language",
    "page_size",
    "pages_requested",
    "api_calls",
    "results_count",
    "cached",
    "sku",
    "est_cost_usd",
]


KEY_ENV_NAMES = (
    "GOOGLE_PLACES_API_KEY",
    "GOOGLE_MAPS_DEMO_KEY",
    "GOOGLE_PLACES_API_KEY_FALLBACK",
    "GOOGLE_MAPS_API_KEY",
)


def _read_env_map() -> dict[str, str]:
    env_map: dict[str, str] = {}
    env_path = PROJECT_ROOT / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            val = v.strip().strip('"').strip("'")
            if val:
                env_map[k.strip()] = val
    return env_map


def load_api_keys() -> list[str]:
    env_map = _read_env_map()
    keys: list[str] = []

    def add_key(raw: str | None) -> None:
        if not raw:
            return
        for part in raw.split(","):
            k = part.strip()
            if k and k not in keys:
                keys.append(k)

    add_key(os.environ.get("GOOGLE_PLACES_API_KEYS"))
    add_key(env_map.get("GOOGLE_PLACES_API_KEYS"))
    for name in KEY_ENV_NAMES:
        add_key(os.environ.get(name))
        add_key(env_map.get(name))

    if not keys:
        raise RuntimeError(
            "Missing GOOGLE_PLACES_API_KEY. Set it in environment or .env at project root."
        )
    return keys


def load_api_key() -> str:
    return load_api_keys()[0]


def extract_domain(url: str) -> str:
    if not url:
        return ""
    s = url.strip().lower()
    if "://" not in s:
        s = "http://" + s
    host = urlparse(s).netloc.split(":")[0]
    if host.startswith("www."):
        host = host[4:]
    return host


def norm_name(name: str) -> str:
    s = (name or "").lower()
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    s = re.sub(r"\b(inc|incorporated|llc|llp|lp|ltd|limited|co|company|corp|corporation)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def load_dedup_index(path: Path | None) -> tuple[set[str], set[str]]:
    if not path or not path.exists():
        return set(), set()
    data = json.loads(path.read_text(encoding="utf-8"))
    return set(data.get("companies", [])), set(data.get("domains", []))


def current_month_str() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def read_monthly_usage(month: str | None = None, log_path: Path = USAGE_LOG) -> dict:
    target_month = month or current_month_str()
    calls = 0
    cache_hits = 0
    queries = 0
    if log_path.exists():
        with log_path.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                if row.get("month") == target_month:
                    queries += 1
                    c = int(row.get("api_calls") or 0)
                    calls += c
                    if str(row.get("cached", "")).lower() == "true":
                        cache_hits += 1
    billed_calls = max(0, calls - FREE_MONTHLY_CALLS)
    est_cost = round(billed_calls * UNIT_COST_USD, 4)
    return {
        "month": target_month,
        "api_calls": calls,
        "cache_hits": cache_hits,
        "total_queries": queries,
        "free_tier_calls": FREE_MONTHLY_CALLS,
        "free_tier_remaining": max(0, FREE_MONTHLY_CALLS - calls),
        "billed_calls": billed_calls,
        "est_billed_usd": est_cost,
    }


def append_usage_log(
    *,
    query: str,
    region: str,
    language: str,
    page_size: int,
    pages_requested: int,
    api_calls: int,
    results_count: int,
    cached: bool,
    prev_monthly_calls: int,
    log_path: Path = USAGE_LOG,
) -> float:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    need_header = not log_path.exists() or log_path.stat().st_size == 0

    prev_billed = max(0, prev_monthly_calls - FREE_MONTHLY_CALLS)
    new_billed = max(0, (prev_monthly_calls + api_calls) - FREE_MONTHLY_CALLS)
    delta_cost = round((new_billed - prev_billed) * UNIT_COST_USD, 4)

    now = datetime.now(timezone.utc)
    row = {
        "timestamp_utc": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "month": now.strftime("%Y-%m"),
        "query": query,
        "region": region.upper() if region else "",
        "language": language.lower() if language else "",
        "page_size": page_size,
        "pages_requested": pages_requested,
        "api_calls": api_calls,
        "results_count": results_count,
        "cached": "true" if cached else "false",
        "sku": SKU_NAME,
        "est_cost_usd": f"{delta_cost:.4f}",
    }
    with log_path.open("a", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=USAGE_HEADERS)
        if need_header:
            w.writeheader()
        w.writerow(row)
    return delta_cost


def build_cache_key(
    text_query: str,
    region_code: str,
    language_code: str,
    page_size: int,
    max_pages: int,
    open_now: bool,
) -> str:
    norm_q = re.sub(r"\s+", " ", (text_query or "").strip().lower())
    key_obj = {
        "q": norm_q,
        "region": (region_code or "").strip().upper(),
        "lang": (language_code or "").strip().lower(),
        "page_size": min(max(page_size, 1), 20),
        "pages": min(max(max_pages, 1), 3),
        "open_now": bool(open_now),
    }
    raw = json.dumps(key_obj, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def load_cache(cache_key: str, ttl_days: int, cache_dir: Path = CACHE_DIR) -> list[dict] | None:
    path = cache_dir / f"{cache_key}.json"
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        cached_at = datetime.fromisoformat(data["cached_at"].replace("Z", "+00:00"))
        if ttl_days > 0 and datetime.now(timezone.utc) - cached_at > timedelta(days=ttl_days):
            return None
        return data.get("places", [])
    except Exception:
        return None


def save_cache(
    cache_key: str,
    params: dict,
    places: list[dict],
    api_calls: int,
    cache_dir: Path = CACHE_DIR,
) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{cache_key}.json"
    payload = {
        "cached_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "params": params,
        "api_calls_original": api_calls,
        "places": places,
    }
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def _is_quota_or_rate_limit_error(code: int, err_body: str) -> bool:
    if code == 429:
        return True
    if code in (400, 403):
        lower = err_body.lower()
        markers = (
            "resource_exhausted",
            "rate_limit_exceeded",
            "quota",
            "ratelimitexceeded",
            "quotaexceeded",
            "daily limit",
            "limit exceeded",
        )
        return any(m in lower for m in markers)
    return False


def search_places(
    api_key: str | None = None,
    text_query: str = "",
    region_code: str | None = None,
    language_code: str | None = None,
    page_size: int = 20,
    max_pages: int = 1,
    open_now: bool = False,
    api_keys: list[str] | None = None,
) -> tuple[list[dict], int]:
    keys = [k for k in (api_keys or ([api_key] if api_key else [])) if k]
    if not keys:
        raise RuntimeError("No Google Places API key provided.")

    results: list[dict] = []
    page_token: str | None = None
    api_calls = 0
    key_idx = 0

    for _ in range(max_pages):
        payload: dict = {
            "textQuery": text_query,
            "pageSize": min(max(page_size, 1), 20),
        }
        if region_code:
            payload["regionCode"] = region_code.upper()
        if language_code:
            payload["languageCode"] = language_code
        if open_now:
            payload["openNow"] = True
        if page_token:
            payload["pageToken"] = page_token

        body = None
        while key_idx < len(keys):
            current_key = keys[key_idx]
            req = urllib.request.Request(
                ENDPOINT,
                data=json.dumps(payload).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "X-Goog-Api-Key": current_key,
                    "X-Goog-FieldMask": ",".join(DEFAULT_FIELDS),
                },
            )
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as e:
                err_body = e.read().decode("utf-8", errors="replace")
                if _is_quota_or_rate_limit_error(e.code, err_body) and key_idx + 1 < len(keys):
                    next_idx = key_idx + 1
                    print(
                        f"[Places API] Key #{key_idx + 1} hit quota/rate limit "
                        f"(HTTP {e.code}), switching to Key #{next_idx + 1}",
                        file=sys.stderr,
                    )
                    key_idx = next_idx
                    continue
                raise RuntimeError(f"Places API HTTP {e.code}") from e

        if body is None:
            raise RuntimeError("All configured Google Places API keys exhausted.")

        api_calls += 1
        results.extend(body.get("places", []))
        page_token = body.get("nextPageToken")
        if not page_token:
            break

    return results, api_calls


def normalize_place(p: dict, ex_companies: set[str], ex_domains: set[str]) -> dict:
    name = (p.get("displayName") or {}).get("text", "")
    website = p.get("websiteUri", "")
    domain = extract_domain(website)
    is_dup = (norm_name(name) in ex_companies) or (bool(domain) and domain in ex_domains)
    return {
        "place_id": p.get("id", ""),
        "name": name,
        "address": p.get("formattedAddress", ""),
        "phone": p.get("internationalPhoneNumber") or p.get("nationalPhoneNumber") or "",
        "national_phone": p.get("nationalPhoneNumber", ""),
        "website": website,
        "domain": domain,
        "maps_url": p.get("googleMapsUri", ""),
        "business_status": p.get("businessStatus", ""),
        "types": ";".join(p.get("types", [])),
        "already_in_index": is_dup,
    }


def main():
    ap = argparse.ArgumentParser(description="Search merchants via Google Places API (New)")
    ap.add_argument("--query", default="", help="Search query, e.g. 'garden center Denver CO'")
    ap.add_argument("--region", default="", help="2-letter CLDR region code, e.g. US, DE, GB")
    ap.add_argument("--language", default="", help="Language code, e.g. en, de, fr")
    ap.add_argument("--page-size", type=int, default=20, help="Results per page (1-20, recommended 20)")
    ap.add_argument("--pages", type=int, default=1, help="Max pages to fetch (up to 3 -> 60 results)")
    ap.add_argument("--dedup-index", default="", help="Optional path to existing_index.json")
    ap.add_argument("--out", default="", help="Output path (.csv or .json). Defaults to stdout JSON")
    ap.add_argument("--no-cache", action="store_true", help="Bypass local query cache and call API")
    ap.add_argument(
        "--cache-ttl-days",
        type=int,
        default=DEFAULT_CACHE_TTL_DAYS,
        help=f"Cache validity in days (default {DEFAULT_CACHE_TTL_DAYS})",
    )
    ap.add_argument(
        "--monthly-cap",
        type=int,
        default=DEFAULT_MONTHLY_CAP,
        help=f"Hard monthly API call cap (default {DEFAULT_MONTHLY_CAP}, within $10/mo budget)",
    )
    ap.add_argument("--force", action="store_true", help="Override monthly call cap")
    ap.add_argument("--stats", action="store_true", help="Show current month API usage stats and exit")
    args = ap.parse_args()

    usage = read_monthly_usage()
    if args.stats:
        usage["monthly_cap"] = args.monthly_cap
        print(json.dumps(usage, ensure_ascii=False, indent=2))
        return

    if not args.query.strip():
        ap.error("--query is required unless --stats is specified")

    page_size = min(max(args.page_size, 1), 20)
    max_pages = min(max(args.pages, 1), 3)
    ex_c, ex_d = load_dedup_index(Path(args.dedup_index) if args.dedup_index else None)

    cache_key = build_cache_key(args.query, args.region, args.language, page_size, max_pages, False)
    raw_places = None if args.no_cache else load_cache(cache_key, args.cache_ttl_days)
    cached = raw_places is not None
    api_calls = 0

    if not cached:
        projected = usage["api_calls"] + max_pages
        if not args.force and projected > args.monthly_cap:
            raise SystemExit(
                f"Blocked by monthly cap: {usage['api_calls']} used + {max_pages} requested "
                f"> cap {args.monthly_cap} ({usage['month']}). "
                f"Est. billed so far: ${usage['est_billed_usd']:.2f}. "
                f"Pass --monthly-cap <N> or --force to override."
            )
        api_keys = load_api_keys()
        raw_places, api_calls = search_places(
            api_keys=api_keys,
            text_query=args.query,
            region_code=args.region or None,
            language_code=args.language or None,
            page_size=page_size,
            max_pages=max_pages,
        )
        save_cache(
            cache_key,
            {
                "query": args.query,
                "region": args.region.upper(),
                "language": args.language.lower(),
                "page_size": page_size,
                "pages": max_pages,
            },
            raw_places,
            api_calls,
        )

    append_usage_log(
        query=args.query,
        region=args.region,
        language=args.language,
        page_size=page_size,
        pages_requested=max_pages,
        api_calls=api_calls,
        results_count=len(raw_places),
        cached=cached,
        prev_monthly_calls=usage["api_calls"],
    )
    updated_usage = read_monthly_usage()
    rows = [normalize_place(p, ex_c, ex_d) for p in raw_places]

    print(
        f"[Places API] {'CACHE HIT (0 calls)' if cached else f'{api_calls} call(s)'} | "
        f"Month {updated_usage['month']}: {updated_usage['api_calls']}/{args.monthly_cap} calls "
        f"(free left: {updated_usage['free_tier_remaining']}, est. billed: ${updated_usage['est_billed_usd']:.2f})",
        file=sys.stderr,
    )

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        if out_path.suffix.lower() == ".csv":
            fieldnames = list(rows[0].keys()) if rows else [
                "place_id", "name", "address", "phone", "national_phone",
                "website", "domain", "maps_url", "business_status", "types", "already_in_index",
            ]
            with out_path.open("w", encoding="utf-8-sig", newline="") as f:
                w = csv.DictWriter(f, fieldnames=fieldnames)
                w.writeheader()
                w.writerows(rows)
        else:
            out_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Saved {len(rows)} places ({api_calls} API calls, cached={cached}) -> {out_path}")
    else:
        print(
            json.dumps(
                {
                    "api_calls": api_calls,
                    "cached": cached,
                    "count": len(rows),
                    "monthly_usage": updated_usage,
                    "places": rows,
                },
                ensure_ascii=False,
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
