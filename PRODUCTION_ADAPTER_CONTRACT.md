# 生产 Provider / Adapter 合同基线

## 定位

本文定义“内部稳定行为”，不定义任何尚未确认的真实外部接口格式。生产团队应在边界 Adapter 内把正式外部合同转换成这里的规范对象；居民端 API 和状态机不感知外部协议细节。

## 通用要求

所有 Provider 调用均应接收服务端 request/trace 上下文，设置明确超时，返回可分类错误，支持幂等或可安全重放，不在日志中记录凭据和完整医疗载荷。未知状态、缺字段和解析失败默认进入安全失败，不默认成功。

| Provider | 规范输入 | 规范输出 | 必须保持的失败行为 |
|---|---|---|---|
| IdentityProvider | 服务端已验证会话/Token | `actorUserId`、角色、会话状态、可信上下文引用 | 未认证 401；不允许客户端自行声明 actor |
| FamilyAuthorizationProvider | actor、subject、所需 scope、当前时间 | authorizationId、scopes、status、expiresAt、verification context | 无权/过期/撤权 403；撤权事件触发即时本地失效 |
| HospitalPrescriptionProvider | subject 外部映射、游标/版本 | 处方及明细、原始医嘱、状态、发药状态、时间、sourceVersion | 超时保留带时间戳旧数据；缺医嘱不生成计划；未知状态隔离 |
| MessageProvider | outboxId/幂等键、收件人映射、模板、最小参数 | accepted/state、providerRef、errorCode、retryable | 不把 accepted 当 delivered；失败持久化并遵守上限/退订 |
| DrugInformationProvider | 明确查询词或选中 upstreamId | 单一供应商记录、来源、版本/更新时间、三项摘要、许可元数据 | 超时/无结果明确返回；不跨记录补齐，不生成提醒 |
| FaceVerificationProvider | actor、subject、业务用途、一次性挑战 | verified、verifiedAt、expiresAt、verificationRef | 失败不得提升授权；不保存人脸原始数据到本模块 |

## 医院规范状态

Adapter 只能输出已确认映射：处方状态 `active | record-only | withdrawn | stopped | changed | historical`，发药状态 `dispensed | not-dispensed | unknown | returned`，医嘱完整性 `complete | complete-high-risk | missing-dose | missing-end | missing-dose-and-end | as-needed | dynamic-dose | hospital-only`。无法映射时不得输出 `active/complete`。

状态机固定行为：

- withdrawn → 计划 stopped、未来实例 cancelled、原因 `prescription-withdrawn`。
- stopped → 计划 stopped、未来实例 cancelled、原因 `medication-stopped`。
- changed → 计划 reconfirmation-required、未来实例 cancelled、等待用户重新确认。
- not-dispensed/unknown/returned 或不完整医嘱 → 不启用固定计划。

## 授权撤回事件

生产适配必须把撤权转换为本地原子操作：授权状态更新为 revoked；归档该授权下家属创建的个人提醒及计划；取消未送达家属消息；后续所有授权解析立即失败；记录 actor/subject/result/authorization hash 审计。不得仅隐藏页面而继续允许 API。

## 消息幂等与回执

- 本地 `message_outbox.idempotency_key` 是业务去重键，Provider 必须可接收或映射成平台幂等键。
- 每次尝试写 `message_attempts`；同一尝试不得覆盖历史尝试。
- 平台错误必须映射 retryable / terminal，不能仅靠文本判断。
- 达到配置上限后状态为 failed；人工重试也必须重新检查授权、退订和当前计划状态。
- 收到晚到回执时按 providerRef/outboxId 去重，不允许把 cancelled 改回 sent。

## 超时、缓存和降级

- Identity/Authorization：默认失败关闭，不使用过期授权继续读写。
- Hospital：可显示最后成功同步的只读事实和更新时间，但禁止基于缺失/过期新数据创建计划。
- Drug information：失败时不生成替代内容，保留处方详情与包装说明书核对提示。
- Message：超时视为未知/可对账状态，不直接判定送达；先查回执再重试，避免重复触达。

## 合同验证门槛

生产 Adapter 合入前必须以正式外部样例覆盖成功、空数据、缺字段、超时、401/403、限流、重复、乱序版本、撤权、晚到回执和上游未知状态；同时运行本仓库状态机、API、15 项核心验收与 OpenAPI 消费者合同，不得修改其语义来迁就外部不一致。

