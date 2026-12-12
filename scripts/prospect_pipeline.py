"""Discover, probe and validate seasonal-lighting prospects. No workbook writes."""
from __future__ import annotations

import argparse
import codecs
import csv
import hashlib
import heapq
import importlib
import ipaddress
import json
import math
import random
import re
import threading
import time
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit
from xml.etree import ElementTree

import httpx
from bs4 import BeautifulSoup
from openpyxl import load_workbook

if __package__:
    from . import places_search as places
else:
    import places_search as places

KEYWORDS = Path(__file__).with_name("prospect_keywords.json")
ROOT = KEYWORDS.parents[1]
HEADERS = "优先级 公司 国家 城市与州省 类型与规模 官网 联系人 职位 公开邮箱 邮箱标签 自有品牌与代工 品类证据与切入点 产品来源 人物或背景来源 邮箱或联系来源 核验日期 猜测邮箱 跟进状态 检索批次备注 来源批次 导入版本 导入日期 B2B供货入口 采购信号 开发切入点 来源表核验备注".split()
FIELDS = "priority company country location type_scale website contact role email email_tag brand_oem evidence product_src bg_src contact_src date guess_email status batch_note source_batch version import_date b2b_entry signal pitch check_note".split()
TARGET_ZH_COLS = (5, 10, 11, 12, 18, 23, 24, 25, 26)
RISK_GROUPS = {"level_1a": "hard_exclusion_permanent_terms", "level_1b": "hard_exclusion_service_terms",
               "level_2": "competition_risk_terms"}
