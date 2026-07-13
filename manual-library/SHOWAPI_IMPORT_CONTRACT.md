# ShowAPI 结构化药品信息导入合同

状态：一期当前有效合同（2026-07-13）  
适用接口：ShowAPI/万维易源产品 1468，名称查询 `1468-4`，详情查询 `1468-3`

## 1. 边界与身份

- 一期已停止将 CDE PDF 自动解析结果作为运行时数据源；历史 PDF、SHA-256 和核对材料只作证据留存。
- 查询入口只要求药品名称，但用户选择结果前必须看到药品名称、批准文号、规格、生产厂家和剂型。
- 运行时不得自动选择同名结果的第一条。唯一上游身份为 `provider=showapi-1468 + drugId`。
- 名称、批准文号、规格或厂家不一致时，视为不同记录，不拼接字段。
- 供应商未提供说明书版本、逐字段官方来源和原 PDF，必须分别标记为 `supplier-not-provided`，不得推断。

## 2. 原始响应留存

每次合同样本采集至少记录：

| 字段 | 规则 |
| --- | --- |
| `retrievedAt` | ISO 8601 获取时间 |
| `rawResponseFile` | 不含 AppKey 的原始 JSON 相对路径 |
| `sha256` | 原始 JSON 文件的 SHA-256，小写 64 位十六进制 |
| `resultCount` | 供应商返回总数 |
| `page` / `maxResult` | 请求分页参数 |
| `feeCount` | 供应商计费次数，仅用于试跑核对 |

AppKey 只允许存在服务端环境变量；不得出现在原始响应、冻结样本、浏览器代码、构建产物、日志或交接文档中。

## 3. 标准记录

代表记录用于合同回归，必需字段如下：

| 标准字段 | ShowAPI 候选字段 | 页面用途 |
| --- | --- | --- |
| `drugId` | `drugId` | 上游记录身份 |
| `drugName` | `drugName` / `tymc` | 药品名称 |
| `genericName` | `tymc` / `drugName` | 通用名 |
| `approvalNumber` | `pzwh` | 批准文号核对 |
| `specification` | `gg` / `bz` | 规格核对 |
| `manufacturer` | `manu` | 生产厂家核对 |
| `dosageForm` | `jx` | 剂型及过滤 |
| `functionalIndications` | `syz` / `zylb` | 详情页三项摘要之一 |
| `dosage` | `yfyl` / `lryy` | 详情页三项摘要之一 |
| `storage` | `zc` | 详情页三项摘要之一 |

“查看更多”可映射 `jj`、`zysx`、`blfy`、`ywxhzy`、`yxq`、`bz` 等供应商字段。字段只做空白清理和安全的类型归一，不摘要、不改写、不使用 AI 补齐。

## 4. 版本与缺失

- `schemaVersion` 是本地合同版本，不是说明书版本。
- `generatedAt` 是样本登记表生成时间，不是药品说明书更新时间。
- 说明书版本固定记为 `supplier-not-provided`，直到供应商提供可审计字段。
- 任一字段缺失时显示“供应商未提供”，不得从其他厂家、规格、批准文号或 CDE PDF 拼接。
- 上游失败、超时、业务码异常或响应非 JSON 时返回明确错误；不得退回演示原文或相似记录。

## 5. 过滤与医疗安全

每条记录必须包含或计算以下标记：

- `vaccine`
- `injectable`
- `hospitalAdministrationOnly`
- `prescriptionOnly`
- `selfMedicationSearch`
- `fixedReminder`

一期 10 药样本排除疫苗、注射液和注射剂。命中疫苗、注射剂或仅限医院操作场景时不得进入自备药查询推荐流。处方药允许查询时必须显著警示。所有记录的 `fixedReminder` 必须为 `not-derived-from-drug-reference`：说明书用法用量不能生成或修改个体剂量、频次、疗程和提醒计划。

## 6. 10 药试跑与人工核对

冻结登记表为 `api-samples/pilot-registry.json`，包含 10 个代表性口服、吸入、眼用和外用药品。代表记录由采集脚本按字段完整度与剂型匹配选择，仅用于合同回归，`selectionPolicy.runtimeAutoSelect` 必须为 `false`。

人工抽样至少核对：

1. 原始 JSON 的 SHA-256 可重算且与登记表一致；
2. `drugId` 能回溯到原始响应中的同一记录；
3. 药名、批准文号、规格、厂家和剂型逐项一致；
4. 三个摘要字段与原始响应逐字一致（只允许空白归一）；
5. 页面显示第三方来源、版本缺失和核对提示；
6. 不自动选择搜索结果、不衍生提醒、不泄露 AppKey。

## 7. 采集与验收命令

```powershell
cd "<仓库克隆目录>\manual-library"
npm run capture:showapi
npm run validate
npm test
```

重新采集会产生上游调用和计费，只能在许可、配额与变更范围确认后执行。日常回归应直接验证已冻结的原始响应和登记表。

JSON Schema：`schema/showapi-pilot.schema.json`。业务校验：`lib/showapi-contract-validator.mjs`。页面运行时映射见 `../STRUCTURED_DRUG_API_INTEGRATION.md`。
