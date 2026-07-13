# 用药助手本地后端与提醒闭环交接

交接日期：2026-07-13  
后端目录：`<仓库克隆目录>\backend`  
前端目录：`<仓库克隆目录>\prototype`  
数据库：MySQL 8.4.9，项目专属实例 `127.0.0.1:3307`，数据位于 F 盘 `backend/.local/mysql-data`

## 1. 交付结论

本阶段已建立独立运行的 Node.js + MySQL 本地后端，将现有 Vue 页面中的服务对象、医院用药、个人提醒、今日提醒实例、用户操作和 7/30 天记录切换到本地 API。提醒计划、实例、操作、模拟消息 Outbox 和脱敏审计均可持久化，服务及数据库重启后不丢失。

全部身份、亲情关系、处方、人脸结果、消息和管理身份仍是虚构演示数据。ShowAPI 说明书是独立只读接口，不会创建或修改个体剂量、疗程、提醒计划或操作记录。

## 2. 技术方案与边界

| 层 | 实现 | 责任 |
| --- | --- | --- |
| 移动端页面 | Vue 3 + Vite + Vant | 展示和采集用户输入，不判断服务端权限或医疗状态 |
| 页面适配器 | `medicationApiAdapter.js` | 统一调用本地 `/api`，后续可替换生产地址和鉴权 |
| HTTP 服务 | Express 5 + Helmet + Zod | 路由、输入校验、错误码、限流和响应 |
| 领域服务 | 原生 JavaScript + Luxon | 权限、计划、实例、状态机、统计、Outbox、审计 |
| 数据访问 | `mysql2/promise` | MySQL 事务、行锁、唯一约束和 UTC 时间 |
| 数据库 | MySQL 8.4 LTS | 持久化业务状态、操作和可追溯事件 |
| 消息 | MySQL Outbox + 本地 worker | 模拟发送、有限重试、幂等和失败状态 |
| 药品参考 | 既有 ShowAPI 适配器 | 服务端 AppKey、10 分钟缓存、限流和字段映射，只读 |

没有引入微服务、消息中间件、Redis、云数据库或真实微信 SDK。架构决定见 [`decisions/2026-07-13-medication-assistant-local-backend-state-machine.md`](./decisions/2026-07-13-medication-assistant-local-backend-state-machine.md)。

## 3. 数据模型

### 3.1 身份、服务对象和授权

| 表 | 用途 | 关键约束 |
| --- | --- | --- |
| `users` | 实际操作者/演示管理员 | 状态必须为 active 才能建立请求身份 |
| `service_subjects` | 当前被服务居民 | 归属 owner；本人权限由归属关系确定 |
| `family_authorizations` | 家属与服务对象授权 | caregiver + subject 唯一；scope 为 view、manage-reminders、record、receive-messages |

演示请求使用 `X-Demo-Actor-Id` 标识操作者。服务端先读取用户，再根据资源路径中的 subject 校验本人归属或有效亲情授权；路径参数不能授予权限。

### 3.2 医院事实和用户自述

| 表 | 用途 | 关键字段 |
| --- | --- | --- |
| `hospital_prescriptions` | 医院处方头和同步状态 | upstream_ref、医院、处方/业务/更新时间、发药状态、source_version、version |
| `prescription_items` | 处方药品及结构化医嘱 | 剂量、频次、途径、起止日期、完整性、按需、高风险、可否固定排程 |
| `personal_reminders` | 独立用户自述 | 药名、计划级单位、相同/不同剂量、来源确认、创建人、授权来源、version |

个人提醒永远不写入医院表，不进入医院当前用药统计。说明书查询也不写入以上表。

### 3.3 提醒、操作和消息