EMAIL = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}")
BAD_TEXT = re.compile(r"\?{4,}|\ufffd")
GENERIC = set("shop store online garden centre center christmas lights lighting home gifts market webshop".split())


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json(path, value):
    data = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)
    if BAD_TEXT.search(data):
        raise ValueError(f"Invalid text in output {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data + "\n", encoding="utf-8")


def records(path):
    data = read_json(path)
    if isinstance(data, dict):
        for key in ("records", "places", "rows", "decisions", "cards"):
            if key in data:
                data = data[key]
                break
    if not isinstance(data, list) or not all(isinstance(r, dict) for r in data):
        raise ValueError(f"Expected an array of records in {path}")
    return data


def fold(value):
    norm = unicodedata.normalize("NFKD", str(value).casefold())
    return "".join(c for c in norm if not unicodedata.combining(c)).translate(
        str.maketrans({"ł": "l", "æ": "ae", "ø": "o", "œ": "oe"}))


@lru_cache(maxsize=2048)
def term_pattern(term):
    return re.compile(r"(?<!\w)" + re.escape(fold(term)))


def hits(value, terms):
    value = fold(value)
    return [term for term in terms if term_pattern(term).search(value)]


def domain(value):
    value = str(value or "").strip()
    try:
        host = urlsplit(value if "://" in value or value.startswith("//") else "//" + value).hostname or ""
    except ValueError:
        return ""
    return host.casefold().rstrip(".").removeprefix("www.")


def root_brand_token(host):
    host = domain(host)
    try:
        ipaddress.ip_address(host)
        return ""
    except ValueError:
        pass
    labels = host.split(".")
    n = 3 if ".".join(labels[-2:]) in {"co.uk", "org.uk", "com.au", "co.nz"} else 2
    token = labels[-n] if len(labels) >= n else ""
    return token if len(token) >= 4 and token not in GENERIC else ""


def phones(value):
    keys = set()
    for number in re.split(r"[;/|\n]", str(value or "")):
        digits = re.sub(r"\D", "", number)
        if 9 <= len(digits) <= 15:
            keys.update((digits, digits[-10:], digits[-9:]))
    return keys


def exact_company(value):
    return " ".join(str(value or "").casefold().split())


def normalized_company(value):
    return " ".join("".join(c for c in exact_company(value)
                            if not unicodedata.category(c).startswith("P")).split())


def identity(name, site, phone=""):
    return {"companies": [places.norm_name(name)], "exact_companies": [exact_company(name)],
            "normalized_companies": [normalized_company(name)], "domains": [domain(site)],
            "normalized_phones": sorted(phones(phone)), "root_brand_tokens": [root_brand_token(site)]}


def latest(folder, optional=False):
    found = []
    for path in folder.glob("*.xlsx"):
        match = re.search(r"_v(\d+)(?:_|\.)", path.name, re.I)
        if match and not path.name.startswith("~$"):
            found.append((int(match[1]), path))
    if not found and optional:
        return None
    if not found:
        raise ValueError(f"No versioned workbook in {folder}")
    version = max(v for v, _ in found)
    selected = [p for v, p in found if v == version]
    if len(selected) != 1:
        raise ValueError(f"Ambiguous version {version} in {folder}")
    return selected[0]


def export_index(a):
    markets = ("na", "eu") if a.market == "all" else (a.market,)
    base = ROOT / "versions"
    masters = {"na": base, "eu": base / "europe"}
    diligence = {"na": base / "north-america" / "due-diligence", "eu": base / "europe" / "due-diligence"}
    inputs = []
    for kind, overrides, folders in (("master", a.master, masters), ("dd", a.dd, diligence)):
        paths = overrides or [latest(folders[m], optional=kind == "dd") for m in markets]
        inputs.extend((kind, path) for path in paths if path)
    keys = {k: set() for k in identity("", "")}
    refs, sources = [], []
    for kind, path in inputs:
        wb = load_workbook(path, read_only=False, data_only=True)
        start = len(refs)
        try:
            name = "Prospects" if kind == "master" else "Due_Diligence"
            ws = wb[name]
            header = [str(c.value or "").strip() for c in ws[1]]
            if kind == "master" and (wb.sheetnames != [name] or header != HEADERS):
                raise ValueError(f"Invalid 26-column Prospects schema in {path}")
            if kind == "dd" and len(header) != 20:
                raise ValueError(f"Invalid Due_Diligence schema in {path}")

            def column(labels, fallback):
                return next((header.index(k) for k in labels if k in header), fallback)

            company_col = column(("公司", "公司名称", "Company"), 5)
            site_col = column(("官网", "网站", "Website"), 7)
            phone_col = column(("电话", "公开电话", "Phone"), 11)
            for row in ws.iter_rows(min_row=2):
                company = str(row[company_col].value or "").strip()
                if not company:
                    continue
                cell = row[site_col]
                site = cell.hyperlink.target if cell.hyperlink and cell.hyperlink.target else cell.value
                key = identity(company, site, row[phone_col].value if kind == "dd" else "")
                for field, values in key.items():
                    keys[field].update(v for v in values if v)
                refs.append({"company": company, "file": path.name, "row": cell.row, **key})
        finally:
            wb.close()
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        sources.append({"kind": kind, "path": str(path.resolve()), "sha256": digest, "count": len(refs)-start})
    result = {key: sorted(values) for key, values in keys.items()}
    result.update(company_refs=refs, metadata={"market": a.market, "sources": sources,
                  "counts": {k: len(v) for k, v in keys.items()},
                  "exported_at_utc": datetime.now(timezone.utc).isoformat()})
    write_json(a.out, result)


class Index:
    def __init__(self, path):
        data = read_json(path) if path else {}
        self.keys = {k: set(data.get(k, [])) for k in identity("", "")}
        self.refs = defaultdict(list)
        for ref in data.get("company_refs", []):
            for field in ("normalized_phones", "root_brand_tokens"):
                for key in ref.get(field, []):
                    self.refs[field, key].append(ref["company"])

    def match(self, row):
        ids = identity(row.get("company") or row.get("name", ""), row.get("website") or row.get("domain"),
                       row.get("phone"))
        definite, yellow = False, []
        for field, values in ids.items():
            for key in sorted(self.keys[field].intersection(filter(None, values))):
                if field in ("normalized_phones", "root_brand_tokens"):
                    yellow.append({"field": field, "value": key, "companies": self.refs[field, key]})
                else:
                    definite = True
        return definite, yellow


def domain_in(host, domains):
    return any(host == d or host.endswith("." + d) for d in domains)


def run_query(q, a):
    query = (q.get("query") or q.get("text_query") or "").strip()
    if not query:
        raise ValueError("Missing Places query")
    region, language = q.get("region") or q.get("region_code", ""), q.get("language") or q.get("language_code", "")
    pages = int(q.get("pages") or 1)
    if not 1 <= pages <= 3:
        raise ValueError("pages must be between 1 and 3")
    meta = dict(query=query, region=region, language=language, pages=pages)
    key = places.build_cache_key(query, region, language, 20, pages, False)
    raw = None if a.no_cache else places.load_cache(key, a.cache_ttl_days)
    cached = raw is not None
    if a.dry_run:
        return raw or [], dict(**meta, cached=cached, api_calls=0, est_cost_usd=0)
    used = places.read_monthly_usage()["api_calls"]
    calls = 0
    if not cached:
        if used + pages > a.monthly_cap and not a.force:
            raise ValueError("Monthly Places API cap exceeded")
        raw, calls = places.search_places(places.load_api_key(), query, region, language, 20, pages)
    cost = places.append_usage_log(query=query, region=region, language=language, page_size=20,
                                   pages_requested=pages, api_calls=calls, results_count=len(raw),
                                   cached=cached, prev_monthly_calls=used)
    if not cached and not a.no_cache:
        places.save_cache(key, meta, raw, calls)
    return raw, dict(**meta, cached=cached, api_calls=calls, est_cost_usd=cost)


def batch_places(a):
    kw = read_json(KEYWORDS)
    idx = Index(a.dedup_index)
    tier1, tier2, tier3, queries = [], [], [], []
    seen_ids, seen_domains = set(), set()
    with a.queries_csv.open(encoding="utf-8-sig", newline="") as stream:
        for q in csv.DictReader(stream):
            raw, meta = run_query(q, a)
            queries.append(meta)
            for place in raw:
                r = places.normalize_place(place, idx.keys["companies"], idx.keys["domains"])
                r.update(query=meta["query"], region=meta["region"])
                host, pid = r["domain"], r["place_id"]
                independent = host and not domain_in(host, kw["social_and_platform_domains"])
                dup, yellow = idx.match(r)
                if hits(r["name"], kw["hard_excluded_name_patterns"]):
                    reason = "hard_excluded_name"
                elif dup or (pid and pid in seen_ids) or (independent and host in seen_domains):
                    reason = "duplicate"
                elif r["business_status"].startswith("CLOSED"):
                    reason = "closed"
                elif independent and r["business_status"] == "OPERATIONAL":
                    tier1.append(dict(r, possible_dup=bool(yellow), possible_dup_refs=yellow))
                    reason = ""
                elif hits(r["name"], kw["tier2_strong_retail_keywords"]) or (
                        set(r["types"].split(";")) & set(kw["tier2_strong_place_types"])):
                    tier2.append(dict(r, filter_reason="verify_website_or_status"))
                    reason = ""
                else:
                    reason = "unverified_status" if independent else "no_independent_website"
                if reason:
                    tier3.append(dict(r, filter_reason=reason))
                if pid:
                    seen_ids.add(pid)
                if independent:
                    seen_domains.add(host)
    write_json(a.out_dir / "tier1_websites.json", tier1)
    columns = list(places.normalize_place({}, set(), set())) + ["query", "region", "filter_reason"]
    for name, rows in (("tier2_rescue_no_web", tier2), ("tier3_filtered", tier3)):
        if BAD_TEXT.search(json.dumps(rows, ensure_ascii=False)):
            raise ValueError("Invalid text in Places results")
        with (a.out_dir / (name + ".csv")).open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=columns)
            writer.writeheader()
            writer.writerows(rows)
    write_json(a.out_dir / "batch_summary.json", {"dry_run": a.dry_run, "queries": queries,
               "api_calls": sum(q["api_calls"] for q in queries), "est_cost_usd": sum(q["est_cost_usd"] for q in queries),
               "tier1": len(tier1), "tier2": len(tier2), "tier3": len(tier3)})


def http_url(raw, base=""):
    raw = str(raw or "").strip()
    if not raw or re.search(r"[\s\\\x00-\x1f]", raw):
        return ""
    try:
        parsed = urlsplit(urljoin(base, raw))
        if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username is not None:
            return ""
        _ = parsed.port
        if not re.fullmatch(r"[\w.:\-]+", parsed.hostname):
            return ""
        return urlunsplit((parsed.scheme, parsed.netloc, parsed.path or "/", parsed.query, ""))
    except ValueError:
        return ""


def product_url(raw, kw):
    url = http_url(raw)
    if not url:
        return False
    path = unquote(urlsplit(url).path).casefold().rstrip("/")
    if path in ("", "/index.html", "/index.htm", "/index.php", "/home", "/shop", "/products", "/collections"):
        return False
    return not any(p in path + "/" for p in kw["blog_or_info_url_patterns"]) and not (
        path in kw["legal_and_contact_paths"] or path.endswith((".xml", ".json")))


