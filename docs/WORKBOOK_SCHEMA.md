# 导入看板

停止服务，将根目录 [demo.json](../demo.json) 复制成 local.json，替换为自己的 UTF-8 JSON 数组。重启后顶部显示“本地数据”。移走 local.json 即可回到演示。两个模式的评分和归档分别在 private/local 与 private/demo。

每个对象代表一家商户。必填 id（NA-1001 或 EU-1001 格式，正整数无前导零，保持唯一稳定）、company、grade（A、B、C 表示合格，也可填候选、剔除）、state（todo、hold、done）、scores（采购信号、联系可用性、商品匹配、风险可控，各 0–25 整数，风险越低得分越高）。

可选 country、city、website、dd_identity、dd_product、product_source、email、email_tag、email_source、verify_date、contact、title、purchase_signal、dd_risk、dd_next、reason。来源填完整网页地址。缺证时保留候选，勿以分数代替证据。

例如，以下记录缺少公开联系方式。

```json
[{"id":"EU-9001","company":"示例花园","country":"NL","grade":"候选","state":"todo","scores":[10,0,15,18],"dd_product":"暖白网灯","dd_next":"查官网联系页"}]
```

保留已打分客户的编号和公司名。更换整套名单时先备份 local.json 和 private/local，另用新解压目录。Excel 审计工具单独使用 Prospects 工作表，26 列顺序见 scripts/audit_prospect_quality.py 的 EXPECTED_HEADERS。