| 表 | 用途 | 关键约束 |
| --- | --- | --- |
| `reminder_plans` | 医院或个人提醒计划 | source_kind 决定且只允许一个来源 FK；状态和 version |
| `reminder_plan_schedules` | 每日 1～4 个本地时间 | revision + sequence/time 唯一；旧排程保留、active 指向当前修订 |
| `reminder_instances` | 某日某次实际提醒 | generation_key 唯一；UTC due_at；状态和 version |
| `reminder_actions` | 已服/稍后/跳过/暂停 | actor + idempotency_key 唯一；实际操作者和用户事实声明 |
| `message_outbox` | 模拟消息发件箱 | idempotency_key 唯一；pending/retry/sent/failed/cancelled |
| `message_attempts` | 每次模拟发送 | outbox + attempt_no 唯一；供应商结果或失败码 |
| `audit_logs` | 最少化审计 | 资源 ID 只保存 SHA-256，不保存完整药名、剂量和处方 |
| `api_idempotency` | 通用写接口幂等缓存 | actor + key 唯一；同键不同请求返回 409 |

## 4. 状态机

### 4.1 计划状态

`draft → pending-confirmation → active ↔ paused → stopped/archived`

- 医院计划确认或调整后为 `active`。
- 个人提醒来源确认后直接建立 `active` 计划。
- 用户暂停为 `paused`，页面必须继续显示“暂停提醒不等同于医生停药”。
- 用户停止医院提醒为 `stopped`，医院处方仍保持医疗事实，不被修改。
- 撤方和停药将计划置为 `stopped`。
- 处方关键变化将计划置为 `reconfirmation-required`，旧实例取消，必须按新医嘱重新确认。
- 授权撤回时，由该授权创建的个人计划归档；发给该家属的未发送消息取消。

### 4.2 实例状态

`scheduled → due → taken / skipped / snoozed / paused / unrecorded / cancelled`

- `taken` 和 `skipped` 是用户操作终态，不能重复操作。
- `snoozed` 只接受 10、20、30、60、120 分钟。
- 延后目标进入下一次计划前 30 分钟安全窗时返回 `snooze-conflicts-next-dose`。
- 到时 24 小时仍无最终处理时转为 `unrecorded`，不得称为漏服。
- 撤方、停药、变更、删除和停止计划取消未来活动实例。

### 4.3 Outbox 状态

`pending → processing → sent`，或 `processing → retry-scheduled → processing → failed`。

默认最多 3 次，退避基数 2 秒，本地演示使用指数退避。`sent` 和最终 `failed` 不会再次被 worker 领取；每个实例、收件人和触发时间只有一个消息幂等键。授权撤回、计划停止和实例处理会取消尚未发送的相关消息。

## 5. API 合同

所有业务接口前缀为 `/api`。除健康检查外，演示接口要求：

```http
X-Demo-Actor-Id: user-self
```

所有创建、修改、状态变化和删除接口还要求：

```http
Idempotency-Key: client-generated-unique-key
```

### 5.1 查询

| 方法与路径 | 用途 | 权限 |
| --- | --- | --- |
| `GET /health` | 服务、MySQL 和时区健康检查 | 无 |
| `GET /service-people` | 本人和亲情服务对象 | 登录身份 |
| `POST /service-people/:subjectId/verify-access` | 模拟再次认证及授权范围 | view |
| `GET /subjects/:subjectId/medications` | 当前、缺失、按需、变化和已结束医院用药 | view |
| `GET /subjects/:subjectId/medications/:itemId` | 医院药品详情 | view |
| `GET /subjects/:subjectId/personal-reminders` | 用户自述提醒 | view |
| `GET /subjects/:subjectId/today` | 当日按 due_at 排序的提醒实例 | view |
| `GET /subjects/:subjectId/records?days=7|30` | 7/30 天按计划记录统计 | view |
| `GET /subjects/:subjectId/messages` | 当前操作者接收的模拟消息 | view |

### 5.2 医院提醒

| 方法与路径 | 用途 |
| --- | --- |
| `PUT /subjects/:subjectId/hospital-medications/:itemId/reminder-plan` | 确认、启用或调整医院提醒 |
| `PATCH /subjects/:subjectId/hospital-medications/:itemId/reminder-plan/status` | active、paused、stopped |