def email_role(address, kw):
    if not EMAIL.fullmatch(address):
        return ""
    local, host = address.casefold().split("@")
    if (domain_in(host, kw["bad_email_domains"]) or local.startswith(".") or local.endswith(".")
            or ".." in local or re.fullmatch("[a-f0-9]{24,}", local)):
        return ""
    rules = kw["email_role_rules"]
    prefix = re.split(r"[+._]", local)[0]
    if local in rules["exclude"] or prefix in rules["exclude"]:
        return ""
    return next((k for k, names in rules.items() if local in names), "unspecified")


def site_inputs(a, idx):
    merged = {}
    inputs = [(p, "staging") for p in a.input]
    inputs.extend((p, track) for p, track in ((a.places_json, "places"), (a.web_json, "web")) if p)
    if not inputs:
        raise ValueError("Supply --input, --places-json or --web-json")
    for path, track in inputs:
        for n, item in enumerate(records(path)):
            raw = item.get("website") or item.get("url") or item.get("domain") or ""
            site = http_url(raw if "://" in raw else "https://" + raw) if raw else ""
            key = domain(site) or (str(path), n)
            row = merged.setdefault(key, {"website": site, "tracks": [], "ids": [], "source_records": []})
            row["source_records"].append(dict(track=track, record=item))
            if track not in row["tracks"]:
                row["tracks"].append(track)
            if item.get("id") and item["id"] not in row["ids"]:
                row["ids"].append(item["id"])
            if track == "places":
                row.setdefault("places_data", item)
            for k, v in item.items():
                if k not in row or row[k] in (None, ""):
                    row[k] = v
            row["website"] = site
            definite, yellow = idx.match(dict(item, website=site))
            row["already_in_index"] = bool(row.get("already_in_index") or definite)
            row["possible_dup"] = bool(row.get("possible_dup") or yellow or item.get("possible_dup"))
            refs = row.setdefault("possible_dup_refs", [])
            for ref in yellow + item.get("possible_dup_refs", []):
                if ref not in refs:
                    refs.append(ref)
    return list(merged.values())


BINARY_CONTENT_PREFIXES = ("image/", "audio/", "video/", "font/")
BINARY_CONTENT_EXACT = {"application/pdf", "application/zip", "application/gzip", "application/octet-stream",
                        "application/x-gzip", "application/msword"}
PHONE_TEXT_RE = re.compile(r"(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}")
COPYRIGHT_RE = re.compile(r"(?:©|&copy;|copyright)\s*(?:19\d{2}\s*[-–]\s*)?(20\d{2})", re.I)
PEOPLE_ROLE_RE = re.compile(
    r"\b(?:founder|co-founder|owner|president|ceo|managing director|geschäftsführer|inhaber|directeur|gérant|eigenaar|buyer|purchasing|procurement)\b",
    re.I,
)
STORE_LOC_RE = re.compile(
    r"\b(?:\d+\s+(?:stores?|locations?|branches|garden cent(?:re|er)s?|filialen|winkels|magasins)|store locator|our locations|unsere filialen|nos magasins|onze vestigingen)\b",
    re.I,
)


def decode_body(body, content_type):
    declared = re.search(r"charset\s*=\s*[\"']?([\w.-]+)", content_type, re.I)
    meta = re.search(br"<meta[^>]+charset\s*=\s*[\"']?([\w.-]+)", body[:4096], re.I)
    encodings = [declared[1] if declared else "", meta[1].decode("ascii", errors="ignore") if meta else "",
                 "utf-8-sig", "cp1252", "cp1250"]
    for encoding in filter(None, encodings):
        try:
            if codecs.lookup(encoding).name == "iso8859-1":
                encoding = "cp1252"
            return body.decode(encoding), encoding
        except (UnicodeError, LookupError):
            continue
    return body.decode("utf-8", errors="replace"), "utf-8-replace"


def extract_context(text, term, before=45, after=65):
    """Extract a snippet guaranteed to contain the matched term even under NFKD length changes."""
    chunks = [c.strip() for c in re.split(r"(?<=[.!?。\n;])\s+|\s{2,}", text) if c.strip()]
    pat = term_pattern(term)
    for chunk in chunks:
        if pat.search(fold(chunk)):
            if len(chunk) <= before + after + len(term) + 20:
                return chunk
            # Map back proportionally inside the matching sentence
            fc = fold(chunk)
            m = pat.search(fc)
            if m:
                ratio = m.start() / max(1, len(fc))
                approx = int(ratio * len(chunk))
                return chunk[max(0, approx - before):approx + len(term) + after].strip()
            return chunk[:before + after + len(term)].strip()
    ft = fold(text)
    m = pat.search(ft)
    if not m:
        return text[:before + after].strip()
    ratio = m.start() / max(1, len(ft))
    approx = int(ratio * len(text))
    return text[max(0, approx - before):approx + len(term) + after].strip()


def clean_visible_text(soup):
    clone = BeautifulSoup(str(soup), "html.parser")
    for tag in clone(["script", "style", "noscript", "svg", "template"]):
        tag.decompose()
    return " ".join(clone.stripped_strings)


def clean_main_snippet(soup, max_chars=320):
    clone = BeautifulSoup(str(soup), "html.parser")
    for tag in clone(["script", "style", "noscript", "svg", "nav", "header", "footer", "aside", "form"]):
        tag.decompose()
    root = clone.find("main") or clone.find("article") or clone.body or clone
    txt = " ".join(root.stripped_strings)
    if not txt:
        txt = clean_visible_text(soup)
    return txt[:max_chars].strip()


def detect_platform(raw_html):
    low = raw_html.casefold()
    if "cdn.shopify.com" in low or "shopify.theme" in low or "shopify" in low:
        return "shopify"
    if "woocommerce" in low or "wp-content/plugins/woocommerce" in low:
        return "woocommerce"
    if "mage/cookies" in low or "magento" in low:
        return "magento"
    if "prestashop" in low:
        return "prestashop"
    if "bigcommerce" in low:
        return "bigcommerce"
    return "custom_or_unknown"


def extract_copyright_year(text):
    years = [int(y) for y in COPYRIGHT_RE.findall(text) if 1995 <= int(y) <= 2035]
    return max(years) if years else None


def extract_currency(text, offer_currency=""):
    if offer_currency:
        return str(offer_currency).strip().upper()[:8]
    for sym, code in (("€", "EUR"), ("£", "GBP"), ("$", "USD"), ("CHF", "CHF"), ("zł", "PLN"),
                      ("Kč", "CZK"), ("kr", "SEK/DKK/NOK"), ("lei", "RON"), ("Ft", "HUF")):
        if sym in text:
            return code
    return ""


