# CDE 说明书样本库验收

> 历史验收：本报告只证明 1 份 PDF 试验在当时通过，不代表当前一期运行方案。2026-07-13 起一期停止 PDF 自动解析，当前 10 药合同验收以 `api-samples/pilot-registry.json` 和 `npm run validate` 为准。

检查日期：2026-07-12

| 项目 | 结果 | 证据/说明 |
| --- | --- | --- |
| 10 个代表性候选及纳入理由 | 通过 | `PILOT_SELECTION.md`、`data/pilot-selection.json` |
| 来源追溯字段 | 通过（合同） | Schema 强制 CDE 页面、PDF URL、获取时间和方式 |
| PDF 与 SHA-256 | 1/10 通过 | 阿莫西林胶囊 PDF 文件头、265790 字节、8页和 SHA-256 均通过 |
| 标准章节和版本模型 | 通过 | `IMPORT_CONTRACT.md`、`PARSING_AND_DEGRADATION.md` |
| 扫描件和低置信度降级 | 通过 | `ocr-candidate`、`partial`、`manual-only`、`pdf-only` |
| JSON Schema 和字段校验 | 通过 | 5 项自动化测试通过，0 个依赖漏洞 |
| 疫苗/院内注射剂过滤 | 通过（合同测试） | 即使未进入 10 个样本，也强制 `selfMedicationSearch=hidden` |
| 人工核对报告 | 1/10 通过 | 首份8页已渲染，20个章节边界和页面三项摘要已核对 |
| 页面字段映射 | 通过 | 三项摘要 + “查看更多”用药指南悬浮框 |
| 10 份真实来源、PDF、解析和导入验收 | 1/10 通过，整体阻塞 | 首份导入 JSON 通过；等待其余9份 |

当前只可宣称“首份试跑通过”，不得宣称“首批 10 份样本验收通过”。首份 CDE 详情页可见字段仍待正常浏览器独立复验。
