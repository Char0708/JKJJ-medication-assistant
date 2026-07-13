# 用药助手居民端视觉重设计 Design QA

验收日期：2026-07-13

## Comparison target

- 最终首页视觉真值：用户提供的批注截图（原始临时文件未随仓库交付）。
- 辅助风格参考：用户提供的两张临时参考图（未随仓库交付）。
- 用户提供 LOGO：已转换为仓库内居民端素材；外部原始设计文件未随仓库交付。
- 最终实现：[`design-qa/implementation-home-annotations-final-390x844.png`](./design-qa/implementation-home-annotations-final-390x844.png)
- 窄屏实现：[`design-qa/implementation-home-hero-final-360x800.png`](./design-qa/implementation-home-hero-final-360x800.png)
- 同屏对照：[`design-qa/comparison-browser-annotations-before-after.png`](./design-qa/comparison-browser-annotations-before-after.png)
- 说明书批注对照：[`design-qa/comparison-manual-annotations-final.png`](./design-qa/comparison-manual-annotations-final.png)
- 其他页面证据：`implementation-medications-glass-390x844.png`、`implementation-detail-final-390x844.png`、`implementation-records-glass-390x844.png`、`implementation-manual-search-glass-390x844.png`、`implementation-time-picker-glass-390x844.png`、`implementation-family-care-glass-390x844.png`
- 状态：本人、正常场景、由本地 Node.js/MySQL API 返回今日计划。

## Final visual evidence

- 首页顶部已改成参考图对应的完整品牌 Hero：蓝天白云背景、健康九江横版 LOGO、加粗“用药助手”标题、说明文案和右上九小卫。
- 九小卫位于顶部背景层，服务对象毛玻璃卡从 Hero 底部上浮并遮住吉祥物下沿，形成与参考图一致的前后景关系；吉祥物不再放在蓝色用药任务卡中。
- 蓝天白云背景由 image-2 生成，仅包含无文字、无图标、无人物、无吉祥物的环境位图；位图覆盖整个首页，Hero 本身透明，上下过渡无横向切割。品牌吉祥物和 LOGO 均使用健康九江已有正式素材。
- “遇到问题”卡片高度为 56px，使用 image-2 生成的透明立体问号图标；卡片更扁但保留完整触控区。
- 服务对象卡、今日状态卡、列表、底部导航继续使用半透明白卡、内高光、柔和投影和 `backdrop-filter`，正文表面保持足够不透明度。
- 最终 390px 实测：Hero `390 × 185`，LOGO `112 × 34.9`，吉祥物宽 `176`，服务对象卡 `350 × 114` 且顶部位于 `y=201`；参考与实现同屏复核后比例接近。
- 390 × 844 与 360 × 800 的 `scrollWidth` 分别等于视口宽度，无横向溢出；主任务按钮和底部导航均可见。

## Required fidelity surfaces

- Fonts and typography：使用 `PingFang SC`、`Microsoft YaHei UI`、`Microsoft YaHei` 和系统回退；首页标题 36px/900，日期、时间和计数使用等宽数字特性，长药名不通过缩小正文换取单行。
- Spacing and layout rhythm：首页 Hero 为唯一必要的排版调整；今日概览以下保留既有字段顺序、分栏、列表和导航。页面主边距 20px，卡片圆角 20—24px。
- Colors and semantics：医院事实冷蓝、用户自述琥珀、用户操作青绿、模拟安全橙红；四类数据来源和操作含义没有因视觉刷新混用。
- Image quality：`medication-page-sky-v2.webp`、`feedback-help-icon-v2.webp`、`jiu-xiao-wei-hero.webp`、`health-jiujiang-logo-horizontal.webp` 均按槽位等比缩放，无拉伸、黑边或透明底光晕；其余界面图标继续使用 `@lucide/vue`。
- Copy and safety：医院事实、原始医嘱、用户自述、模拟安全提示和用户操作文案保留；未增加剂量、补服、停药或个体化医学建议。
- States and interactions：已服、稍后、跳过、暂停、个人提醒、家属代管、7/30 天记录和 ShowAPI 均继续调用本地 API；视觉改动没有改变请求合同或页面状态机。
- Accessibility：主要按钮和切换控件保留大触控区与 `:focus-visible`；LOGO、吉祥物有替代文本，语义按钮和对话框结构保留。

## Open-source component assessment

