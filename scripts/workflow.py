"""Local append-only research batches. Run from the project root."""
import argparse
import hashlib
import json
import re
from pathlib import Path
from datetime import date
from openpyxl import Workbook
import prospect_pipeline as p
import prospect_review as review

DD = "唯一编号 原表优先级 建议优先级 评分 结论 公司 国家 官网 决策人 职位 公开邮箱 电话 主体规模 产品SKU证据 采购与贸易信号 风险 沟通切入点 下一步 来源URL 核验日期".split()


def excel(path, sheet, headers, rows):
    book = Workbook()
    ws = book.active
    ws.title = sheet
    ws.append(headers)
    for row in rows:
        ws.append(row)
        for cell in ws[ws.max_row]:
            if cell.data_type == "f":
                cell.data_type = "s"
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = ws.dimensions
    book.save(path)


def index(rows):
    refs = [dict(company=r["company"], **p.identity(r["company"], r["website"], r.get("phone"))) for r in rows]
    return {**{k: sorted({v for ref in refs for v in ref[k] if v}) for k in p.identity("", "")},
            "company_refs": refs, "metadata": {"market": "all", "sources": [
                {"count": len(rows), "sha256": review.digest(rows)}]}}


def convert(r):
    grade = {"Qualified": r.get("priority"), "Candidate": "候选", "Skip": "剔除"}[r["conclusion"]]
    scores = r["scores"]
    if len(scores) != 4 or any(type(n) is not int or not 0 <= n <= 25 for n in scores):
        raise ValueError("四维评分异常")
    if not all(str(r.get(k) or "").strip() for k in ["company","country","website","next_action","date"]):
        raise ValueError("缺公司、国家、官网、下一步或核验日期")
    date.fromisoformat(r["date"])
    return dict(id=r["id"], company=r["company"], country=r["country"], website=r["website"],
                grade=grade, scores=scores, state="done" if grade=="剔除" else "todo",
                contact=r.get("contact",""), title=r.get("role",""), email=r.get("email",""),
                email_tag=r.get("email_tag",""), email_source=r.get("contact_src",""),
                verify_date=r["date"], dd_identity=r.get("identity",""), dd_product=r.get("evidence",""),
                product_source=r.get("product_src",""), dd_risk=r.get("risk_or_gap",""),
                dd_next=r["next_action"], dd_trade=r.get("signal",""), dd_talk=r.get("pitch",""),
                reason=r.get("risk_or_gap",""), followup=r.get("status",""))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=["init","plan","build"])
    cli.add_argument("batch", type=Path)
    cli.add_argument("--market", choices=["na","eu"], required=True)
    cli.add_argument("--previous", type=Path, help="previous release/records.json")
    a = cli.parse_args()
    b = a.batch
    old = p.records(a.previous) if a.previous else []
    idx = b/"index.json"
    if a.action == "init":
        b.mkdir(parents=True, exist_ok=False)
        p.write_json(idx,index(old))
        p.write_json(b/"previous.json",old)
        return
    old = p.records(b/"previous.json")
    if p.read_json(idx) != index(old):
        raise ValueError("历史数据与索引不一致")
    decisions = b/"decisions.json"
    args = ["--market",a.market,"--cards-dir",str(b/"cards"),"--decisions",str(decisions),
            "--dedup-index",str(idx)]
    if a.action == "plan":
        return review.main(args+["--plan",str(b/"review.json")])
    if review.main(args+["--check",str(b/"review.json")]):
        return 1
    new = p.records(decisions)
    if not new or any(not re.fullmatch(a.market.upper()+r"-[1-9]\d{0,7}",r["id"]) for r in new):
        raise ValueError("使用稳定的市场编号，如 EU-1001")
    rows = old+new
    board = [convert(r) for r in rows]
    if len({c["id"] for c in board}) != len(rows):
        raise ValueError("重复编号")
    out = b/"release"
    out.mkdir()
    p.write_json(out/"records.json",rows)
    p.write_json(out/"local.json",board)
    p.write_json(out/"checkpoint-000001.json",dict(lead="Codex",revision=1,rows=[
        dict(id=c["id"],company=c["company"],state=c["state"],next=c["dd_next"],
             evidence=c["product_source"] or c["website"]) for c in board]))
    excel(out/"prospects.xlsx","Prospects",p.HEADERS,
          [[r.get(k,"") for k in p.FIELDS] for r in rows if r["conclusion"]=="Qualified"])
    excel(out/"diligence.xlsx","Due_Diligence",DD,[
        [c["id"],r.get("priority",""),c["grade"],sum(c["scores"]),r["conclusion"],
         c["company"],c["country"],c["website"],c["contact"],c["title"],c["email"],r.get("phone",""),
         c["dd_identity"],c["dd_product"],c["dd_trade"],c["dd_risk"],c["dd_talk"],c["dd_next"],
         "\n".join(filter(None,[c["product_source"],r.get("bg_src"),c["email_source"]])),c["verify_date"]]
        for c,r in zip(board,rows)])
    p.write_json(out/"sha256.json",{f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in out.iterdir()})
    print(out,len(rows),"records")


if __name__ == "__main__":
    raise SystemExit(main())
