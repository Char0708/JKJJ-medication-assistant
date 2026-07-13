# 原型字段映射

> 历史状态（2026-07-13）：本文描述 CDE PDF 试验映射。当前运行时页面映射见 [SHOWAPI_IMPORT_CONTRACT.md](./SHOWAPI_IMPORT_CONTRACT.md) 和 `../STRUCTURED_DRUG_API_INTEGRATION.md`。

## 药品详情页摘要

详情页只展示以下三项，均来自当前 `manualVersionId`：

| 页面字段 | 导入字段 | 展示门禁 |
| --- | --- | --- |
| 功能主治 | `sections.functionalIndications.text` | 章节置信度 ≥ 0.85 且人工 `verified`。 |
| 用法用量 | `sections.dosage.text` | 同上；不得覆盖医院原始医嘱。 |
| 贮藏条件 | `sections.storage.text` | 同上。 |

页面摘要采用最多两行预览。点击“查看更多”打开底部悬浮框，不另建新路由。

## 用药指南悬浮框

悬浮框先完整重复三项摘要，再按以下字段展示详细信息：

| 页面字段 | 导入字段 |
| --- | --- |
| 药品通用名 | `product.genericName` |
| 商品名 | `product.brandName` |
| 禁忌 | `sections.contraindications.text` |
| 注意事项 | `sections.precautions.text` |
| 不良反应 | `sections.adverseReactions.text` |
| 药物相互作用 | `sections.interactions.text` |
| 有效期 | `sections.shelfLife.text` |
| 包装 | `sections.packaging.text` |
| 批准文号 | `product.approvalNumber` |
| 上市许可持有人 | `product.marketingAuthorizationHolder` |
| 生产厂家 | `product.manufacturer` |
| 说明书版本 | `version.versionLabel` |
| 完整 PDF | `document.originalFile`，打开前复核当前版本 SHA-256 |

`processing.presentationStatus=pdf-only` 时隐藏三项摘要和指南字段，只保留“查看完整官方 PDF”和解析降级说明；`hidden` 时整条说明书不可查询。

## 虚构演示数据

居民端不再包含内存 Mock 适配器；虚构用药、医嘱和提醒事实统一由 `backend/scripts/seed.js` 写入 MySQL。它们不是 CDE 正式内容；真实导入前不得将演示文字改成医学说明书原文，也不得使用用户截图中的第三方说明书内容。
