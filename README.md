# 圣诞灯串外贸获客｜从找买家到跟进复盘

[v0.3 发布说明](https://github.com/loneryqt/christmas-light-prospecting/releases/tag/v0.3) · [下载 v0.3 ZIP](https://github.com/loneryqt/christmas-light-prospecting/releases/download/v0.3/christmas-light-prospecting-v0.3.zip)

**[完整操作手册](docs/PLAYBOOK.md) · [更新记录](CHANGELOG.md) · [离线流程示例](scripts/demo_flow.py)**

## v0.3 新增 AI 获客工作台

安装 Node.js 22 或 24，解压后在根目录运行 `npm start`，打开 [AI 获客](http://127.0.0.1:8791/ai.html)。无需 API 密钥即可试用。首次使用可载入德国园艺中心示例，修改客户匹配范围与单家核查深度，展开完整指令后复制给 AI。

也可按 Skill 提交到本地收件箱。接收依赖能访问项目文件的 AI 对话，网页不会自动启动模型、调用付费接口或发送邮件。完整步骤见[任务收件箱与评分说明](docs/PLAYBOOK.md#ai-获客与任务收件箱)。

| 阶段 | 你会得到什么 |
|---|---|
| 选市场、查重、多语言网页与可选地图搜索 | 检索记录、候选官网、重复及待反查线索 |
| 官网预筛、主体和商品背调 | 商品、邮箱用途、采购入口和风险证据卡 |
| AI 辅助判断、原页复核 | 合格主表、全量背调档案、抽检记录 |
| 评分、人工回传、任务接力 | 本地看板、确认归档、可恢复的待办 |
| 跟进准备与复盘 | 分批队列、反馈台账和下一轮检索方向 |

### 让 AI 带你跑完整流程

```text
请下载 https://github.com/loneryqt/christmas-light-prospecting 到全新目录，阅读 README.md、docs/PLAYBOOK.md 和两个 skills 下的 SKILL.md。
使用 Python 3.11+ 在 .venv 中安装 requirements.txt，运行 scripts/demo_flow.py。展示输出位置、主表、背调、接力和跟进队列。仅在根目录不存在 local.json 时，将这次虚构演示的 release/local.json 复制到根目录，启动 node board/server.js，打开欧洲页。不要覆盖已有名单。
然后询问我的产品规格、可供市场、目标渠道、已有名单和预算。按操作手册制定首批检索计划。实际研究逐条保留来源，缺证列候选。不得把演示数据或模拟确认带入真实批次。付费调用、生成邮件和发送分别等待授权。
```

只想体验看板可用下面的简版提示词。完整流程中的网页研究和采购判断需要人或具备联网能力的 AI 参与。

从一条在售灯串，追到负责选品的团队。这个项目把北美和欧洲的多语言搜客、买家背调和人工评分放在同一个本地工作流中。

**[立即试用](#立即试用) · [搜客词表](skills/holiday-lighting-prospecting/references/search-scope.md) · [买家背调](skills/buyer-due-diligence/SKILL.md) · [导入自己的名单](docs/WORKBOOK_SCHEMA.md)**

## 让 AI 拉取并启动项目

把下面整段复制给能在你电脑上联网、读写文件和运行终端命令的 AI 助手。演示看板直接运行源码，无需编译。

```text
请在我的电脑上实际下载并启动「圣诞灯串外贸获客工作台」，完成后给我可点击的本地地址。

1. 检查操作系统、Git 和 node --version。优先使用已安装的 Node.js 22 或 24。缺少可用的 Node.js 时，先征得我同意再安装。
2. 在当前工作区选一个全新的目录，执行
   git clone --depth 1 https://github.com/loneryqt/christmas-light-prospecting.git christmas-light-prospecting
   如果目录已存在，改用未占用的目录名，保留旧文件。没有 Git 时，下载并解压
   https://github.com/loneryqt/christmas-light-prospecting/archive/refs/heads/main.zip
3. 进入含 README.md 和 board/server.js 的项目根目录，阅读启动说明。只用随附的 demo.json，无需 npm install、Python、API 密钥或 GitHub 登录。不要导入私人数据、运行联网搜客或发送邮件。
4. 用独立终端或可持续运行的后台进程执行 node board/server.js。仅在本机运行，默认端口 8791。若被占用，为新进程设置环境变量 PORT 为其他空闲端口，保留原服务。
5. 确认新进程仍在运行。用实际端口访问 http://127.0.0.1:8791/ 和 /api/hub，确认首页返回 HTTP 200、接口返回的 customers 数组有 6 家演示商户且 errors 为空。失败时查看日志，修复环境或端口问题后重试。
6. 保持服务运行，告诉我看板链接、项目所在目录、检查结果和如何停止本次进程。如果你的终端运行在远程沙箱，或会话结束时进程会退出，请说明限制，给我适用于本机的启动命令。
```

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
