# 用药助手

状态：页面原型、ShowAPI 结构化药品查询、本地 MySQL 后端、提醒状态机、模拟消息 Outbox、审计和页面 API 联调已完成。2026-07-13 已确认一期放弃 CDE PDF 自动解析；第三方摘要不得标成官方原文，历史 CDE PDF 只作可选证据链接。

独立克隆本仓库后，先读 [REQUIREMENTS.md](./REQUIREMENTS.md)、[DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md) 和本页“一期交付索引”。处方范围、说明书一期来源、提醒渠道、亲情账号权限和医疗安全边界已经完成第一轮确认；真实接口仍由外部项目组后续接入。

## 当前阶段

1. 页面原型与交互：已完成，见 [`prototype/`](./prototype/) 和 [`PROTOTYPE_HANDOFF.md`](./PROTOTYPE_HANDOFF.md)。
2. 结构化药品信息 10 药样本与导入合同：已完成试跑，生产许可待确认。
3. 后端数据、提醒闭环和最小管理台：已完成，见 [`BACKEND_HANDOFF.md`](./BACKEND_HANDOFF.md)。
4. 本地联调和阶段验收：已完成；15 项核心和 2 项补充验收均有重新执行证据，生产适配仍由外部项目组后续接入。
5. 微信小程序入口：以 `web-view` 直接承载已经验收的居民端 Web 应用，不维护第二套页面；执行构建后生成 `miniapp/dist/build/mp-weixin/`，接入说明见 [`miniapp/README.md`](./miniapp/README.md)。该决定只适用于本模块一期交付，不作为后续模块的技术路线；后续模块以原生微信小程序模块为目标。

本模块一期交付独立可运行演示，使用模拟身份、处方、亲情关系、人脸认证和消息；所有模拟能力必须置于可替换适配层之后。真实医院处方、真实用户体系、亲情账号、人脸认证、微信消息和 AI 由其他项目组接入。

## 一期交付索引

- 验收结论：[`PHASE1_ACCEPTANCE_REPORT.md`](./PHASE1_ACCEPTANCE_REPORT.md)
- 15 项核心矩阵和 2 项补充验收：[`PHASE1_ACCEPTANCE_MATRIX.md`](./PHASE1_ACCEPTANCE_MATRIX.md)
- 完整运行/故障排查：[`RUNBOOK.md`](./RUNBOOK.md)
- 已知限制与上线阻塞：[`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md)
- 外部团队交接：[`EXTERNAL_INTEGRATION_HANDOFF.md`](./EXTERNAL_INTEGRATION_HANDOFF.md)
- Provider 稳定行为：[`PRODUCTION_ADAPTER_CONTRACT.md`](./PRODUCTION_ADAPTER_CONTRACT.md)
- 字段与数据所有权：[`PRODUCTION_FIELD_MAPPING.md`](./PRODUCTION_FIELD_MAPPING.md)
- OpenAPI 和脱敏样例验证：[`CONTRACT_VALIDATION.md`](./CONTRACT_VALIDATION.md)
- 微信小程序构建与接入：[`miniapp/README.md`](./miniapp/README.md)

## 完整本地应用运行

本地演示使用 MySQL 8.4 项目专属实例 `127.0.0.1:3307`，数据位于仓库内已忽略的 `backend/.local/mysql-data`。统一入口要求 PowerShell 7；首次初始化和启动：

```powershell
cd "<仓库克隆目录>"
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Init
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Start
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Check
```

居民端：`http://127.0.0.1:3000/`；非生产只读运行台：`http://127.0.0.1:3000/admin/`。实际数据库密码和 ShowAPI AppKey 只保存在已忽略的 `backend/.env`。停止使用 `phase1.ps1 -Action Stop`；总验收使用 `scripts/verify-phase1.ps1`，详见 [`RUNBOOK.md`](./RUNBOOK.md)。

## 页面开发模式

```powershell
cd "<仓库克隆目录>\prototype"
npm install
npm run dev
```

Vite 将 `/api` 代理到 `http://127.0.0.1:3000`，因此开发模式也需要先启动后端。结构化药品查询的 AppKey 已迁移到后端服务端环境；浏览器不接触密钥。页面顶部“验收场景”仍是本地原型控制面板。

生产构建检查：

```powershell
npm run build
```

验收结果见 [`PROTOTYPE_ACCEPTANCE.md`](./PROTOTYPE_ACCEPTANCE.md)。`prototype` 是唯一居民端页面实现；[`miniapp/`](./miniapp/) 只负责用微信 `web-view` 打开它，不复制业务页面。不得直接接入真实居民数据或把模拟身份、处方、消息和安全规则用于医疗判断。数据模型、API、状态机、测试和生产阻塞项见 [`BACKEND_HANDOFF.md`](./BACKEND_HANDOFF.md)。

## 结构化药品信息样本

当前导入合同、10 药候选清单、冻结响应、SHA-256 与校验脚本见 [`manual-library/`](./manual-library/)、[`manual-library/SHOWAPI_IMPORT_CONTRACT.md`](./manual-library/SHOWAPI_IMPORT_CONTRACT.md) 及 [`CDE_MANUAL_LIBRARY_HANDOFF.md`](./CDE_MANUAL_LIBRARY_HANDOFF.md)。

页面字段只来自用户明确选择的 ShowAPI 记录；不自动选择同名第一条、不跨记录拼接、不用 AI 补齐，也不从说明书生成提醒。只有批准文号、规格和厂家精确匹配时，页面才把记录关联到已有 CDE PDF。
