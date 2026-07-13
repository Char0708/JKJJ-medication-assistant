# 说明书导入合同

> 历史状态（2026-07-13）：一期已停止 PDF 自动解析，本合同不再是运行时导入合同，仅用于保留首份 PDF 试验的可追溯证据。当前合同见 [SHOWAPI_IMPORT_CONTRACT.md](./SHOWAPI_IMPORT_CONTRACT.md)。

合同版本：`1.0.0`  
Schema：[manual-import.schema.json](./schema/manual-import.schema.json)

## 记录边界

一个 JSON 对应一个批准文号、一个具体规格/厂家组合和一个不可变 PDF 版本。不同批准文号、规格、厂家或 PDF 校验值不得合并为同一记录。

## 顶层字段

| 对象 | 用途 |
| --- | --- |
| `product` | 药品名称、通用名、批准文号、剂型、规格、持有人和生产厂家。 |
| `source` | CDE 页面、PDF 地址、获取时间、获取方式、使用范围和许可状态。 |
| `document` | 原 PDF 相对路径、SHA-256、MIME、字节数和页数。 |
| `version` | 不可变版本 ID、官方日期、版本标签和前一版本。 |
| `sections` | 标准章节原文、页码、提取方式、置信度和人工核对状态。 |
| `processing` | 原生/扫描/混合 PDF、解析状态、展示降级和身份匹配。 |
| `eligibility` | 疫苗、注射剂、院内操作、处方药、自备药查询和提醒过滤。 |
| `review` | PDF 打开、页数、身份字段和章节抽样核对结果。 |

## 版本模型

`manualVersionId` 推荐格式：

```text
{批准文号小写拼音化}-{版本日期YYYYMMDD}-{sha256前12位}
```

- 优先使用说明书“核准日期/修改日期”中的最近日期。
- 官方日期缺失时使用获取日期，但 `versionLabel` 必须明确“官方版本日期未提供”。
- PDF SHA-256 变化即新增版本，禁止覆盖旧版本。
- 只有来源页面明确指出当前版本时，`isCurrentAtRetrieval` 才可为 `true`。
- 旧版本通过 `supersedesVersionId` 串联，页面默认展示最新已核对版本，但仍保留历史追溯。

## 导入门禁

结构化展示必须同时满足：

1. CDE 页面和 PDF 地址均为官方 HTTPS 地址。
2. 原文件以 `%PDF-` 开头，字节数和 SHA-256 与 JSON 一致。
3. 药名、批准文号、规格和厂家匹配，`identityMatch=matched`。
4. `functionalIndications`、`dosage`、`storage` 三章齐全。
5. 总体和每个展示章节置信度不低于 `0.85`。
6. 展示章节均人工核对为 `verified`，整条记录 `review.result=approved`。

任何一项不满足都必须降级为 `pdf-only` 或 `hidden`。

## 首份试跑后的合同修订

- CDE 官方下载文件可能保留详情页和官方文件名，但不暴露稳定的直接 PDF URL；此时 `pdfUrl` 允许为 `null`，但必须记录 `sourceRecordId` 和 `downloadFileName`。
- PDF 正文可能有“批准文号”标题却未填写内容。批准文号可由 CDE 来源元数据提供，此时使用 `identityMatch=matched-with-source-metadata`，并在人工核对记录中明确 PDF 字段缺失。
- `document.pdfMetadata` 记录 PDF 内部创建/修改时间、生成器和指纹，但这些技术元数据不等同于官方说明书核准日期或修改日期。
- `isCurrentAtRetrieval=null` 表示当前版本状态无法从已保存证据独立确认，不得擅自标为最新版本。