class Transport:
    """A host lock covers delay, response headers and reading the bounded body."""
    def __init__(self, client, delay):
        self.client = client
        self.delay = delay
        self.guard = threading.Lock()
        self.locks = {}
        self.finished = {}
        self.blocked = {}

    def fetch(self, url):
        host = urlsplit(url).hostname
        with self.guard:
            lock = self.locks.setdefault(host, threading.Lock())
        with lock:
            if host in self.blocked:
                return self.blocked[host], "", "", ""
            if host in self.finished:
                time.sleep(max(0, self.delay - (time.monotonic() - self.finished[host])))
            try:
                with self.client.stream("GET", url) as response:
                    code = response.status_code
                    if code in (403, 429):
                        self.blocked[host] = code
                    if code != 200:
                        return code, "", response.headers.get("location", ""), ""
                    ctype = response.headers.get("content-type", "")
                    mime = ctype.split(";", 1)[0].strip().casefold()
                    if mime.startswith(BINARY_CONTENT_PREFIXES) or mime in BINARY_CONTENT_EXACT:
                        return 204, "", "", ""
                    body = bytearray()
                    for chunk in response.iter_bytes(chunk_size=16384):
                        body.extend(chunk[:524288 - len(body)])
                        if len(body) >= 524288:
                            break
                    data, enc = decode_body(body, ctype)
                    if BAD_TEXT.search(data):
                        data = data.replace("\ufffd", "")
                    return code, data, "", enc
            finally:
                self.finished[host] = time.monotonic()


