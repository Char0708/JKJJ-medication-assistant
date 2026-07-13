# 结构化药品信息样本与历史 CDE PDF 交接

交接日期：2026-07-13  
目录：`<仓库克隆目录>\manual-library`

## 当前结论

一期已确认放弃 CDE PDF 自动解析。原因是说明书长文本、复杂表格、扫描件和医学语义无法在当前范围内稳定转成适合居民端阅读的结构化内容；继续扩展会形成不可接受的误配与版本风险。

当前运行方案改为 ShowAPI/万维易源 1468 结构化药品信息接口：`1468-4` 按名称查询，`1468-3` 按药品 ID 获取详情。第三方字段必须标注来源和“供应商未提供说明书版本”，不能称为 CDE 官方原文。原有阿莫西林 CDE PDF、SHA-256、解析 JSON 和人工核对报告保留为历史试验证据；PDF 只在批准文号、规格、厂家精确匹配时作为可选原文链接，不参与页面字段生成。

架构决定见 [`decisions/2026-07-13-medication-assistant-structured-drug-source.md`](./decisions/2026-07-13-medication-assistant-structured-drug-source.md)。

## 已完成

- 10 个非疫苗、非注射液、非注射剂的代表性药品清单与纳入理由。
- 10 次名称查询原始 JSON 留存、获取时间和 SHA-256 校验。
- 10 条代表记录的药名、批准文号、规格、厂家、剂型及三个页面章节。
- ShowAPI JSON Schema、业务校验器、采集脚本和自动化合同测试。
- 疫苗、注射剂、仅限医院操作、处方药、自备药查询和提醒衍生过滤标记。
- 运行时名称查询、分页、详情回源、缓存和错误降级。
- 药品详情页仅展示功能主治、用法用量、贮藏条件；“查看更多”打开用药指南底部悬浮框。
- CDE PDF 解析代码与当前页面运行链路解耦。

## 10 药试跑状态

冻结登记表：[`manual-library/api-samples/pilot-registry.json`](./manual-library/api-samples/pilot-registry.json)。10 个查询均成功，原始响应 SHA-256 可重算，代表记录可回溯。代表记录只用于合同回归，运行时不得自动选择同名结果第一条。

样本覆盖苯磺酸氨氯地平片、盐酸二甲双胍缓释片、阿莫西林胶囊、头孢克肟颗粒、布洛芬混悬液、对乙酰氨基酚片、布地奈德粉雾剂、左氧氟沙星滴眼液、莫匹罗星软膏和复方感冒灵片。

## 当前导入合同

详见 [`manual-library/SHOWAPI_IMPORT_CONTRACT.md`](./manual-library/SHOWAPI_IMPORT_CONTRACT.md)。核心门禁：

- `provider + drugId` 是记录身份；药名相同不代表同一药品。
- 详情页必须展示批准文号、规格和厂家供用户核对。
- 缺失字段原样缺失，不跨记录拼接，不用 AI 补齐。
- 说明书版本固定标记为供应商未提供。
- 药品参考信息不得生成或修改个体提醒。
- AppKey 仅保存在已忽略的服务端环境文件中。

## 历史 PDF 材料

`manual-library/samples/`、`schema/manual-import.schema.json`、`scripts/extract-pdf.mjs`、`scripts/build-import.mjs` 及旧报告均为历史试验，不再继续扩展到 10 或 30～50 份，也不作为一期运行时回退源。需要审计首份试验时可运行 `npm run validate:legacy-pdf`。

仍然禁止全量爬虫、绕过 CDE 网站保护、使用第三方数据库或 AI 补齐官方原文。未确认 ShowAPI 居民端展示、缓存和长期使用许可前，不得批量扩大样本或生产上线。

## 验证命令

```powershell
cd "<仓库克隆目录>\manual-library"
npm test
npm run validate
npm run validate:legacy-pdf
npm audit --audit-level=high

cd "<仓库克隆目录>\prototype"
npm test
npm run build
npm audit --audit-level=high
```

生产上线前仍需：确认数据许可、供应商来源与更新机制、正式后端密钥管理、限流审计、药师抽样核对和页面视觉回归。
