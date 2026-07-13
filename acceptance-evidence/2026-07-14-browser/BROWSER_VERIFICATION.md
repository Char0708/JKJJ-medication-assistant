# 浏览器验收证据（2026-07-14）

目标：`http://127.0.0.1:3000/` 和 `http://127.0.0.1:3000/admin/`。验证在最终确定性种子、完整停止并重启后的运行实例上复查。

| 页面/场景 | 视口 | DOM/布局结果 | 控制台 | 截图 |
|---|---:|---|---|---|
| 居民端首页 | 390×844 | `clientWidth=390`、`scrollWidth=390`、无 Vite error overlay、API 数据加载完成 | error/warn 为空 | `resident-home-390x844.png` |
| 居民端首页 | 360×800 | `clientWidth=360`、`scrollWidth=360`、API 数据加载完成 | error/warn 为空 | `resident-home-360x800.png` |
| 稍后提醒 | 390×844 | 实际点击“现在处理”→“稍后提醒”；DOM 恰有 10、20、30 分钟、1、2 小时五个按钮 | error/warn 为空 | `resident-snooze-options-390x844.png` |
| 已授权家属 | 390×844 | 实际从本人切换李秀兰；显示母亲、模拟认证通过和家属服务对象数据 | error/warn 为空 | `resident-authorized-family-390x844.png` |
| 本地演示运行台 | 1280×900 | 同步、提醒/异常、消息、审计均加载；`input/select/textarea=0`、`contenteditable=0`；无 Vite error overlay | error/warn 为空 | `admin-overview-1280x900.png` |

网络/上游失败不是通过关闭整站模拟；前端自动化测试以可控 fetch 覆盖请求超时、网络失败、403/授权失效和 ShowAPI 上游失败，证据见总验收目录的 `08-frontend-tests.txt`。页面在这些情况下显示独立安全状态，不使用伪造说明书或页面内存业务数据。

