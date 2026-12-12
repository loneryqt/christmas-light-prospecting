# 圣诞灯串外贸获客工作台

从一条在售灯串，追到负责选品的团队。这个项目把北美和欧洲的多语言搜客、买家背调和人工评分放在同一个本地工作流中。

**[立即试用](#立即试用) · [搜客词表](skills/holiday-lighting-prospecting/references/search-scope.md) · [买家背调](skills/buyer-due-diligence/SKILL.md) · [导入自己的名单](docs/WORKBOOK_SCHEMA.md)**

## 立即试用

1. 在 GitHub 点击 **Code → Download ZIP**，解压到可写目录。准备 Node.js 22 或 24。
2. Windows 双击 `start.cmd`。其他系统在解压目录运行 `node board/server.js`。
3. 打开 [本地看板](http://127.0.0.1:8791/)。关闭终端或按 Ctrl+C 停止。

看板随附 6 家虚构商户和本地图表，演示无需安装 npm 包、Python 或配置 API。示例中的 .invalid 地址仅用于展示。

### 第一次核查

在总览选“采购路径”，找到“演示 · 雪松园艺”。它在售 200 LED 暖白密集灯串，只有通用邮箱。点击核查，查看商品证据，给联系可用性打分，写下需要确认的采购岗位并保存。进入“人工回传”完成二次确认，或导出 CSV。评分只影响本地预览。

## 怎样找到圣诞灯串买家

| 市场 | 可以直接搜索的词 | 打开商品页后核对 |
|---|---|---|
| 美国 | `"5mm wide angle" "Christmas lights" garden center` | 灯珠规格、线色、可连接长度 |
| 加拿大 | `"twinkle Christmas lights" "Christmas store" Canada` | 常亮与闪烁比例、控制器 |
| 荷兰 | `clusterverlichting "extra warm wit" tuincentrum` | 灯珠数、发光长度、定时功能 |
| 德国 | `Lichterkette Weihnachten Batterie Timer Gartencenter` | 供电方式、定时、室内外用途 |

也可搜索冰条灯、网灯、窗帘灯、铜线灯串和独立出售的发光小树。排除仅做永久屋檐照明或安装的服务商。库存说明商家经营这个品类，采购权限和换供意向需要另查。

## 让 AI 协助研究

将解压目录作为工作区，指明 [搜客 Skill](skills/holiday-lighting-prospecting/SKILL.md) 和 [背调 Skill](skills/buyer-due-diligence/SKILL.md)。可直接使用下面的任务。

> 先读两个 SKILL.md 和 docs/WORKBOOK_SCHEMA.md。用荷兰语查找 5 家销售密集灯串的园艺中心。逐家记录具体商品页、灯珠数、库存状态、公开商务邮箱原文、联系方式来源和核验日期。按采购主体去重。缺证的列为候选，写明下一步。按 demo.json 格式另存 private/batch.json 供我复核。只查公开网页，不调用付费 API，不外联。

复核后按字段说明导入。看板读取已整理的记录，联网研究需使用支持浏览的助手或自行检索。

## 可选 Python 工具

使用 Python 3.11+，执行 `python -m pip install -r requirements.txt`。运行 `python scripts/prospect_pipeline.py --help` 查看 Excel 查重、官网预筛和批次校验命令。另有 [复核工具](scripts/prospect_review.py) 和 [Excel 质量审计](scripts/audit_prospect_quality.py)。

Google Places 仅供可选的实体店发现。将 .env.example 复制为 .env 并自行填写密钥。先核对账户计费和限额，脚本估算仅供参考。详见 [研究流程](docs/WORKFLOW.md)。

## 数据保存在本机

只在本机使用。客户和打分记录保存在 local.json 与 private/。分享项目时使用原始下载包。图表使用随附的 Apache ECharts，版权声明见 [库文件](board/public/shared/echarts.min.js)。
