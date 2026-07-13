# 结构化药品信息样本与历史 PDF 试验

状态：一期当前运行方案已切换为 ShowAPI 结构化药品信息；10 个代表药品的原始响应、SHA-256、标准字段、过滤标记和导入合同已完成并通过验收。CDE PDF 自动解析已于 2026-07-13 明确停止，原有 1 份阿莫西林 PDF 及解析材料只作历史试验和来源证据，不再进入页面字段生成。

## 安全边界

- 首批仅处理 10 个明确品种，不使用 Crawl、Map、批量抓取、增强代理或绕过访问保护。
- ShowAPI 原始响应只用于内部试跑与合同回归，生产展示、缓存和长期使用许可仍待确认。
- 不使用生成式 AI 或跨记录拼接补齐缺失字段。
- Firecrawl 不作为 CDE 下载通道；其转换结果不能替代官方原 PDF 和本地 SHA-256。
- 疫苗、仅限医院操作药品及不适合自备药查询的记录由合同字段过滤；虽然不进入本批 10 个样本，测试仍覆盖过滤规则。

## 目录

- `data/showapi-pilot-candidates.json`：当前 10 个候选品种、查询名和纳入理由。
- `api-samples/pilot-registry.json`：10 药冻结登记表。
- `api-samples/raw/`：去除凭据后的原始响应及 SHA-256 校验对象。
- `schema/showapi-pilot.schema.json`：当前 JSON Schema 2020-12 导入合同。
- `SHOWAPI_IMPORT_CONTRACT.md`：当前字段、版本、缺失、过滤和验收规则。
- `reports/SHOWAPI_PILOT_REVIEW.md`：10/10 工程一致性核对与尚未完成的药师审核边界。
- `data/pilot-selection.json`、`schema/manual-import.schema.json`、`samples/` 和 PDF 脚本：历史 PDF 试验材料。
- `samples/original/`：内部试跑原 PDF；因许可范围待确认，默认忽略且不随独立仓库分发。`npm run validate:legacy-pdf` 在干净克隆中校验结构化清单，持有获准原文件时使用 `npm run validate:legacy-pdf:source` 额外核验文件大小和 SHA-256。
- `samples/import/`：通过人工核对后待导入的 JSON。
- `scripts/extract-pdf.mjs`：本地 PDF 原生文本候选提取。
- `scripts/validate-import.mjs`：Schema、业务规则、文件头、大小和 SHA-256 校验。
- `reports/`：来源检查、人工核对和验收记录。

## 使用

```powershell
cd "<仓库克隆目录>\manual-library"
npm install
npm test
npm run validate
```

只有在明确需要复核历史 PDF 试验时才运行 `npm run validate:legacy-pdf`。`capture:showapi` 会请求上游并可能计费，日常验收不得重复采集。

当前规则见 [SHOWAPI_IMPORT_CONTRACT.md](./SHOWAPI_IMPORT_CONTRACT.md)。[IMPORT_CONTRACT.md](./IMPORT_CONTRACT.md)、[PARSING_AND_DEGRADATION.md](./PARSING_AND_DEGRADATION.md) 和 [PROTOTYPE_FIELD_MAPPING.md](./PROTOTYPE_FIELD_MAPPING.md) 仅记录已停止的 PDF 试验。