- 当前 Vue 3 原型继续使用 Vant 4.10.0 `TimePicker`；医院提醒和个人提醒共用同一成熟组件，分钟列只含 `00` 和 `30`。
- Button、Cell、Tag、Badge、Popup、ActionSheet、NavBar 和 Tabbar 可继续使用 Vant 组件或在正式小程序映射到 Vant Weapp / TDesign WeChat / uView。
- 本轮没有整体替换稳定 DOM、弹层状态机或 API 适配器；新增 Hero 和视觉规则集中在 `App.vue` 与最后加载的 `visual-refresh.css`。

## Comparison history

### Iteration 1

- `[P1]` 参考图要求的顶部蓝天白云品牌区和大吉祥物缺失，吉祥物被放在主任务卡内。
- Impact：品牌首屏结构与视觉真值明显不同。
- Fix：加入真实图片 Hero，使用项目官方九小卫透明素材，并让服务对象卡从 Hero 上浮；顶部“健康九江”替换为用户提供的透明 LOGO。

### Iteration 2

- `[P2]` 首次 Hero 实现高 220px、吉祥物宽 196px，服务对象卡位于 `y=231`，同屏对照显示首屏整体偏下且吉祥物略大。
- Evidence：`implementation-home-hero-pass1-390x844.png`。
- Fix：Hero 收至 185px，吉祥物收至 176px，LOGO/标题上移，服务对象卡调整到 `y=201`。

### Final iteration

- Post-fix evidence：`implementation-home-hero-final-390x844.png`、`implementation-home-hero-final-360x800.png`、`comparison-home-new-reference-final.png`。
- 结果：未发现剩余 P0、P1 或 P2 视觉问题；顶部品牌区、吉祥物层级、毛玻璃卡和字体层级达到当前参考图要求。

### Browser annotation iteration

- `[P1]` Hero 独立背景在服务对象卡附近形成明显横向分段；修复为整页背景 `medication-page-sky-v2.webp`，Hero 透明并由整页渐变承接内容区。
- `[P2]` “遇到问题”卡片过高且问号为普通线性图标；修复为 56px 扁卡和透明立体问号位图。
- `[P2]` 说明书详情暴露版本、第三方结构化徽标和供应商摘要提示；按批注删除，来源收敛为“第三方信息源”，指南边界只保留“请以包装内说明书为准。”。
- Post-fix evidence：`implementation-home-annotations-final-390x844.png`、`implementation-home-annotations-final-360x800.png`、`implementation-home-feedback-final-390x844.png`、`implementation-manual-detail-annotations-final-390x844.png`、`implementation-manual-guide-annotations-final-390x844.png`。
- Combined comparison：`comparison-browser-annotations-before-after.png`、`comparison-manual-annotations-final.png`。
- 结果：未发现剩余 P0、P1 或 P2 问题。

### Hero help-link removal

- 用户批注要求删除 Hero 右上问号及其链接；仅移除 `.home-hero-help` 按钮和对应样式，不改 Hero、吉祥物、服务对象卡或页面下方反馈入口。
- Post-fix evidence：`implementation-home-without-hero-help-final-390x844.png`。
- Combined comparison：`comparison-home-hero-help-removed-final.png`。
- 390 × 844 DOM 实测：Hero 问号节点 0、Hero “遇到问题”链接 0、页面下方反馈入口 1；无横向溢出，错误浮层 0、控制台错误/警告 0、网络失败 0。
- 结果：未发现剩余 P0、P1 或 P2 问题。

## Tests, API and console

- 前端 ShowAPI 合同测试：6/6；Vite 生产构建通过。
- 后端状态机单元测试：5/5；本地 API 集成测试：17/17。
- 集成测试覆盖已服、五档稍后与 30 分钟安全窗、跳过终态、医院/个人提醒暂停恢复、家属授权和代记、7/30 天统计、ShowAPI 只读边界、Outbox 和审计。
- 本地 API 实际查询“阿莫西林胶囊”成功：总计 158 条，第一页返回 10 条，首条名称匹配，浏览器不接触 AppKey。
- `GET /api/health` 返回 `status=ok`、`database=mysql`、`timezone=Asia/Shanghai`。
- 390 × 844：页面完整加载，品牌图片自然尺寸有效，Vite/框架错误浮层为 0，控制台错误为 0，网络失败为 0。
- 浏览器批注复验：整页背景已加载，Hero 背景为透明，反馈卡高度 56px；说明书详情 5 项文案/字段删改均通过 DOM 断言。
- 360 × 800：控制台错误为 0，错误浮层为 0，主任务按钮和底部导航可见。

## Findings

无剩余 P0、P1 或 P2 问题。

## Follow-up polish

- `[P3]` 当前顶部深蓝“验收场景”控制条是本地原型工具；真实小程序接入时应替换为系统导航/状态栏，并按真机安全区再校准 8—12px 顶部空间。

final result: passed
