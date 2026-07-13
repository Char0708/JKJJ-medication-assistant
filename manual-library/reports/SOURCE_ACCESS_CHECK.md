# CDE 来源可访问性检查

检查日期：2026-07-12

## 官方入口

- 化学药品目录集：`https://www.cde.org.cn/hymlj/listpage/9cd8db3b7530c6fa0c86485e563f93c7`
- 上市药品信息：`https://www.cde.org.cn/main/xxgk/listpage/b40868b5e21c038a6aa8b4319d21b07d`
- 化学药品目录集使用指南：`https://www.cde.org.cn/hymlj/listpage/3c49fad55caad7a034c263cfc2b6eb9c`

## 结果

- 搜索索引可定位官方页面，说明公开查询入口存在。
- PowerShell 直接请求三个列表页均返回 HTTP `202` 和脚本挑战页，不能获得稳定列表或 PDF 地址。
- Codex 内置浏览器连接在本机初始化失败，未能完成正常浏览器人工下载。
- 未尝试分析挑战脚本、复用隐藏接口、伪造会话、增强代理或绕过验证码。

## Firecrawl 评估

Firecrawl 支持 JS 页面、浏览器交互和 PDF 转换，但其托管能力包含旋转/增强代理，转换输出也不能替代原 PDF 字节。为遵守“不绕过网站访问保护”和本地 SHA-256 追溯要求，本任务不采用 Firecrawl 下载 CDE PDF。

## 当前安全路径

1. 在正常浏览器中逐条查询并人工下载 10 份 PDF；或由用户提供从 CDE 正常下载的 PDF 和页面 URL。
2. 每次只处理一个明确候选，不使用 Crawl、Map 或 Batch。
3. 保存获取时间、来源页面、PDF URL 和原文件后立即计算 SHA-256。
4. 未取得批量使用许可前不扩展到 30～50 份。

## 首份人工提供记录

- 详情页：`https://www.cde.org.cn/hymlj/detailPage/5c6cc57c06517162803a6f67ddcb956c`
- CDE 下载文件名：`国药准字H13020726_阿莫西林胶囊.pdf`
- 接收时间：2026-07-12 18:35:37 +08:00
- 结果：PDF 来源链、文件名和详情页记录已保存；当前自动化浏览器无法独立读取详情页可见字段，因此保留复验事项。
