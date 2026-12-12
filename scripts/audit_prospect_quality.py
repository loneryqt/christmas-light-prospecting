#!/usr/bin/env python3
"""Read-only quality audit for versioned Prospects workbooks."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlsplit

from openpyxl import load_workbook


EXPECTED_HEADERS = [
    "优先级", "公司", "国家", "城市与州省", "类型与规模", "官网", "联系人",
    "职位", "公开邮箱", "邮箱标签", "自有品牌与代工", "品类证据与切入点",
    "产品来源", "人物或背景来源", "邮箱或联系来源", "核验日期", "猜测邮箱",
    "跟进状态", "检索批次备注", "来源批次", "导入版本", "导入日期",
    "B2B供货入口", "采购信号", "开发切入点", "来源表核验备注",
]
EXCLUSION_KEYWORDS = [
    "permanent light",
    "permanent lighting",
    "installation-only",
    "installation only",
    "light installer",
    "rental-only",
    "rental only",
    "永久照明",
    "纯安装",
]
MOJIBAKE_MARKERS = ("????", "\ufffd")


def cell_text(value: object) -> str:
    return "" if value is None else str(value).strip()


def normalize_country(value: str) -> str:
    country = value.strip()
    normalized = country.casefold()
    if normalized in {"ca", "canada"}:
        return "Canada"
    if normalized == "us":
        return "US"
    if normalized == "us/ca":
        return "US/CA"
    return country or "(blank)"


def normalized_company(value: object) -> str:
    text = cell_text(value).casefold()
    without_punctuation = "".join(
        char for char in text if not unicodedata.category(char).startswith("P")
    )
    return " ".join(without_punctuation.split())


def exact_company_key(value: object) -> str:
    return " ".join(cell_text(value).casefold().split())


def normalized_domain(cell) -> str:
    value = cell.hyperlink.target if cell.hyperlink and cell.hyperlink.target else cell.value
    text = cell_text(value)
    if not text:
        return ""
    if "://" not in text and not text.startswith("//"):
        text = "//" + text
    try:
        host = urlsplit(text).hostname or ""
    except ValueError:
        host = ""
    host = host.casefold().rstrip(".")
    while host.startswith("www."):
        host = host[4:]
    return host


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def duplicate_groups(items: dict[str, list[dict]], *, distinct_names: bool = False) -> list[dict]:
    groups = []
    for key, rows in sorted(items.items()):
        names = {item.get("company", "") for item in rows}
        if len(rows) > 1 and (not distinct_names or len(names) > 1):
            groups.append({"key": key, "rows": [item["row"] for item in rows], "companies": sorted(names)})
    return groups


def find_latest_workbook(versions_dir: Path) -> Path:
    candidates = []
    for path in versions_dir.glob("*.xlsx"):
        match = re.search(r"v(\d+)", path.name, flags=re.IGNORECASE)
        if match:
            candidates.append((int(match.group(1)), path.name.casefold(), path))
    if not candidates:
        raise FileNotFoundError(f"No versions/*.xlsx workbook with a vNNN version number in {versions_dir}")
    return max(candidates)[2]


def audit(workbook_path: Path) -> dict:
    root = Path(__file__).resolve().parent.parent
    output_path = root / "outputs" / "north-american-string-lights" / workbook_path.name
    errors = []
    wb = load_workbook(workbook_path, read_only=False, data_only=False)
    try:
        sheet_names = list(wb.sheetnames)
        ws = wb["Prospects"] if "Prospects" in sheet_names else wb[wb.sheetnames[0]]
        headers = [ws.cell(1, col).value for col in range(1, 27)]
        sheet_valid = sheet_names == ["Prospects"]
        column_count = ws.max_column
        columns_valid = column_count == 26 and headers == EXPECTED_HEADERS
        if not sheet_valid:
            errors.append(f"Expected exactly one sheet named Prospects; found {sheet_names!r}")
        if not columns_valid:
            errors.append(f"Expected the exact 26-column Prospects header; found {column_count} columns")

        leads = []
        mojibake_hits = []
        exclusion_hits = []
        exact_names: dict[str, list[dict]] = defaultdict(list)
        normalized_names: dict[str, list[dict]] = defaultdict(list)
        domains: dict[str, list[dict]] = defaultdict(list)
        priorities = Counter()
        countries = Counter()
        normalized_countries = Counter()
        contact_routes = Counter()
        outreach_ready_ab_with_email = 0

        for row_number in range(1, ws.max_row + 1):
            values = [ws.cell(row_number, col).value for col in range(1, 27)]
            company = cell_text(values[1])
            row_strings = [cell_text(value) for value in values if isinstance(value, str)]
            joined = "\n".join(row_strings)
            for marker in MOJIBAKE_MARKERS:
                if marker in joined:
                    mojibake_hits.append({"row": row_number, "company": company, "marker": marker})
            if row_number == 1 or not company:
                continue
            lead = {"row": row_number, "company": company}
            leads.append(lead)

            priority = cell_text(values[0]).upper()
            priorities[priority if priority in {"A", "B", "C"} else "other"] += 1
            country = cell_text(values[2]) or "(blank)"
            countries[country] += 1
            normalized_countries[normalize_country(cell_text(values[2]))] += 1

            public_email = cell_text(values[8])
            guessed_email = cell_text(values[16])
            if priority in {"A", "B"} and "@" in public_email:
                outreach_ready_ab_with_email += 1
            if "@" in public_email:
                contact_routes["has_at_email"] += 1
            elif public_email:
                contact_routes["portal_or_phone_only"] += 1
            else:
                contact_routes["empty_public_email"] += 1
            if guessed_email:
                contact_routes["has_guessed_email"] += 1

            exact_names[exact_company_key(company)].append(lead)
            normalized_names[normalized_company(company)].append(lead)
            domain = normalized_domain(ws.cell(row_number, 6))
            if domain:
                domains[domain].append(lead)

            lowered = joined.casefold()
            terms = [term for term in EXCLUSION_KEYWORDS if term.casefold() in lowered]
            if terms:
                exclusion_hits.append({"row": row_number, "company": company, "keywords": terms})

        exact_duplicates = duplicate_groups(exact_names)
        punctuation_duplicates = duplicate_groups(normalized_names, distinct_names=True)
        domain_duplicates = duplicate_groups(domains)

        output_exists = output_path.is_file()
        master_hash = sha256(workbook_path)
        output_hash = sha256(output_path) if output_exists else None
        hash_match = bool(output_exists and master_hash == output_hash)
        if mojibake_hits:
            errors.append(f"Found {len(mojibake_hits)} mojibake marker hit(s)")
        if not hash_match:
            errors.append("Master/output SHA-256 parity failed" if output_exists else f"Matching output workbook not found: {output_path}")

        structural_checks = {
            "single_prospects_sheet": sheet_valid,
            "exact_26_column_schema": columns_valid,
            "mojibake_free": not mojibake_hits,
            "master_output_sha256_match": hash_match,
        }
        return {
            "workbook": str(workbook_path),
            "output_workbook": str(output_path),
            "total_leads": len(leads),
            "outreach_ready_ab_with_email": outreach_ready_ab_with_email,
            "sheet_names": sheet_names,
            "column_count": column_count,
            "headers_valid": columns_valid,
            "priority_counts": {key: priorities.get(key, 0) for key in ("A", "B", "C", "other")},
            "country_counts": dict(sorted(countries.items())),
            "normalized_country_counts": dict(sorted(normalized_countries.items())),
            "company_duplicates_exact": exact_duplicates,
            "company_duplicates_normalized_punctuation": punctuation_duplicates,
            "domain_duplicates": domain_duplicates,
            "contact_route_counts": {key: contact_routes.get(key, 0) for key in (
                "has_at_email", "portal_or_phone_only", "empty_public_email", "has_guessed_email"
            )},
            "exclusion_keyword_hits": exclusion_hits,
            "mojibake_hits": mojibake_hits,
            "sha256": {"master": master_hash, "output": output_hash, "matched": hash_match},
            "structural_checks": structural_checks,
            "passed": not errors,
            "errors": errors,
        }
    finally:
        wb.close()


def markdown_report(report: dict) -> str:
    lines = [
        f"# Prospect workbook quality audit: {Path(report['workbook']).name}",
        "",
        f"**Result:** {'PASS' if report['passed'] else 'FAIL'}",
        f"**Total leads:** {report['total_leads']}",
        f"**Outreach ready A/B with email:** {report['outreach_ready_ab_with_email']}",
        f"**Sheet / columns:** {', '.join(report['sheet_names'])} / {report['column_count']} (exact schema: {report['headers_valid']})",
        "",
        "## Priority counts",
        "",
        "| A | B | C | Other |",
        "|---:|---:|---:|---:|",
        "| {A} | {B} | {C} | {other} |".format(**report["priority_counts"]),
        "",
        "## Country counts",
        "",
        "| Country | Leads |",
        "|---|---:|",
    ]
    lines.extend(f"| {country} | {count} |" for country, count in report["country_counts"].items())
    lines.extend(["", "## Normalized country counts", "", "| Country | Leads |", "|---|---:|"])
    lines.extend(f"| {country} | {count} |" for country, count in report["normalized_country_counts"].items())
    lines.extend(["", "## Contact routes", "", "| Route | Leads |", "|---|---:|"])
    lines.extend(f"| {route} | {count} |" for route, count in report["contact_route_counts"].items())
    for title, key in (
        ("Exact company duplicates", "company_duplicates_exact"),
        ("Punctuation-normalized company duplicates", "company_duplicates_normalized_punctuation"),
        ("Duplicate normalized domains", "domain_duplicates"),
    ):
        lines.extend(["", f"## {title}", ""])
        groups = report[key]
        if groups:
            lines.extend(f"- `{group['key']}`: rows {', '.join(map(str, group['rows']))} ({'; '.join(group['companies'])})" for group in groups)
        else:
            lines.append("None")
    lines.extend(["", "## Exclusion keyword hits", ""])
    lines.extend(
        f"- Row {hit['row']} — {hit['company']}: {', '.join(hit['keywords'])}"
        for hit in report["exclusion_keyword_hits"]
    ) if report["exclusion_keyword_hits"] else lines.append("None")
    lines.extend(["", "## Mojibake and SHA-256", "", f"- Mojibake hits: {len(report['mojibake_hits'])}",
                  f"- Output parity: {report['sha256']['matched']}",
                  f"- Master SHA-256: `{report['sha256']['master']}`",
                  f"- Output SHA-256: `{report['sha256']['output'] or 'missing'}`"])
    if report["errors"]:
        lines.extend(["", "## Structural errors", ""])
        lines.extend(f"- {error}" for error in report["errors"])
    return "\n".join(lines) + "\n"


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, help="Workbook path (defaults to latest versions/vNNN*.xlsx)")
    parser.add_argument("--json", action="store_true", help="Write JSON instead of Markdown")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    workbook_path = args.workbook or find_latest_workbook(root / "versions")
    workbook_path = workbook_path.resolve()
    if not workbook_path.is_file():
        print(f"Workbook not found: {workbook_path}", file=sys.stderr)
        return 1
    try:
        report = audit(workbook_path)
    except Exception as exc:
        error_report = {"workbook": str(workbook_path), "passed": False, "errors": [f"Workbook audit failed: {exc}"]}
        print(json.dumps(error_report, ensure_ascii=False, indent=2) if args.json else "# Prospect workbook quality audit\n\nFAIL\n\n- " + error_report["errors"][0])
        return 1

    print(json.dumps(report, ensure_ascii=False, indent=2) if args.json else markdown_report(report), end="" if args.json else "")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