计划请求示例：

```json
{
  "start": "2026-07-13",
  "end": "2026-07-20",
  "schedules": [{ "time": "09:30" }, { "time": "14:00" }],
  "highRiskConfirmed": false,
  "version": 1
}
```

医院计划时间只接受 `:00` 或 `:30`。医嘱缺失、按需、未确认取药、撤方、停药、处方变化和未确认高风险剂量分别返回明确 409 错误码。

### 5.3 个人提醒

| 方法与路径 | 用途 |
| --- | --- |
| `POST /subjects/:subjectId/personal-reminders` | 创建用户自述提醒 |
| `PUT /subjects/:subjectId/personal-reminders/:id` | 按 version 修改 |
| `PATCH /subjects/:subjectId/personal-reminders/:id/status` | 暂停或恢复 |
| `DELETE /subjects/:subjectId/personal-reminders/:id` | 软删除并归档计划 |

个人提醒单位白名单为片、粒、毫克（mg）、毫升（ml）、滴、包、单位（U）、克（g）。不同剂量模式只允许每个 schedule 提交数值，单位始终来自计划级 `doseUnit`。

### 5.4 实例操作

```http
POST /subjects/:subjectId/reminder-instances/:instanceId/actions
```

```json
{ "action": "taken" }
```

```json
{ "action": "snoozed", "delayMinutes": 20 }
```

```json
{ "action": "skipped", "reason": "用户自填原因" }
```

```json
{ "action": "paused", "pauseUntil": "2026-07-14T08:00:00+08:00" }
```

已服、稍后和跳过要求 record；暂停要求 manage-reminders。返回始终包含“仅记录用户操作，不能证明药物实际服下”的事实边界。

### 5.5 消息、审计和演示管理

| 方法与路径 | 用途 |
| --- | --- |
| `POST /subjects/:subjectId/messages/:outboxId/retry` | 剩余次数内加速重试；达到上限拒绝 |
| `GET /admin/outbox` | 演示管理员查看 Outbox |
| `GET /admin/overview` | 只读查看模拟同步、提醒任务、消息、异常和迁移汇总 |
| `POST /admin/outbox/process` | 手动执行一批模拟消息 |
| `POST /admin/outbox/:id/retry` | 管理员请求有限重试 |
| `GET /admin/audit` | 查看脱敏审计 |
| `POST /admin/prescriptions/:id/state` | 本地模拟撤方、停药、处方变化 |
| `POST /admin/authorizations/:id/revoke` | 本地模拟授权撤回 |

演示管理 API 只在非生产配置下允许 `user-admin`；只读运行页面为 `http://127.0.0.1:3000/admin/`。overview 只输出聚合和哈希/脱敏引用，不输出完整原始医嘱。

### 5.6 ShowAPI 只读接口

| 方法与路径 | 用途 |
| --- | --- |
| `GET /drug-manuals/search?q=药名&page=1&maxResult=10` | 名称分页查询 |
| `GET /drug-manuals/detail/:drugId` | 指定上游记录详情 |

后端使用服务端 AppKey、HTTPS、10 分钟缓存和每分钟 30 次本地限流。接口没有任何写提醒的路径。

### 5.7 错误格式

```json
{
  "error": {
    "code": "version-conflict",
    "message": "提醒计划已被其他操作更新，请刷新后重试。",
    "requestId": "..."
  }
}
```

主要 HTTP 语义：400 输入错误，401 演示身份无效，403 授权或 scope 不足，404 资源不存在，409 状态/并发/医疗安全冲突，502 上游错误，503 缺少服务端配置。

## 6. 本地运行

要求：Node.js 20+，已安装 MySQL 8.4 二进制。本机当前程序路径为 `F:\Program Files\MySQL\MySQL Server 8.4`。

推荐统一入口（要求 PowerShell 7）：

```powershell
cd "<仓库克隆目录>"
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Init
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Start
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Check
```

日常状态、Worker 和停止：

