# 健康九江“用药助手”微信小程序入口

本目录不是第二套居民端产品，而是微信小程序 `web-view` 薄壳。它直接打开已经完成联调和验收的 [`prototype/`](../prototype/) 生产构建，因此页面、交互、API、状态机、医疗安全边界和后续修复始终只有一份事实源。

## 运行结构

```text
微信小程序薄壳
  └─ web-view
      └─ 已验收居民端 Web 应用
          └─ 同源 /api
              └─ Node.js + MySQL + 提醒任务 + Outbox + 说明书
```

小程序本身不复制页面、不保存业务状态、不调用处方接口，也不持有 ShowAPI AppKey。开发工具默认打开 `http://127.0.0.1:3000/`；后端同时托管居民端静态文件和 `/api`，因此不存在跨域或双重事实源。

## 本地构建与打开

先启动完整系统：

```powershell
cd "<仓库克隆目录>"
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Start
pwsh -NoLogo -NoProfile -File .\scripts\phase1.ps1 -Action Check
```

再构建小程序入口：

```powershell
cd .\miniapp
npm ci
npm test
npm run build:mp-weixin
```

微信开发者工具导入：

```text
<仓库克隆目录>\miniapp\dist\build\mp-weixin
```

本地使用 `touristappid`，开发工具需要关闭合法域名和 web-view 业务域名校验。只允许本地预览，不得上传或发布。

## 环境地址

默认地址定义在 [`src/common/web-app.js`](./src/common/web-app.js)。本地无需设置变量。测试或真实环境构建时使用 HTTPS 地址：

```powershell
$env:VUE_APP_MEDICATION_WEB_URL = 'https://medication.example.invalid/'
npm run build:mp-weixin
```

地址校验只接受 HTTPS；`http://127.0.0.1` 和 `http://localhost` 仅为本地开发例外。变量不是密钥，不得在 URL 中携带 Token、用户标识、完整处方或其他敏感信息。

## 真实微信环境前置条件

外部团队必须提供：

1. 正式小程序 AppID、开发/测试/生产版本和发布权限；
2. 可由微信校验的 HTTPS 居民端域名，并配置为小程序业务域名；
3. 域名所有权校验文件、TLS 证书、HSTS/CSP 和容量方案；
4. 小程序登录态到 Web/后端可信身份上下文的交换方式；生产不得继续信任 `X-Demo-Actor-Id`；
5. web-view 内返回小程序、登录失效、订阅消息授权及隐私政策交互合同；
6. 真机弱网、超时、授权撤回、上游异常和不同微信版本的回归验收。

外部团队只替换 URL、正式 AppID 和身份/消息 Provider，不需要修改居民端页面、现有 `/api` 路径或提醒状态机。

## 自动化约束

- `npm test` 同时检查薄壳只有一个 `web-view` 页面，并复核被打开的居民端仍包含既有 API 与医疗安全标签。
- 构建前删除旧生成目录，避免已停用的原生页面残留在交付包。
- 构建后校验 `app.json` 只有 `pages/web/index`，且 WXML 确实包含 `web-view`。
- 薄壳使用微信原生 `App/Page/web-view` 文件，不引入 uni-app、Vue、webpack 或统计 SDK；产物检查也会拒绝统计上报运行时标记。

## 安全审计限制

薄壳没有 npm 运行或开发依赖，`npm run audit:runtime` 与 `npm run audit:toolchain` 都应报告 0 个漏洞。居民端、后端和说明书库仍按上级验收脚本分别审计。
