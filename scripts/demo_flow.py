"""Offline simulation. All sources and decisions are fictional."""
from pathlib import Path
from tempfile import mkdtemp
import subprocess
import sys
import prospect_pipeline as p


def run(script, *args):
    subprocess.run([sys.executable, str(Path(__file__).with_name(script+".py")), *args],check=True)


Path("private").mkdir(exist_ok=True)
b = Path(mkdtemp(prefix="demo-",dir="private"))/"batch"
run("workflow","init",b,"--market","eu")
site="https://winter-demo.invalid"
product=site+"/products/cluster"
contact=site+"/contact"
email="info@winter-demo.invalid"
row=dict(id="EU-9001",company="虚构冬日花园",country="NL",website=site,priority="B",
         conclusion="Qualified",date="2026-01-01",scores=[18,16,23,22],identity="演示园艺店",
         type_scale="园艺零售",email=email,email_tag="通用咨询",contact_src=contact,
         brand_oem="品牌待核",evidence="暖白密集灯串 600 LED，可加购",product_src=product,
         status="待复核",b2b_entry="待核",signal="在售，采购权未知",pitch="核对定时款",
         check_note="虚构演示",next_action="查供应商入口",first_wave=False,high_fit=False,
         window_confirmed=False)
card=dict(meta=dict(id=row["id"],name=row["company"],website=site),auto_route=dict(route="FAST_REVIEW"),
          probe_health=dict(status="OK"),procurement_and_risk={},
          product_evidence=dict(skus=[dict(url=product,availability="in_stock_or_cart")]),
          contact_and_people=dict(emails=[dict(email=email,source_url=contact)]))
files=[k+".json" for k in p.ROUTE_FILES.values()]+["cards_fast_01.json"]
for name in files:
    p.write_json(b/"cards"/name,[card] if name.startswith("cards_fast") else [])
p.write_json(b/"cards/preprobe_manifest.json",dict(sites=1,files=files))
p.write_json(b/"decisions.json",[row])
run("workflow","plan",b,"--market","eu")
print("仅演示，以下模拟复核只适用于脚本内置的虚构记录",flush=True)
plan=p.read_json(b/"review.json")
plan["tasks"][0].update(reviewer="Codex",result="confirmed",note="虚构演示，无实际核验",
                        source=site,product_quote=row["evidence"],contact_quote=email,role_confirmed=True)
p.write_json(b/"review.json",plan)
run("workflow","build",b,"--market","eu")
run("prospect_resume",b/"release")
run("export_outreach_queue","--workbook",b/"release/prospects.xlsx","--out-csv",b/"queue.csv")
print(b)