def objects(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from objects(child)
    elif isinstance(value, list):
        for child in value:
            yield from objects(child)


def add_unique(items, **item):
    if item not in items:
        items.append(item)


def is_type(obj, name):
    types = obj.get("@type", [])
    if isinstance(types, str):
        types = [types]
    return isinstance(types, list) and any(str(t).rsplit("/", 1)[-1].casefold() == name for t in types)


class Probe:
    def __init__(self, meta, transport, kw, budget):
        self.captured_at = datetime.now(timezone.utc).isoformat()
        self.meta = dict(meta, captured_at_utc=self.captured_at)
        self.transport, self.kw, self.budget = transport, kw, budget
        self.queue, self.offered, self.visited, self.speculative = [], {}, set(), set()
        self.health = {
            "status": "OK",
            "final_url": meta.get("website", ""),
            "pages_fetched": 0,
            "charset": "",
            "ecommerce_platform": "custom_or_unknown",
            "copyright_year": None,
            "requests": [],
            "linked_shop_urls": [],
            "redirects": [],
            "errors": [],
            "warnings": [],
        }
        self.product = {
            "core_string_light_skus": [],
            "adjacent_lit_tree_skus": [],
            "skus": [],
            "category_pages": [],
            "seasonal_or_oos_signals": [],
            "third_party_brands": [],
            "noise": [],
        }
        self.contact = {
            "emails": [],
            "phones": [],
            "people": [],
            "obfuscated_email_detected": False,
            "obfuscated_sources": [],
            "contact_form_only": False,
        }
        self.legal = {
            "entities": [],
            "tax_ids": [],
            "legal_pages": [],
            "about_snippet": {"text": "", "source_url": ""},
            "legal_page_snippet": {"text": "", "source_url": ""},
            "store_locations_signal": [],
            "channel_flags": {
                "online_retail": False,
                "physical_store": False,
                "b2b_wholesale_portal": False,
                "supplier_vendor_portal": False,
                "urls": [],
            },
        }
        self.risk = {
            "procurement": [],
            "risk_context": [],
            "compliance": [],
            "irrelevant_lighting_mentions": [],
            "social_company_links": [],
        }
        self.terms = {k: list(dict.fromkeys(t for values in kw[k].values() for t in values))
                      for k in ("core_string_light_terms", "adjacent_lit_tree_terms")}
        self.shell = False
        self.structured = False
        self.has_contact_form = False
        self.shopify_detected = False

    def enqueue(self, url, priority, depth=0, speculative=False):
        url = http_url(url)
        if not url or url in self.visited:
            return
        if not speculative:
            self.speculative.discard(url)
        elif url not in self.offered:
            self.speculative.add(url)
        if priority < self.offered.get(url, 100):
            self.offered[url] = priority
            heapq.heappush(self.queue, (priority, len(self.offered), url, depth))

    def note_risk(self, text, source):
        for level, group in RISK_GROUPS.items():
            for term in hits(text, self.kw[group]):
                add_unique(self.risk["risk_context"], level=level, term=term, source_url=source,
                           context=extract_context(text, term))

    def sku(self, title, url, availability, price="", sku="", brand="", source=None,
            currency="", snippet="", source_type="html_product", page_text=""):
        if not isinstance(title, str) or not product_url(url, self.kw):
            return
        noise = hits(title, self.kw["irrelevant_lighting_terms"] + self.kw["accessory_noise_terms"])
        if noise:
            add_unique(self.product["noise"], terms=noise, source_url=url)
            return
        kind = next((k for k, terms in self.terms.items() if hits(title, terms)), None)
        if not kind:
            return
        state = "unknown"
        if hits(availability, self.kw["oos_markers"]) or "/archive/" in urlsplit(url).path:
            state = "out_of_stock_or_archived"
            add_unique(self.product["seasonal_or_oos_signals"], url=url, title=title[:120],
                       source_url=source or url)
        elif hits(availability, self.kw["in_stock_or_cart_markers"]):
            state = "in_stock_or_cart"
            self.legal["channel_flags"]["online_retail"] = True
        comp_hits = [t for t in self.kw["compliance_terms"]
                     if re.search(r"(?<!\w)" + re.escape(t) + r"(?!\w)", page_text or snippet)]
        item = {
            "title": title.strip()[:160],
            "kind": kind,
            "url": url,
            "source_url": source or url,
            "availability": state,
            "price": str(price or ""),
            "currency": extract_currency(page_text or snippet, currency),
            "sku": str(sku or ""),
            "brand": brand,
            "compliance_mentions": comp_hits,
            "snippet_200c": (snippet or "")[:200].strip(),
            "source_type": source_type,
            "captured_at_utc": self.captured_at,
        }
        bucket = "core_string_light_skus" if kind == "core_string_light_terms" else "adjacent_lit_tree_skus"
        cap = 4 if bucket == "core_string_light_skus" else 3
        if len(self.product[bucket]) < cap and all(s["url"] != item["url"] or s["sku"] != item["sku"] for s in self.product[bucket]):
            self.product[bucket].append(item)
        if len(self.product["skus"]) < 7 and all(s["url"] != item["url"] or s["sku"] != item["sku"] for s in self.product["skus"]):
            self.product["skus"].append(item)
        for found in hits(title + " " + brand, self.kw["third_party_lighting_brands"]):
            add_unique(self.product["third_party_brands"], name=found, source_url=source or url)

    def emails(self, text, url):
        for m in EMAIL.finditer(text):
            address = m.group(0)
            role = email_role(address, self.kw)
            if role:
                ctx = text[max(0, m.start() - 40):m.end() + 40].strip()
                if all(e["email"].casefold() != address.casefold() or e["source_url"] != url for e in self.contact["emails"]):
                    self.contact["emails"].append({
                        "email": address,
                        "role": role,
                        "source_url": url,
                        "context_snippet": ctx[:140],
                    })

    def phones_from_text(self, text, url):
        for m in PHONE_TEXT_RE.findall(text):
            digits = re.sub(r"\D", "", m)
            if 9 <= len(digits) <= 15 and len(self.contact["phones"]) < 6:
                add_unique(self.contact["phones"], phone=m.strip(), source_url=url)

    def structured_data(self, data, url, body_text):
        for obj in objects(data):
            if is_type(obj, "person") and obj.get("name"):
                add_unique(self.contact["people"], name=obj["name"], role=obj.get("jobTitle", ""), source_url=url)
            if is_type(obj, "organization") and (obj.get("legalName") or obj.get("name")):
                add_unique(self.legal["entities"], name=obj.get("legalName") or obj["name"], source_url=url)
            if not is_type(obj, "product"):
                continue
            target = http_url(obj.get("url") or url, url)
            if domain(target) != domain(url):
                continue
            offers = obj.get("offers") or {}
            offers = offers if isinstance(offers, list) else [offers]
            brand = obj.get("brand") or ""
            if isinstance(brand, dict):
                brand = brand.get("name", "")
            desc = str(obj.get("description") or body_text[:200])
            for offer in offers:
                if isinstance(offer, dict):
                    self.sku(obj.get("name"), target, str(offer.get("availability") or
                             (body_text if target == url else "")), offer.get("price"), obj.get("sku"),
                             str(brand), url, currency=str(offer.get("priceCurrency") or ""),
                             snippet=desc, source_type="json_ld", page_text=body_text)
            self.structured = True

    def shopify(self, data, url):
        for item in data.get("products", []):
            handle = item.get("handle", "")
            if not re.fullmatch(r"[\w%-]+", handle):
                continue
            body_html = BeautifulSoup(str(item.get("body_html") or ""), "html.parser").get_text(" ", strip=True)
            for variant in item.get("variants", []):
                availability = {True: "in stock", False: "out of stock"}.get(variant.get("available"), "")
                self.sku(item.get("title"), urljoin(url, "/products/" + handle), availability,
                         variant.get("price"), variant.get("sku"), str(item.get("vendor") or ""), url,
                         snippet=body_html[:200], source_type="shopify_json", page_text=body_html)

    def links(self, soup, url, depth):
        for a in soup.select("a[href]"):
            href = str(a["href"])
            if href.lower().startswith("mailto:"):
                addr = unquote(href[7:].split("?")[0])
                self.emails(f"{a.get_text(' ', strip=True)} {addr}", url)
                continue
            if href.lower().startswith("tel:"):
                self.phones_from_text(unquote(href[4:]), url)
                continue
            target = http_url(href, url)
            if not target:
                continue
            path = unquote(urlsplit(target).path).casefold()
            anchor_text = a.get_text(" ", strip=True)
            label = anchor_text + " " + path.replace("-", " ")
            target_domain = domain(target)
            external = target_domain != domain(url)
            if external:
                if any(target_domain == sd or target_domain.endswith("." + sd)
                       for sd in ("facebook.com", "instagram.com", "linkedin.com")):
                    # Never capture LinkedIn personal profiles (/in/)
                    if not (target_domain.endswith("linkedin.com") and "/in/" in path):
                        if len(self.risk["social_company_links"]) < 6:
                            add_unique(self.risk["social_company_links"], url=target, source_url=url)
                shop = hits(label + " " + target_domain, self.kw["shop_redirect_keywords"])
                if not depth and shop and not domain_in(target_domain, self.kw["social_and_platform_domains"]):
                    if target not in self.health["linked_shop_urls"]:
                        self.health["linked_shop_urls"].append(target)
                    self.enqueue(target, 1, 1)
                continue
            if any(p in path + "/" for p in self.kw["blog_or_info_url_patterns"]):
                continue
            if any(k in path for k in ("/wholesale", "/b2b", "/trade")):
                self.legal["channel_flags"]["b2b_wholesale_portal"] = True
                if target not in self.legal["channel_flags"]["urls"]:
                    self.legal["channel_flags"]["urls"].append(target)
            if any(k in path for k in ("/supplier", "/vendor", "/lieferant", "/fournisseur")):
                self.legal["channel_flags"]["supplier_vendor_portal"] = True
                if target not in self.legal["channel_flags"]["urls"]:
                    self.legal["channel_flags"]["urls"].append(target)
            if any(k in path for k in ("/location", "/stores", "/filialen", "/winkels", "/magasins")):
                self.legal["channel_flags"]["physical_store"] = True
                if target not in self.legal["channel_flags"]["urls"]:
                    self.legal["channel_flags"]["urls"].append(target)
            if any(path.rstrip("/").endswith(p) for p in self.kw["legal_and_contact_paths"]):
                self.enqueue(target, 2, depth)
            elif (hits(label, self.terms["core_string_light_terms"] + self.terms["adjacent_lit_tree_terms"])
                  or re.search(r"/(?:products?|produkt|produit|shop|p)/.", path)):
                if any(k in path for k in ("/category", "/categories", "/collection", "/collections", "/c/")) and hits(
                        label, self.terms["core_string_light_terms"] + self.terms["adjacent_lit_tree_terms"]):
                    if len(self.product["category_pages"]) < 3:
                        add_unique(self.product["category_pages"], title=(anchor_text or path)[:120], url=target)
                self.enqueue(target, 1, depth)
            elif hits(label + " " + target_domain, self.kw["shop_redirect_keywords"]):
                self.enqueue(target, 3, depth)
            elif path.endswith(".xml") and "sitemap" in path:
                self.enqueue(target, 4, depth)

    def html(self, data, url, depth):
        soup = BeautifulSoup(data, "html.parser")
        text = clean_visible_text(soup)
        path = unquote(urlsplit(url).path).casefold()
        if hits(text, self.kw["parked_domain_markers"]):
            self.health["status"] = "PARKED_DOMAIN"
            return
        if self.health["ecommerce_platform"] == "custom_or_unknown":
            self.health["ecommerce_platform"] = detect_platform(data)
        yr = extract_copyright_year(text)
        if yr and (self.health["copyright_year"] is None or yr > self.health["copyright_year"]):
            self.health["copyright_year"] = yr
        if re.search(r"data-cfemail|/cdn-cgi/l/email-protection|\[\s*at\s*\]|\(\s*at\s*\)", data, re.I):
            self.contact["obfuscated_email_detected"] = True
            add_unique(self.contact["obfuscated_sources"], source_url=url)
        if soup.find("form") and any(k in path or k in text.casefold()[:1500] for k in ("contact", "kontakt", "message", "inquiry", "anfrage")):
            self.has_contact_form = True
        self.emails(text, url)
        self.phones_from_text(text, url)
        self.links(soup, url, depth)
        self.note_risk(text, url)
        irrel = hits(text, self.kw["irrelevant_lighting_terms"])
        for t in irrel[:6]:
            if t not in self.risk["irrelevant_lighting_mentions"]:
                self.risk["irrelevant_lighting_mentions"].append(t)
        is_legal = any(path.rstrip("/").endswith(p) for p in self.kw["legal_and_contact_paths"])
        is_about = any(k in path for k in ("about", "ueber-uns", "over-ons", "o-nas"))
        snippet = clean_main_snippet(soup, 320)
        if is_about and snippet:
            self.legal["about_snippet"] = {"text": snippet[:350], "source_url": url}
        elif not self.legal["about_snippet"]["text"] and url == self.meta["website"] and snippet:
            self.legal["about_snippet"] = {"text": snippet[:320], "source_url": url}
        if is_legal:
            add_unique(self.legal["legal_pages"], source_url=url)
            if not self.legal["legal_page_snippet"]["text"] and snippet:
                self.legal["legal_page_snippet"] = {"text": snippet[:250], "source_url": url}
            suffixes = "|".join(re.escape(s) for s in self.kw["legal_entity_suffixes"])
            for line in soup.stripped_strings:
                if re.search(r"(?<!\w)(?:" + suffixes + r")(?!\w)", line, re.I):
                    add_unique(self.legal["entities"], name=line[:240], source_url=url)
                if PEOPLE_ROLE_RE.search(line) and 5 <= len(line) <= 160 and len(self.contact["people"]) < 6:
                    add_unique(self.contact["people"], name=line.strip(), role="mentioned_in_text", source_url=url)
        if STORE_LOC_RE.search(text) and len(self.legal["store_locations_signal"]) < 3:
            m = STORE_LOC_RE.search(text)
            self.legal["channel_flags"]["physical_store"] = True
            add_unique(self.legal["store_locations_signal"],
                       snippet=text[max(0, m.start() - 40):m.end() + 60].strip(), source_url=url)
        for pattern in self.kw["tax_id_patterns"]:
            for match in re.finditer(pattern, text, re.I):
                add_unique(self.legal["tax_ids"], value=match[0], source_url=url)
        for term in hits(text, self.kw["procurement_terms"]):
            add_unique(self.risk["procurement"], term=term, context=extract_context(text, term), source_url=url)
        if not any(p in path + "/" for p in self.kw["blog_or_info_url_patterns"]):
            for script in soup.select('script[type="application/ld+json"]'):
                try:
                    self.structured_data(json.loads(script.get_text()), url, text)
                except (ValueError, RecursionError):
                    continue
            title = soup.find("h1") or soup.title
            if title and (hits(text, self.kw["in_stock_or_cart_markers"] + self.kw["oos_markers"])
                          or "/archive/" in path):
                self.sku(title.get_text(" ", strip=True), url, text, snippet=clean_main_snippet(soup, 200),
                         source_type="html_product", page_text=text)
            if any(s["url"] == url for s in self.product["skus"]):
                for term in self.kw["compliance_terms"]:
                    if re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text):
                        add_unique(self.risk["compliance"], term=term, source_url=url)
        if len(self.visited) == 1 and soup.find("script") and len(text) < 80 and not self.queue and not self.structured:
            self.shell = True
        if self.health["ecommerce_platform"] == "shopify" and not self.shopify_detected:
            self.shopify_detected = True
            self.enqueue(urljoin(url, "/products.json"), 1, depth, speculative=True)

    def run(self):
        home = self.meta["website"]
        self.enqueue(home, 0)
        while self.queue and len(self.visited) < self.budget:
            priority, _, url, depth = heapq.heappop(self.queue)
            if url in self.visited or priority != self.offered[url]:
                continue
            self.visited.add(url)
            is_spec = url in self.speculative
            try:
                code, data, location, enc = self.transport.fetch(url)
                self.health["requests"].append({"url": url, "status": code})
                self.health["pages_fetched"] = len(self.health["requests"])
                if enc and not self.health["charset"]:
                    self.health["charset"] = enc
                if code in (403, 429):
                    self.health["status"] = f"HTTP_{code}"
                    break
                if code == 204:
                    continue
                if code in (301, 302, 303, 307, 308):
                    target = http_url(location, url) if location else ""
                    add_unique(self.health["redirects"], source_url=url, target=target,
                               cross_domain=domain(target) != domain(url))
                    if url == home and target:
                        self.health["final_url"] = target
                    if not target or domain(target) != domain(url):
                        self.health["status"] = "REDIRECT_REVIEW"
                        break
                    self.enqueue(target, 0, depth)
                    continue
                if code != 200:
                    if url == home or (code >= 500 and not is_spec):
                        self.health["status"] = f"HTTP_{code}"
                    elif is_spec and code >= 500:
                        self.health["warnings"].append({"source_url": url, "status": code})
                    continue
                path = urlsplit(url).path
                if path.endswith("/products.json"):
                    self.shopify(json.loads(data), url)
                elif path.endswith(".xml"):
                    if "<!DOCTYPE" in data.upper():
                        continue
                    locations = []
                    for node in ElementTree.fromstring(data).iter():
                        if node.tag.split("}")[-1] == "loc" and node.text:
                            target = http_url(node.text.strip())
                            if target and domain(target) == domain(url):
                                label = unquote(urlsplit(target).path).replace("-", " ")
                                relevant = hits(label, self.terms["core_string_light_terms"] + self.terms["adjacent_lit_tree_terms"])
                                if relevant or "product" in label or "sitemap" in label:
                                    locations.append((1 if relevant else 3, target))
                    for rank, target in locations:
                        self.enqueue(target, rank, depth)
                else:
                    self.html(data, url, depth)
                    if self.health["status"] == "PARKED_DOMAIN":
                        break
                    if url == home or (depth and url in self.health["linked_shop_urls"]):
                        for item in self.meta["source_records"]:
                            for k in ("product_url", "product_src", "contact_url", "identity_url"):
                                target = http_url(item["record"].get(k))
                                if target and domain(target) == domain(url):
                                    self.enqueue(target, 1, depth)
                        for rank, fallback in enumerate(("/sitemap.xml", *self.kw["legal_and_contact_paths"][:8]), 5):
                            self.enqueue(urljoin(url, fallback), rank, depth, speculative=True)
            except (httpx.HTTPError, ValueError, ElementTree.ParseError, UnicodeError) as exc:
                if is_spec:
                    self.health["warnings"].append({"source_url": url, "type": type(exc).__name__})
                else:
                    self.health["errors"].append({"source_url": url, "type": type(exc).__name__})
                    self.health["status"] = "PROBE_ERROR"
        if not home:
            self.health["status"] = "MISSING_WEBSITE"
        if self.shell and not self.product["skus"] and self.health["status"] == "OK":
            self.health["status"] = "JS_SHELL"
        self.contact["contact_form_only"] = bool(self.has_contact_form and not self.contact["emails"]
                                                 and not self.contact["obfuscated_email_detected"])
        self.note_risk(self.meta.get("name") or self.meta.get("company") or "", home)
        flags = sorted({r["level"] for r in self.risk["risk_context"]})
        if self.meta.get("possible_dup") or self.meta.get("already_in_index"):
            flags.append("duplicate_review")
        if self.health["status"] != "OK":
            flags.append(self.health["status"])
        states = {s["availability"] for s in self.product["skus"]}
        if self.health["status"] not in ("OK", "PARKED_DOMAIN", "REDIRECT_REVIEW"):
            route = "BROWSER_RESCUE"
        elif flags:
            route = "MAIN_MODEL_REVIEW"
        elif states == {"out_of_stock_or_archived"} or (not states and self.product["category_pages"]):
            route = "SEASONAL_HOLD"
        elif "in_stock_or_cart" in states and self.contact["emails"]:
            route = "FAST_REVIEW"
        elif states or self.contact["obfuscated_email_detected"]:
            route = "MAIN_MODEL_REVIEW"
        else:
            route = "LIKELY_IRRELEVANT"
        return dict(meta=self.meta, probe_health=self.health, product_evidence=self.product,
                    contact_and_people=self.contact, legal_and_business=self.legal,
                    procurement_and_risk=self.risk, auto_route={"route": route, "flags": flags})


