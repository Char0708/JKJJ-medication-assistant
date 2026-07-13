# 一期本地运行与故障排查手册

## 安全边界

本运行手册只用于本地演示与合同验证。系统内全部身份、医院、处方、授权、人脸认证、消息和安全场景均为虚构或模拟；不得导入真实患者数据、生产 Token、生产证书或真实微信模板密钥。

## 前置条件

- Windows + PowerShell 7（`pwsh`）。
- Node.js 20 或更高，npm。
- MySQL Server 8.4；默认安装目录为 `F:\Program Files\MySQL\MySQL Server 8.4`，不同目录可通过 `-MySqlBase` 传入。
- 端口 `3000` 和 `3307` 可用。
- 微信开发者工具（仅在需要验证小程序 `web-view` 入口时）；本地编译不要求登录微信账号。

不需要手工创建数据库密码。初始化脚本生成本地随机密码并只写入被忽略的 `backend/.env`。可公开复制的变量说明见 [`.env.integration.example`](./.env.integration.example)。

## 完整命令

```powershell
cd "<仓库克隆目录>"

# 首次运行或需要恢复确定性虚构数据时
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Init

# 启动、检查、单次消息 Worker、查看状态
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Start
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Check
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Worker
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Status

# 安全停止；脚本会等待 Node 和 MySQL 完全退出
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Stop
```

访问地址：

- 居民端：`http://127.0.0.1:3000/`
- 本地只读演示运行台：`http://127.0.0.1:3000/admin/`
- 健康检查：`http://127.0.0.1:3000/api/health`

## 一键总验收

以下命令会锁定安装依赖、重建虚构数据、执行全部测试/构建/审计/扫描、启动检查、停止后重启并再次检查。它会重置本地演示数据库，不能对承载其他数据的实例执行。

```powershell
cd "<仓库克隆目录>"
pwsh -NoLogo -NoProfile -File .\scripts\verify-phase1.ps1 `
  -EvidenceDirectory ".\acceptance-evidence\phase1-final-2026-07-14"
```

依赖已安装、只需快速重验时可加 `-SkipInstall`。脚本成功结束输出 `PHASE1 VERIFY PASS`，并生成 `manifest.json`。最终状态为系统运行中。

## 分项验证命令

```powershell
cd "<仓库克隆目录>\prototype"
npm test
npm run build

cd ..\miniapp
npm ci
npm test
npm run build:mp-weixin
npm run audit:runtime

cd ..\backend
npm run test:unit
npm run test:safety
npm run test:integration
npm run test:acceptance
npm run test:requirements
npm run test:supplemental
npm run test:openapi
npm run worker:once
npm run scan:sensitive-logs
npm audit --audit-level=high
pwsh -NoLogo -NoProfile -File .\scripts\credential-scan.ps1

cd ..\manual-library
npm test
npm run validate
npm run validate:legacy-pdf
npm audit --audit-level=high
```

`validate:legacy-pdf` 在独立仓库中只验证历史结构化清单；原 PDF 因展示/分发许可待确认而不入库。获得允许分发的对应原文件并放入 `manual-library/samples/original/` 后，可运行 `npm run validate:legacy-pdf:source` 追加文件大小与 SHA-256 校验。

`test:integration` 继续保留既有 17/17 API 集成测试；`test:unit` 继续保留 5/5 状态机测试；`prototype test:showapi` 继续保留 6/6 合同测试。

## 微信小程序运行

先按“完整命令”启动 MySQL 与后端，再构建小程序：

```powershell
cd "<仓库克隆目录>\miniapp"
npm ci
npm test
npm run build:mp-weixin
```

在微信开发者工具选择“导入项目”，项目目录填写：

```text
<仓库克隆目录>\miniapp\dist\build\mp-weixin
```

本地合同基线使用 `touristappid`，小程序只有一个 `web-view` 页面，直接打开已验收居民端 `http://127.0.0.1:3000/`；页面继续通过同源 `/api` 访问后端。开发工具需关闭合法域名和 web-view 业务域名校验。真机中的 `127.0.0.1` 指手机自身，不能用于联调；真机/体验版必须由外部团队提供 HTTPS 业务域名、正式 AppID 和可信身份 Provider，然后只替换 Web 地址/适配层，不能改变居民端页面、既有 API 路径、字段或状态语义。

生成目录由脚本校验 `app.js`、`app.json`、`project.config.json`，并确认唯一页面 `pages/web/index` 包含 `web-view`；如果看到 `[verify-mp-output] verified ...`，表示微信薄壳产物和已知编译错误扫描通过。IDE 内只做本地预览；不得上传或发布 `touristappid` 演示包。

## 数据初始化与事实源检查

`phase1 Init` 依次执行三目录 `npm ci`、本地 MySQL 初始化、`migrate + seed` 和前端生产构建。迁移记录写入 `schema_migrations`，种子脚本只创建确定性虚构记录。运行时页面只调用 `/api`；浏览器中没有数据库密码或 ShowAPI AppKey，提醒状态不在页面内存中持久化。

可用以下检查确认当前闭环：

```powershell
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Check
```

预期输出包含 `health=mysql`、服务对象数量、今日实例数量、`simulatedAdmin=true` 和居民端/管理台 HTTP 200。

## 常见故障

### PowerShell 版本错误

必须从 `pwsh` 运行，不使用 Windows PowerShell 5.1。执行 `$PSVersionTable.PSVersion` 确认主版本至少为 7。

### MySQL 路径不同

```powershell
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Init `
  -MySqlBase "D:\Apps\MySQL\MySQL Server 8.4"
```

后续 Start/Stop 也传同一参数。

### 端口 3000 被占用

启动脚本会拒绝复用未登记进程，避免旧服务伪装成新版本。只读检查：

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000
Get-CimInstance Win32_Process -Filter "ProcessId = <OwningProcess>" |
  Select-Object ProcessId, Name, CommandLine
```

确认进程归属后由其原启动方停止；不要盲目结束未知进程。

### MySQL 无法立即重启或 `ibdata1 must be writable`

使用 `phase1 Stop`，不要直接连续启动多个 `mysqld`。当前脚本会等待 PID 和端口完全退出。若上一次异常中断，先确认 3307 没有监听进程，再执行 Start。

### 页面返回旧内容或管理台 API 返回 HTML

先执行 `phase1 Status`，确认记录的 backend PID 与 3000 端口一致；再执行 Stop/Start。启动脚本现在会拒绝未登记的端口占用。

### ShowAPI 上游失败

医院用药详情仍应可查看；第三方说明书区域显示超时/上游不可用，不生成替代内容。检查 `backend/.env` 中服务端 AppKey 是否配置；不要把 AppKey 写入前端变量、日志或截图。无 AppKey 时合同和冻结样本验证仍可运行。

### 消息没有发送

消息 Provider 是 `mock-wechat`。执行 `phase1 Worker` 后到 `/admin/` 查看状态和尝试次数。`sent` 仅代表模拟 Provider 成功，不代表真实微信送达。

### 需要彻底重建本地演示库

先执行 Stop，再备份或删除仅属于本模块的 `backend/.local/mysql-data`，然后执行 Init。删除动作必须由操作者确认路径确实位于本模块；脚本本身不会递归删除数据目录。

## 证据与日志

- 后端标准输出/错误：`backend/.local/backend.stdout.log`、`backend/.local/backend.stderr.log`。
- MySQL 错误日志：`backend/.local/mysql-error.log`。
- 总验收证据：`acceptance-evidence/<run>/`。
- 日志只允许脱敏标识；发现 Token、证件号、完整手机号、完整处方或非必要药品隐私时必须停止交付并修复。
