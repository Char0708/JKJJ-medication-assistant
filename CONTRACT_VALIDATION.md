# API 合同与脱敏样例验证

## 文件

- OpenAPI 3.1：[`openapi/medication-assistant.openapi.yaml`](./openapi/medication-assistant.openapi.yaml)
- 脱敏请求/响应：[`examples/sanitized-api-examples.json`](./examples/sanitized-api-examples.json)
- 生产字段和所有权：[`PRODUCTION_FIELD_MAPPING.md`](./PRODUCTION_FIELD_MAPPING.md)

OpenAPI 文件采用 JSON 语法保存；JSON 是 YAML 1.2 的合法子集，因此该文件既可由 YAML 工具读取，也可由仓库验证器直接解析。合同覆盖当前 26 个 API 路由/操作，不声明任何尚未确认的真实生产接口。

## 验证命令

```powershell
cd "<仓库克隆目录>\backend"
npm run validate:openapi
npm run test:openapi
```

第一条检查 OpenAPI 3.1 版本、路径/方法、唯一 operationId、响应和脱敏样例引用；第二条重建虚构数据库后逐一将 26 个已实现路由与机器合同对照，并验证典型成功/失败响应。

## 消费者约束

- 写操作传 `Idempotency-Key`；计划和个人提醒更新继续传版本号。
- 生产不得发送 `X-Demo-Actor-Id`；它只用于本地演示，必须由服务端身份 Adapter 替换。
- 401 表示未认证；403 表示已认证但授权无效；409 表示状态/版本/安全规则冲突。
- 操作结果是用户操作记录，不证明药物实际服下。
- 第三方药品信息必须保留来源/版本缺失；查询结果不得直接创建提醒。

新增或修改 API 时先更新实现与 OpenAPI，再增加合同回归；任何路径、字段或状态语义变化都需要正式决策，不能在生产 Adapter 内静默兼容。
