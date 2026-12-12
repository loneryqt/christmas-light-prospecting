"""Local, single-writer handoff log for either lead model."""
import argparse
import json
import sys
from pathlib import Path


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    cli = argparse.ArgumentParser()
    cli.add_argument("folder", type=Path)
    cli.add_argument("--lead", choices=["Codex", "Antigravity"])
    cli.add_argument("--revision", type=int)
    cli.add_argument("--update", type=Path, help="JSON list of id, state, next, evidence")
    a = cli.parse_args()
    files = sorted(a.folder.glob("checkpoint-??????.json"))
    data = json.loads(files[-1].read_text(encoding="utf-8-sig"))
    rows = {r["id"]: r for r in data["rows"]}
    if len(rows) != len(data["rows"]):
        cli.error("duplicate IDs")
    if a.lead or a.update:
        if not a.lead or a.revision != data["revision"]:
            cli.error("supply current revision and lead")
        if a.update:
            if a.lead != data["lead"]:
                cli.error("switch lead before updating")
            seen = set()
            for change in json.loads(a.update.read_text(encoding="utf-8-sig")):
                key = change["id"]
                if key not in rows or key in seen or change["state"] not in ("todo", "hold", "done"):
                    cli.error("invalid update")
                seen.add(key)
                for field in ("state", "next", "evidence"):
                    if not isinstance(change[field], str) or not change[field].strip():
                        cli.error("missing field")
                    rows[key][field] = change[field]
        data["lead"] = a.lead
        data["revision"] += 1
        target = a.folder / ("checkpoint-%06d.json" % data["revision"])
        with target.open("x", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    print(data["lead"], data["revision"], len(rows))
    for row in rows.values():
        if row["state"] == "todo":
            print(row["id"], row["next"])


if __name__ == "__main__":
    main()