```powershell
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Status
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Worker
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Stop
```

浏览器：`http://127.0.0.1:3000/`。后端直接托管 `prototype/dist`，开发时也可在 `prototype` 执行 `npm run dev`，Vite 会把 `/api` 代理到 3000。

完整复现和验收：

```powershell
pwsh -NoLogo -NoProfile -File .\scripts\verify-phase1.ps1 `
  -EvidenceDirectory ".\acceptance-evidence\phase1-final-2026-07-14"
```

`.env.integration.example` 和 `backend/.env.example` 是可提交无密钥模板。实际 `.env`、数据库、日志和 PID 均在忽略范围。不要把 `.env` 内容复制到工单、日志或文档。完整说明见 [`RUNBOOK.md`](./RUNBOOK.md)。

## 7. 可重复初始化与测试

`npm run seed` 只允许非 production 且库名包含 `medication_assistant`，会按外键顺序清空演示业务表并写入确定的虚构病例；迁移文件只执行一次并记录 SHA-256。

```powershell
cd backend
npm test
npm audit --audit-level=high
pwsh -NoLogo -NoProfile -File .\scripts\credential-scan.ps1

cd ..\prototype
npm test
npm run build
npm audit --audit-level=high

cd ..\manual-library
npm test
npm run validate
npm audit --audit-level=high
```

自动化覆盖：权限拒绝、医嘱缺失、按需、高风险确认、医院计划幂等和并发版本、个人提醒 CRUD、家属管理、同日顺序、操作幂等、稍后冲突、7/30 天统计、说明书隔离、Outbox 三次封顶、处方变化、授权撤回、请求/错误日志脱敏、OpenAPI 26 路由合同、15 项核心与 2 项补充验收。

2026-07-13 居民端回归补充：个人提醒创建人和记录操作者现通过 `service_subjects.owner_user_id` 与实际用户比较，不能再用固定演示用户 ID 判断本人/家属；集成测试已覆盖“由家属陈安宁创建”和“由家属陈安宁代记”。该修复不改变数据库模型或 HTTP 合同。

已执行 MySQL 与后端完整重启验证：重启前创建的虚构个人提醒在重启后以相同 ID、状态和排程从 API 返回。

## 8. 仍为模拟的能力

- `X-Demo-Actor-Id` 身份、用户注册和登录。
- 亲情关系、权限 scope 和人脸认证结果。
- 医院处方、发药、撤方、停药、变化和同步时间。
- 微信消息渠道、发送回执和失败原因；当前 provider 为 `mock-wechat`。
- 安全提示规则、管理员身份和管理页。
- 意见反馈跳转目标和终端缓存清理指令。
- 所有居民、药品计划和操作数据均为虚构。

## 9. 生产接入前阻塞项

1. 真实小程序仓库、统一身份 token、鉴权失败语义和服务端主体解析。
2. 亲情授权 scope、再次认证、授权变更通知和终端缓存清理合同。
3. 医院处方字段、状态字典、版本/变更标识、发药状态、T+1 口径和同步幂等键。
4. 微信模板、订阅授权、收件人规则、真实回执、限频、重试和投诉处理。
5. 审计/业务数据保存年限、备份恢复、加密、密钥托管、监控告警和隐私影响评估。
6. ShowAPI 居民端展示/缓存许可、数据来源、版本更新时间、纠错和停服机制。
7. 药师抽样核对、医疗内容审核责任人、上线审批和应急处置流程。
8. 生产 MySQL 高可用、迁移审批、最小权限、TLS、备份和灾难恢复。

## 10. 下一阶段建议

下一阶段应单独建立“用药助手—生产适配合同与真实环境联调”任务：先冻结统一身份、亲情授权、医院处方和微信消息四份正式合同，再用合同测试替换演示适配器；不要在合同未确认时把演示字段直接映射为生产字段。随后补设备端弱网、订阅授权、跨时区/时钟偏差、备份恢复、监控告警和隐私安全验收。
