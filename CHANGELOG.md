# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)，变更按 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 组织。

## [Unreleased]

### 计划中（P1）

- 逐次工具审批 / 权限分档，替换当前的自动批准模式
- 内核切换时的迁移摘要预览与编辑
- 附件与图片输入、Diff 查看器、文件树
- 深色模式

## [0.1.0] - 2026-12-28

首个 MVP 版本：本地优先的 Agent 工作台，执行内核可替换。

### 新增

- **主界面**：WorkBuddy 风格布局——左侧按项目分组的会话列表（项目右侧 `+` 进入新会话草稿，首次发送才落盘），右侧会话对话主面板。
- **可替换内核适配层**：OMP、Claude Code、opencode、Codex 四个真实 CLI 适配器 + 内置离线 Demo 内核；启动时并行真实探测（`--version` / `login status`），不可用内核在界面中禁用并展示原因。
- **会话中途切换内核**：保留完整转录，下轮自动注入此前对话的有界摘要（`buildReplayContext`），顶栏提示上下文待迁移。
- **流式对话体验**：思考过程自动折叠、工具调用卡片（参数 / 实时输出 / 展开详情）、Markdown + GFM 表格 + 代码高亮与复制、错误卡片、手动停止、tokens / 费用 / 耗时记录。
- **项目管理**：新建 / 重命名 / 移除项目（仅删记录，不删本地文件）、默认内核设置、模型覆盖、内核管理弹窗。
- **其余**：SSE 事件协议与幂等归约、并发保护（同一会话同时仅一个运行中回合）、移动端抽屉侧栏与单列卡片布局、内置字体离线可用。
- **文档**：`README.md`、`docs/DESIGN.md`（架构 / 适配器契约 / 事件归一化 / 数据模型 / API 与 SSE 协议 / 安全边界 / 路线图）、`CONTRIBUTING.md`、界面截图。

### 测试

- `npm test`：共 9 项全部通过（解析器与上下文迁移单测 + API / SSE 端到端测试）。
- 真实内核联调：OMP `19.8.14`、Claude Code `2.1.358` 均完成多轮续聊实测；opencode `2.5.1` 验证原生 JSON 事件；Codex 适配器与解析器单测完成，待本机登录后实测。

### 已知限制

- 内核以自动批准 / 跳过权限确认模式运行，尚无逐次工具审批 UI。
- 默认无鉴权、仅监听 `127.0.0.1`，请勿暴露到不可信网络。
- Codex 适配器尚未在已登录环境端到端实测（Beta）。

[Unreleased]: https://github.com/Jayvinz/openbuddy/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Jayvinz/openbuddy/releases/tag/v0.1.0
