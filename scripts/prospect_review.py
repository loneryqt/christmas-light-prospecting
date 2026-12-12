"""Offline second gate for new prospects. No workbook or network writes."""
import argparse
import hashlib
import json
import math
import re
import tempfile
from collections import defaultdict
from pathlib import Path

if __package__:
    from . import prospect_pipeline as p
else:
    import prospect_pipeline as p


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def present(value):
    return isinstance(value, str) and bool(value.strip())


def load_batch(folder):
    manifest = p.read_json(folder / "preprobe_manifest.json")
    files = {name + ".json" for name in p.ROUTE_FILES.values()}
    files.update(f.name for f in folder.glob("cards_fast_*.json"))
    require(files == set(manifest["files"]), "manifest/file mismatch")
    cards = {}
    for name in sorted(files):
        for card in p.records(folder / name):
            meta = card["meta"]
            key = meta.get("id")
            require(present(key) and key not in cards, f"missing or duplicate card id: {key}")
            route = card["auto_route"]["route"]
            require((route == "FAST_REVIEW" and re.fullmatch(r"cards_fast_\d+\.json", name))
                    or p.ROUTE_FILES.get(route, "") + ".json" == name, f"{key}: wrong route file")
            cards[key] = card
    require(cards and len(cards) == manifest["sites"], "empty/incomplete cards")
    return cards


def plan(cards, rows, market, index, warnings):
    groups, reasons, decisions = defaultdict(list), defaultdict(set), {}
    for row in rows:
        key = row["id"]
        require(key in cards and key not in decisions, f"unmatched or repeated decision: {key}")
        require(not set(row).intersection(p.HEADERS), f"{key}: use English keys only")
        decisions[key] = row
    for key, card in cards.items():
        route = card["auto_route"]["route"]
        if route == "LIKELY_IRRELEVANT":
            groups["Filtered"].append(key)
        if key not in decisions:
            require(route == "LIKELY_IRRELEVANT", f"{key}: missing decision")
            if p.card_risks(card):
                reasons[key].add("risk")
            continue
        row = decisions[key]
        status = row["conclusion"]
        require(status in ("Qualified", "Candidate", "Skip"), f"{key}: invalid conclusion")
        require(p.domain(row["website"]) == p.domain(card["meta"].get("website")),
                f"{key}: website mismatch")
        if p.card_risks(card) or row.get("possible_dup") or row.get("risk_resolution_note"):
            reasons[key].add("risk")
        for field in ("first_wave", "window_confirmed", "high_fit"):
            require(isinstance(row.get(field), bool), f"{key}: specify {field} as boolean")
        if row["window_confirmed"]:
            require(present(row.get("window_note")), f"{key}: missing account-specific window evidence")
        if row["first_wave"] or row["window_confirmed"] or row["high_fit"]:
            reasons[key].add("priority")
            require(present(row.get("next_action")), f"{key}: missing next action")
        if row["first_wave"]:
            require(status == "Qualified" and present(row.get("factory_fit")),
                    f"{key}: first wave needs qualification and factory fit")
        if status == "Qualified":
            require(row["priority"] in ("A", "B", "C"), f"{key}: grade")
            groups["A" if row["priority"] == "A" else "B/C"].append(key)
            require(p.http_url(row.get("contact_src")) and present(row.get("email_tag")),
                    f"{key}: contact source/role missing")
            sku = any(s["url"] == row["product_src"] and s["availability"] == "in_stock_or_cart"
                      for s in card["product_evidence"]["skus"])
            email = any(e["email"].casefold() == row["email"].casefold()
                        and e["source_url"] == row["contact_src"] for e in card["contact_and_people"]["emails"])
            if not sku or not email:
                reasons[key].add("check_original")
        else:
            groups[status].append(key)
            require(present(row.get("risk_or_gap")), f"{key}: explain exclusion or gap")
            if status == "Skip":
                require(row.get("skip_reason") in ("duplicate", "competitor", "unrelated", "service_only"),
                        f"{key}: unsupported exclusion")
    for w in warnings:
        reasons[rows[w["row"] - 1]["id"]].add(w["warning"])
    for group, fraction in (("A", 1), ("B/C", .2), ("Candidate", .1), ("Skip", .1), ("Filtered", .1)):
        pool = sorted(groups[group], key=lambda k: digest([market, group, k]))
        for key in pool[:math.ceil(len(pool)*fraction)]:
            reasons[key].add(group)
    tasks = []
    def order(key):
        row = decisions.get(key, {})
        return (not row.get("window_confirmed"), not row.get("first_wave"),
                not row.get("high_fit"), "risk" not in reasons[key], key)

    for key in sorted(reasons, key=order):
        row = decisions.get(key, {})
        task = dict(id=key, reasons=sorted(reasons[key]), website=cards[key]["meta"].get("website"),
                    conclusion=row.get("conclusion", "Filtered"), reviewer="", result="", source="", note="")
        if row.get("conclusion") == "Qualified":
            task.update(product_src=row["product_src"], contact_src=row["contact_src"],
                        email=row["email"], product_quote="", contact_quote="", role_confirmed=False)
        tasks.append(task)
    return dict(version=1, fingerprint=digest([market, index, cards, rows, warnings]), tasks=tasks)


def check(expected, filled):
    require(expected["fingerprint"] == filled["fingerprint"] and filled["version"] == 1, "stale review")
    tasks = {t["id"]: t for t in filled["tasks"]}
    require(len(tasks) == len(filled["tasks"]) == len(expected["tasks"]) > 0, "review count mismatch")
    for template in expected["tasks"]:
        key = template["id"]
        task = tasks[key]
        require(all(task[k] == v for k, v in template.items() if v != "" and v is not False),
                f"{key}: changed assignment")
        require(task["result"] == "confirmed" and task["reviewer"] in ("Neon", "Codex", "human")
                and p.http_url(task["source"]) and present(task["note"]), f"{key}: pending or disputed")
        if template["conclusion"] == "Qualified":
            require(present(task["product_quote"]) and task["role_confirmed"] is True
                    and task["email"].casefold() in {e.casefold() for e in p.EMAIL.findall(task["contact_quote"])},
                    f"{key}: missing product quote, exact email or role verification")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--market", choices=["na", "eu"], required=True)
    for flag in ("--cards-dir", "--decisions", "--dedup-index"):
        parser.add_argument(flag, required=True, type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--plan", type=Path)
    action.add_argument("--check", type=Path)
    a = parser.parse_args(argv)
    try:
        index = p.read_json(a.dedup_index)
        require(index["metadata"]["sources"] and index["metadata"]["market"] in (a.market, "both", "all"),
                "wrong or empty dedup index")
        cards = load_batch(a.cards_dir)
        rows = p.records(a.decisions)
        with tempfile.TemporaryDirectory() as d:
            a.out_report, a.out_spot_check, a.seed = Path(d)/"report.json", Path(d)/"sample.json", 42
            failed = p.validate_batch(a)
            report = p.read_json(a.out_report)
            require(not failed, str(report["errors"]))
        expected = plan(cards, rows, a.market, index, report["warnings"])
        if a.plan:
            with a.plan.open("x", encoding="utf-8") as stream:
                json.dump(expected, stream, ensure_ascii=False, indent=2)
            print("PENDING", len(expected["tasks"]))
        else:
            check(expected, p.read_json(a.check))
            print("PASS", expected["fingerprint"], len(expected["tasks"]))
        return 0
    except (ValueError, KeyError, TypeError, AttributeError, OSError) as exc:
        print("BLOCKED", exc)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