ROUTE_FILES = {"MAIN_MODEL_REVIEW": "cards_main_review", "BROWSER_RESCUE": "browser_rescue",
               "SEASONAL_HOLD": "seasonal_hold", "LIKELY_IRRELEVANT": "likely_irrelevant"}


def preprobe(a):
    if min(a.workers, a.max_pages_per_site, a.shard_size) < 1 or a.timeout <= 0 or a.per_domain_delay < 0:
        raise ValueError("Invalid probe limits")
    kw = read_json(a.keywords)
    inputs = site_inputs(a, Index(a.dedup_index))
    try:
        importlib.import_module("h2")
        http2 = True
    except ImportError:
        http2 = False
    grouped = defaultdict(list)
    started = time.monotonic()
    with httpx.Client(http2=http2, timeout=a.timeout, follow_redirects=False, trust_env=False) as client:
        transport = Transport(client, a.per_domain_delay)
        with ThreadPoolExecutor(max_workers=a.workers) as pool:
            for card in pool.map(lambda r: Probe(r, transport, kw, a.max_pages_per_site).run(), inputs):
                grouped[card["auto_route"]["route"]].append(card)
    elapsed = round(time.monotonic() - started, 2)
    files = []
    for route, name in ROUTE_FILES.items():
        path = a.out_dir / (name + ".json")
        write_json(path, grouped[route])
        files.append(path.name)
    fast = grouped["FAST_REVIEW"]
    for i in range(0, len(fast), a.shard_size):
        path = a.out_dir / f"cards_fast_{1+i//a.shard_size:02d}.json"
        write_json(path, fast[i:i+a.shard_size])
        files.append(path.name)
    for stale in a.out_dir.glob("cards_fast_*.json"):
        if re.fullmatch(r"cards_fast_\d+\.json", stale.name) and stale.name not in files:
            stale.unlink()
    write_json(a.out_dir / "preprobe_manifest.json", {"sites": len(inputs), "files": files,
               "counts": {k: len(v) for k, v in grouped.items()}, "elapsed_seconds": elapsed,
               "generated_at_utc": datetime.now(timezone.utc).isoformat()})


