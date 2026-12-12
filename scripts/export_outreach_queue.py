#!/usr/bin/env python3
"""Build a deterministic, read-only daily outreach queue from a Prospects workbook."""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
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
GENERIC_LOCAL_PARTS = {
    "info", "sales", "service", "support", "contact", "customerservice",
    "customercare", "office", "shop", "store", "admin", "mail", "hello",
    "questions", "inquiries", "enquiries", "gardencenter", "nursery", "events",
    "marketing", "orders", "rewards", "design",
}
FREEMAIL_DOMAINS = {"gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com"}
RETAIL_GUARDS = (
    "retail only", "exclude landscap", "exclude install", "exclude rental",
    "仅对接零售", "排除安装", "只对接零售",
)
SKU_GUARDS = (
    "confirm standalone", "sku unverified", "confirm string-light", "verify recurring",
    "confirm current string-light", "核实",
)
EMAIL_RE = re.compile(
    r"(?<![A-Z0-9.!#$%&'*+/=?^_`{|}~-])([A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+)",
    re.IGNORECASE,
)


def cell_text(value: object) -> str:
    return "" if value is None else str(value).strip()


def normalize_country(value: str) -> str:
    country = value.strip()
    lowered = country.casefold()
    if lowered in {"ca", "canada"}:
        return "Canada"
    if lowered in {"us", "usa"}:
        return "US"
    if lowered == "us/ca":
        return "US/CA"
    return country or "(blank)"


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


def public_emails(value: object) -> tuple[str, str]:
    found = [match.group(1).strip(".,;:!?<>()[]{}\"'") for match in EMAIL_RE.finditer(cell_text(value))]
    return (found[0] if found else "", ";".join(found))


def find_latest_workbook(versions_dir: Path) -> Path:
    candidates = []
    for path in versions_dir.glob("*.xlsx"):
        match = re.search(r"v(\d+)", path.name, flags=re.IGNORECASE)
        if match:
            candidates.append((int(match.group(1)), path.name.casefold(), path))
    if not candidates:
        raise FileNotFoundError(f"No versions/*.xlsx workbook with a vNNN version number in {versions_dir}")
    return max(candidates)[2]


def build_queue(workbook_path: Path, daily_limit: int = 20) -> dict:
    if daily_limit < 1:
        raise ValueError("--daily-limit must be >= 1")
    # Non-read-only mode is still read-only in behavior and preserves hyperlink metadata
    # used by the audit script's URL normalization convention.
    wb = load_workbook(workbook_path, read_only=False, data_only=True)
    try:
        if wb.sheetnames != ["Prospects"]:
            raise ValueError(f"Expected exactly one sheet named Prospects; found {wb.sheetnames!r}")
        ws = wb["Prospects"]
        headers = [ws.cell(1, col).value for col in range(1, 27)]
        if ws.max_column != 26 or headers != EXPECTED_HEADERS:
            raise ValueError("Workbook does not have the exact canonical 26-column Prospects schema")

        rows = []
        domains_to_rows: dict[str, list[int]] = defaultdict(list)
        for row_number in range(2, ws.max_row + 1):
            values = [ws.cell(row_number, col).value for col in range(1, 27)]
            company = cell_text(values[1])
            if not company:
                continue
            primary_email, all_emails = public_emails(values[8])
            priority = cell_text(values[0]).upper()
            local = primary_email.rsplit("@", 1)[0].casefold() if primary_email else ""
            email_domain = primary_email.rsplit("@", 1)[-1].casefold() if primary_email else ""
            wave = (
                1 if priority == "A" and primary_email else
                2 if priority == "B" and primary_email and local not in GENERIC_LOCAL_PARTS else
                3 if priority == "B" and primary_email else
                4 if priority == "C" and primary_email else
                5 if not primary_email else
                5
            )
            website_cell = ws.cell(row_number, 6)
            domain = normalized_domain(website_cell)
            if domain:
                domains_to_rows[domain].append(row_number)
            # Column 17 is intentionally never consulted for an email route.
            if len(values) > 16:
                values[16] = None
            combined = " ".join(cell_text(value) for value in values).casefold()
            rows.append({
                "wave": wave,
                "suggested_day": "",
                "row_number": row_number,
                "priority": priority,
                "company": company,
                "country_normalized": normalize_country(cell_text(values[2])),
                "location": cell_text(values[3]),
                "contact_name": cell_text(values[6]),
                "primary_email": primary_email,
                "all_public_emails": all_emails,
                "email_tag": cell_text(values[9]),
                "website": cell_text(website_cell.hyperlink.target if website_cell.hyperlink and website_cell.hyperlink.target else website_cell.value),
                "is_freemail": bool(email_domain in FREEMAIL_DOMAINS),
                "retail_only_guard": any(term.casefold() in combined for term in RETAIL_GUARDS),
                "verify_sku_before_quote": any(term.casefold() in combined for term in SKU_GUARDS),
                "shared_domain_warning": "",
                "b2b_entry": cell_text(values[22]),
                "pitch_angle": cell_text(values[24]),
            })

        for row in rows:
            domain = normalized_domain(ws.cell(row["row_number"], 6))
            shared = [number for number in domains_to_rows.get(domain, []) if number != row["row_number"]]
            if shared:
                row["shared_domain_warning"] = f"{domain}: shared with row(s) {', '.join(map(str, shared))}"
        priority_rank = {"A": 0, "B": 1, "C": 2}
        rows.sort(key=lambda item: (item["wave"], priority_rank.get(item["priority"], 3), item["is_freemail"], item["row_number"]))
        emailed = [row for row in rows if row["wave"] <= 4]
        for index, row in enumerate(emailed):
            row["suggested_day"] = index // daily_limit + 1

        wave_counts = Counter(str(row["wave"]) for row in rows)
        country_counts = Counter(row["country_normalized"] for row in rows)
        return {
            "workbook": workbook_path.name,
            "total_leads": len(rows),
            "daily_limit": daily_limit,
            "counts_by_wave": {str(wave): wave_counts.get(str(wave), 0) for wave in range(1, 6)},
            "counts_by_country": dict(sorted(country_counts.items())),
            "freemail_flag_count": sum(row["is_freemail"] for row in rows),
            "retail_only_flag_count": sum(row["retail_only_guard"] for row in rows),
            "shared_domain_flag_count": sum(bool(row["shared_domain_warning"]) for row in rows),
            "total_outreach_days": (len(emailed) + daily_limit - 1) // daily_limit,
            "day_1_preview": [row for row in rows if row["suggested_day"] == 1 and row["wave"] in (1, 2)][:10],
            "queue": rows,
        }
    finally:
        wb.close()


