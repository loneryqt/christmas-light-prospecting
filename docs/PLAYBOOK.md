# 从产品到跟进的操作手册

在仓库根目录运行命令。看板使用 Node.js，完整流程另需 Python 3.11+。先在独立虚拟环境中执行以下命令。

```sh
python -m pip install -r requirements.txt
python scripts/demo_flow.py
```

脚本只处理内置的虚构商户，在 private 下新建独立目录。可对照生成的 decisions.json 学习字段。模拟复核只演示格式。做真实业务时请另起批次。

## 1　确定买家画像和本轮缺口

记录市场、渠道、供电、灯珠数、长度、包装、起订量、交期和可提供的合规文件。未知写待核。先查历史覆盖和集团关系，按独立采购主体计数。每批在新目录保存 search.csv，字段为日期、市场、城市、渠道、检索词、来源、调用数、费用、新主体数、合格数、主要缺口。

首次与后续批次分别使用下面两条命令。第二条等首批完成后再运行。每批只选一个市场，后续传入上一次累计档案，跨市场一并查重。

```sh
python scripts/workflow.py init private/b01 --market eu
python scripts/workflow.py init private/b02 --market na --previous private/b01/release/records.json
```

## 2　找官网，先查重

读[多语言词表](../skills/holiday-lighting-prospecting/references/search-scope.md)。例如用荷兰语搜索 clusterverlichting 600 led tuincentrum，德国用 Lichterkette Timer Gartencenter。网页查独立电商，实体门店可选 Places。地图无官网但业态强相关时用店名和城市反查，停业与确定重复单列。无官网者留在搜索台账待查。

可选地图步骤在 private/b01/queries.csv 写表头 query,region,language,pages 和一行 tuincentrum Utrecht,NL,nl,1。下面只预演。获准实际计费并配置自己的密钥后才去掉 --dry-run，脚本每页请求 20 条。核对 tier1_websites.json 和第二层待反查列表。

```sh
python scripts/prospect_pipeline.py batch-places --queries-csv private/b01/queries.csv --dedup-index private/b01/index.json --out-dir private/b01/maps --dry-run
```

合并两个渠道，按公司、母子公司、域名、地址和电话去重。为保留对象分配稳定编号，在 private/b01/sites.json 写数组。将示例替换为真实的公开官网，勿用内网地址。

```json
[{"id":"EU-1001","company":"虚构示例","website":"https://shop.invalid","product_url":"https://shop.invalid/products/cluster"}]
```

## 3　官网预筛与四路背调

```sh
python scripts/prospect_pipeline.py preprobe --web-json private/b01/sites.json --dedup-index private/b01/index.json --out-dir private/b01/cards --workers 4 --per-domain-delay 1 --max-pages-per-site 8
```

向联网助手提供以下任务。遇到访问限制停止自动抓取，页面异常或淡季缺货转人工补证。

> 阅读 skills/buyer-due-diligence/SKILL.md。按 cards 的原编号逐家查官网，分开核实主体、具体商品、采购路径、竞争风险。保留原文、日期和链接。用公司名加 inkoop 或 leverancier worden 查供应商入口。客服标客服。按 scripts/demo_flow.py 的 row 字段输出 private/b01/decisions.json 数组，使用英文键，描述用中文。每家公司补上 bg_src、identity、risk_or_gap、next_action 与四维 scores。无证据不猜邮箱。不要运行模拟确认。

四维评分依次为采购、联系、产品、风险可控，各 0–25 分。合格记录用 Qualified 和 A/B/C，普通新增须有独立在售商品与公开邮箱。Candidate 写缺口。Skip 写 skip_reason，限 duplicate、competitor、unrelated、service_only。风险升级须实际复核后再填 reviewed_by 和 risk_resolution_note。暂缓表单例外另行人工复核，新增校验仍要求邮箱。

## 4　原页复核后生成新版本

```sh
python scripts/workflow.py plan private/b01 --market eu
```

打开 review.json，逐项回原页，保留任务和指纹。填写 reviewer（human、Codex 或 Neon）、source、note。合格项另填 product_quote、含精确邮箱的 contact_quote 和 role_confirmed。仅证据一致时填 result 为 confirmed。争议项先修订决定，保留旧计划并移到另一文件名，重新生成。程序检查字段和一致性，实际证据由复核人负责。

```sh
python scripts/workflow.py build private/b01 --market eu
python scripts/audit_prospect_quality.py --workbook private/b01/release/prospects.xlsx
python scripts/prospect_resume.py private/b01/release
```

release 下 prospects.xlsx 只含合格项，diligence.xlsx 包含所有已裁决项。sha256.json 记录初始文件哈希。records.json 用于下一批累计查重。新增流程只追加，已入库对象的修订需另存新版本，先核对旧编号和来源。

## 5　看板、接力与回传

停止看板，备份原 local.json 和 private/local。将 release/local.json 复制到项目根目录，运行 node board/server.js。[看板字段](WORKBOOK_SCHEMA.md)。人工评分后到“人工回传”逐条确认并归档。确认与接力不会自动改主表，另起版本时核对编号、原值、新值、依据与确认人。

单人写入。将变更数组保存到 private/b01/changes.json，每项含 id、state、next、evidence。状态用 todo、hold、done。用上一步显示的当前负责人和修订号更新，示例适用于首版。

```sh
python scripts/prospect_resume.py private/b01/release --lead Codex --revision 1 --update private/b01/changes.json
```

## 6　跟进与复盘

```sh
python scripts/export_outreach_queue.py --workbook private/b01/release/prospects.xlsx --daily-limit 20 --out-csv private/b01/queue.csv
```

按采购部门、供应商注册、销售客服分别复查。通用邮箱先核实转交路径。选一个在售 SKU 对照已确认的长度、供电、包装和合规能力，写明能提供什么和还需问什么。排除重复、已拒绝和停止联系对象。生成邮件与发送各需单独授权，工具止于队列。

在 private 下维护跟进表，按编号记录渠道、负责人、最近动作、回复、下一步、日期和停止联系标记。分渠道统计新增主体、合格数、采购入口、实际触达、有效回复、询价、寄样和订单。分母为零时标未统计。若某组词带来很多安装服务商，下一批加具体商品规格与零售词。只有客服入口时，优先补查采购部门。