def match_keys(row):
    ids = [row.get("id"), *row.get("ids", [])]
    site = domain(row.get("website") or row.get("domain"))
    name = normalized_company(row.get("company") or row.get("name"))
    return {("id", str(i)) for i in ids if i} | {(k, v) for k, v in
            (("domain", site), ("name", name)) if v}


def load_cards(folder):
    if not folder.is_dir():
        raise ValueError("Missing cards directory")
    paths = sorted(folder.glob("cards_fast_*.json"))
    paths.extend(folder / (name + ".json") for name in ROUTE_FILES.values())
    by_key, irrelevant = defaultdict(list), []
    for path in paths:
        if not path.exists():
            continue
        for card in records(path):
            for key in match_keys(card["meta"]):
                by_key[key].append(card)
            if path.stem == "likely_irrelevant":
                irrelevant.append(card["meta"])
    return by_key, irrelevant


def card_risks(card):
    flags = set(card["auto_route"].get("flags", []))
    flags.update(hit["level"] for hit in card["procurement_and_risk"].get("risk_context", []))
    health = card["probe_health"]
    if health.get("status") != "OK" or any(r.get("cross_domain") for r in health.get("redirects", [])):
        flags.add("probe_review")
    if card["meta"].get("possible_dup") or card["meta"].get("already_in_index"):
        flags.add("duplicate_review")
    if card["auto_route"]["route"] in ("MAIN_MODEL_REVIEW", "BROWSER_RESCUE"):
        flags.add("main_review")
    return flags