CSV_COLUMNS = [
    "wave", "suggested_day", "row_number", "priority", "company", "country_normalized",
    "location", "contact_name", "primary_email", "all_public_emails", "email_tag", "website",
    "is_freemail", "retail_only_guard", "verify_sku_before_quote", "shared_domain_warning",
    "b2b_entry", "pitch_angle",
]


def write_csv(path: Path, queue: list[dict]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=CSV_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(queue)


def markdown_report(report: dict) -> str:
    lines = [
        f"# Outreach queue: {report['workbook']}", "",
        f"- Total leads: {report['total_leads']}",
        "- Counts by wave: " + ", ".join(f"{wave}: {count}" for wave, count in report["counts_by_wave"].items()),
        "- Counts by normalized country: " + ", ".join(f"{country}: {count}" for country, count in report["counts_by_country"].items()),
        f"- Flags: freemail {report['freemail_flag_count']}, retail-only {report['retail_only_flag_count']}, shared-domain {report['shared_domain_flag_count']}",
        f"- Total outreach days at {report['daily_limit']}/day: {report['total_outreach_days']}",
        "", "## Day 1 preview (Wave 1/2)", "",
        "| Wave | Row | Company | Priority | Contact | Email | Country |",
        "|---:|---:|---|:---:|---|---|---|",
    ]
    for row in report["day_1_preview"]:
        lines.append(f"| {row['wave']} | {row['row_number']} | {row['company']} | {row['priority']} | {row['contact_name']} | {row['primary_email']} | {row['country_normalized']} |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workbook", type=Path, help="Workbook path (defaults to latest versions/vNNN*.xlsx)")
    parser.add_argument("--daily-limit", type=int, default=20)
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown")
    parser.add_argument("--out-csv", type=Path, help="Optional destination for a UTF-8-SIG queue CSV")
    args = parser.parse_args(argv)
    if args.daily_limit < 1:
        parser.error("--daily-limit must be >= 1")
    root = Path(__file__).resolve().parent.parent
    workbook_path = (args.workbook or find_latest_workbook(root / "versions")).resolve()
    if not workbook_path.is_file():
        parser.error(f"Workbook not found: {workbook_path}")
    try:
        report = build_queue(workbook_path, args.daily_limit)
    except Exception as exc:
        print(f"Outreach queue failed: {exc}", file=sys.stderr)
        return 1
    if args.out_csv:
        write_csv(args.out_csv, report["queue"])
    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(markdown_report(report), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