def validate_batch(a):
    kw, index = read_json(KEYWORDS), Index(a.dedup_index)
    cards, irrelevant = load_cards(a.cards_dir)
    decisions = records(a.decisions)
    errors, warnings, rows = [], [], []
    for raw in decisions:
        row = {**raw, **{k: raw[h] for k, h in zip(FIELDS, HEADERS) if h in raw}}
        rows.append(row)
    counts = Counter(key for row in rows for key in match_keys(row))
    pools = defaultdict(list)
    for n, row in enumerate(rows, 1):
        ref = n  # Row numbers stay printable even if an input ID contains damaged text.
        qualified = str(row.get("conclusion") or row.get("decision") or row.get("status", "")).strip().casefold() == "qualified"
        priority = str(row.get("priority") or "").upper().strip()
        flags, matched = set(), {}
        for key in match_keys(row):
            for card in cards.get(key, []):
                matched[id(card)] = card
        for card in matched.values():
            flags.update(card_risks(card))
        definite, yellow = index.match(row)
        if yellow or row.get("possible_dup"):
            flags.add("duplicate_review")
        narrative = " ".join(str(row.get(k) or "") for k in
                             ("company", "type_scale", "evidence", "risk", "risk_or_gap", "signal", "brand_oem"))
        for level, group in RISK_GROUPS.items():
            if hits(narrative, kw[group]):
                flags.add(level)
        main = row.get("reviewed_by") == "main_model" and isinstance(row.get("risk_resolution_note"), str) and bool(
            row["risk_resolution_note"].strip())
        issues = []
        if BAD_TEXT.search(json.dumps(row, ensure_ascii=False)):
            issues.append("mojibake")
        if qualified:
            if flags and not main:
                issues.append("main_review_and_resolution_required")
            if not matched:
                issues.append("missing_evidence_card")
            if not product_url(row.get("product_src"), kw):
                issues.append("invalid_product_src")
            if not email_role(str(row.get("email") or "").strip(), kw):
                issues.append("invalid_public_email")
            if str(row.get("guess_email") or "").strip():
                issues.append("guess_email_present")
            if (definite or row.get("already_in_index") or any(c["meta"].get("already_in_index") for c in matched.values())
                    or any(counts[key] > 1 for key in match_keys(row))):
                issues.append("duplicate")
            if "level_1a" in flags:
                issues.append("permanent_lighting")
            if "level_1b" in flags and not (main and priority == "C" and row.get("has_verified_portable_retail_sku") is True):
                issues.append("service_without_verified_c_retail_exception")
            if row.get("confirmed_competitor") is True or row.get("rental_only_without_purchasing") is True:
                issues.append("excluded_business")
        for col in TARGET_ZH_COLS:
            field = FIELDS[col-1]
            value = row.get(field)
            if (qualified or value) and not re.search(r"[\u4e00-\u9fff]", str(value or "")):
                issues.append("missing_chinese_hint_" + field)
        has_real_procurement = any(c.get("procurement_and_risk", {}).get("procurement") for c in matched.values())
        if not has_real_procurement and re.search(
                r"direct(?:ly)? (?:sourc|import|purchas)|switch(?:ing)? suppliers?|bulk purchas|"
                r"confirmed order|(?:确认|明确|正在|计划|大量|批量|直接).{0,5}(?:采购|直采|进口|换供|下单|OEM)",
                str(row.get("signal") or row.get("purchase_signal") or ""), re.I):
            warnings.append({"row": ref, "warning": "verify_procurement_claim_against_source"})
        if issues:
            errors.append({"row": ref, "errors": issues})
        if qualified and priority in ("A", "B", "C"):
            pools["A" if priority == "A" else "B/C"].append(n)
    rng = random.Random(a.seed)
    sample = []
    for group, items, fraction in (("A", pools["A"], 1), ("B/C", pools["B/C"], .2),
                                   ("likely_irrelevant", list(range(len(irrelevant))), .1)):
        for i in sorted(rng.sample(items, math.ceil(len(items)*fraction))):
            row = irrelevant[i] if group == "likely_irrelevant" else rows[i-1]
            clean = {k: row[k] for k in ("id", "company", "name", "website", "priority") if k in row
                     and not BAD_TEXT.search(str(row[k]))}
            sample.append({"group": group, "source_row": i+1 if group == "likely_irrelevant" else i, **clean})
    write_json(a.out_report, {"market": a.market, "passed": not errors, "checked": len(rows),
                              "errors": errors, "warnings": warnings})
    write_json(a.out_spot_check, sample)
    return int(bool(errors))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="command", required=True)
    export = subs.add_parser("export-index")
    export.add_argument("--market", choices=["na", "eu", "all"], required=True)
    for flag in ("--master", "--dd"):
        export.add_argument(flag, action="append", type=Path)
    export.add_argument("--out", type=Path, required=True)
    batch = subs.add_parser("batch-places")
    batch.add_argument("--queries-csv", type=Path, required=True)
    batch.add_argument("--dedup-index", type=Path, required=True)
    batch.add_argument("--out-dir", type=Path, required=True)
    batch.add_argument("--monthly-cap", type=int, default=1250)
    batch.add_argument("--cache-ttl-days", type=int, default=90)
    for flag in ("--dry-run", "--no-cache", "--force"):
        batch.add_argument(flag, action="store_true")
    probe = subs.add_parser("preprobe")
    probe.add_argument("--input", type=Path, action="append", default=[])
    for flag in ("--places-json", "--web-json", "--dedup-index"):
        probe.add_argument(flag, type=Path)
    probe.add_argument("--out-dir", type=Path, required=True)
    probe.add_argument("--keywords", type=Path, default=KEYWORDS)
    probe.add_argument("--workers", type=int, default=10)
    probe.add_argument("--per-domain-delay", type=float, default=.6)
    probe.add_argument("--max-pages-per-site", type=int, default=8)
    probe.add_argument("--timeout", type=float, default=12)
    probe.add_argument("--shard-size", type=int, default=15)
    validate = subs.add_parser("validate-batch")
    for flag in ("--decisions", "--cards-dir", "--dedup-index", "--out-report", "--out-spot-check"):
        validate.add_argument(flag, type=Path, required=True)
    validate.add_argument("--market", choices=["na", "eu"], required=True)
    validate.add_argument("--seed", type=int, default=42)
    a = parser.parse_args(argv)
    handlers = {"export-index": export_index, "batch-places": batch_places,
                "preprobe": preprobe, "validate-batch": validate_batch}
    return handlers[a.command](a) or 0


if __name__ == "__main__":
    raise SystemExit(main())
