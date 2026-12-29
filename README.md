# OpenBuddy

**参考 WorkBuddy 的项目 / 会话工作台体验，但把「执行内核」做成可替换适配器的本地 Agent 工作台。**

同一套左侧项目/会话列表、中间对话主面板与可收起的右侧工作台，可以驱动 **OMP**、**Claude Code**、**opencode**、**Codex**，以及内置的离线 **Demo 内核**；新建会话时自由挑选内核，选定后该会话的内核固定不变。

> 当前版本：`v0.1.0`（MVP）· 完整设计方案见 [`docs/DESIGN.md`](docs/DESIGN.md)

![OpenBuddy 主界面](docs/screenshots/main-session.png)

## 功能

- **WorkBuddy 风格主界面**：左侧按项目分组的会话列表、右侧对话主面板；每个项目右侧的 **`+`** 一步开始新会话（先进入草稿，首次发送才落盘，不产生空会话）。
- **分组 / 任务管理（对齐 WorkBuddy）**：置顶 / 最近 / 分组三分区、分组编辑器（1~16 个关联文件夹 + 主要文件夹 + 失效徽标）、移除分组默认保留任务、移动到分组、拖拽（任务 ↔ 分组 / 最近 / 置顶，分组手动排序）、`Ctrl+K` 搜索、状态 / 时间筛选、批量归档 / 删除与「已归档的任务」、折叠分组头的状态小旗标、任务悬停卡、分区顺序拖拽、会话数量上限提示。规格、验收记录与有意偏离见 [`docs/PROJECT_GROUP_ALIGNMENT.md`](docs/PROJECT_GROUP_ALIGNMENT.md)。
- **Worktree 独立工作区**：分组内 `+` 新建任务时可开启「使用 Worktree」并选择基线分支，发送时创建 `workbuddy/<slug>-<8位hex>` 分支与独立目录；失败自动回退为普通任务，任务仍归属原分组；删除时可选择同时清理分支与文件（默认不清理），有未提交改动会红字警告；仓库已注册 worktree 达到 25 个时会弹出一次数量软提醒（6 秒消失，硬上限 50）。
- **可替换执行内核**：统一的 Harness Adapter 接口屏蔽各 CLI 在命令参数、事件格式、会话续聊上的差异。新增内核只需在 `server/harnesses/` 加一个适配器文件。
- **内核实时探测**：真实执行 `--version` / `login status`，区分「未安装 / 未登录 / 拒绝访问 / 就绪」；不可用内核在界面中禁用并展示原因。
- **内核在建立会话时选定**：草稿态可自由选择内核（首屏卡片或顶栏均可）；发出第一条消息后内核即绑定，顶栏胶囊变为带锁的只读展示，服务端对任何更换尝试返回 `409`。想换内核就新建会话。模型不受此限制，会话内可随时切换。
- **完整的流式体验**：思考过程（自动折叠）、工具调用卡片（参数 + 实时输出 + 展开详情）、Markdown/GFM 代码高亮与复制、错误卡片、手动停止、tokens / 费用 / 耗时。
- **WorkBuddy 风格输入面板**：圆角输入卡片内置工具栏——`+` 插入 `@项目路径`、`允许完全访问` 权限说明、状态环、当前模型选择 / 覆盖、语音输入（浏览器支持时），以及空输入浅绿禁用、可取发高亮的圆形发送按钮。
- **WorkBuddy 风格右侧工作台**：复刻会话页右侧标签页面板——新标签页（打开浏览器 / 查看文件夹 / 查看变更 / 新建临时对话 + **产物**列表）、文件夹浏览与只读预览（Markdown、代码、图片）、Git 变更列表、内置浏览器、临时对话；支持标签页新建 / 关闭 / 切换、拖动调宽、最大化分栏，顶栏按钮与 `Ctrl+Shift+B` 可随时打开或收起，移动端以全屏面板呈现。
- **本地优先**：默认只监听 `127.0.0.1`，数据保存为 `data/openbuddy.json`；前端构建产物内置字体，不依赖外部 CDN。
- **桌面 + 移动端响应式**：窄屏自动切换为抽屉式侧栏与单列内核卡片。

| 新会话：选内核 | 草稿态内核选择浮层 | 内核管理 |
| --- | --- | --- |
| ![新会话](docs/screenshots/new-session.png) | ![内核切换](docs/screenshots/kernel-popover.png) | ![内核管理](docs/screenshots/kernel-manager.png) |

| 右侧工作台：新标签页与产物 | 右侧工作台：文件预览 |
| --- | --- |
| ![右侧工作台](docs/screenshots/right-panel.png) | ![文件预览](docs/screenshots/right-panel-preview.png) |

| 右侧工作台：变更列表 | 右侧工作台：临时对话 |
| --- | --- |
| ![变更列表](docs/screenshots/right-panel-changes.png) | ![临时对话](docs/screenshots/right-panel-scratch.png) |

| 工具调用卡片 | 移动端新会话 |
| --- | --- |
| ![工具卡片](docs/screenshots/tool-cards.png) | ![移动端](docs/screenshots/mobile-new-session.png) |

## 快速开始

环境要求：**Node.js ≥ 20.11**（推荐 22 LTS）、npm；Windows / macOS / Linux。

```bash
npm install
npm run build     # 类型检查 + 构建前端到 web/dist
npm start         # 启动服务：http://127.0.0.1:4826
```

打开终端里打印的地址（默认 <http://127.0.0.1:4826>）：

1. 点击左上角 **新建项目**，填一个本机目录（或点「使用当前工作区」）。
2. 项目创建后会自动进入新会话页；也可以随时点项目右侧的 **`+`** 开始新会话。
3. 选择一个就绪的内核（没有可用的真实内核时，用 **Demo 内核** 离线体验完整界面），输入消息发送。

### 开发模式

```bash
npm run dev
# 后端：http://127.0.0.1:4826 （代码变更自动重启）
# 前端：http://127.0.0.1:5173 （Vite HMR，/api 自动代理到后端）
```

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `4826` | 后端监听端口 |
| `HOST` | `127.0.0.1` | 监听地址；**除非你清楚风险，否则不要改成 `0.0.0.0`**（MVP 无鉴权） |
| `OPENBUDDY_DATA_DIR` | `<repo>/data` | 数据目录（`openbuddy.json` 所在位置） |
| `OPENBUDDY_CLAUDE_BIN` | 空 | 指定 Claude Code 可执行文件路径（优先于 `claude` 命令）；用于 PATH 上的 `claude` 不可用或想固定版本时 |
| `OPENBUDDY_MAX_SESSIONS` | `500` | 活跃任务数上限（达到后创建任务返回 409 并弹窗提示）；仅接受正整数，用于验证时调低 |
| `OPENBUDDY_GIT_TIMEOUT_SCALE` | `1` | 放大 git 探测 / worktree 操作的超时倍数（默认 1；测试与慢盘环境可调高） |

重置本地数据：停止服务后删除 `data/openbuddy.json` 即可（不会删除任何项目目录里的文件）。

## 内核支持矩阵

| 内核 | 状态 | 启动方式 | 原生续聊 | 说明 |
| --- | --- | --- | --- | --- |
| **OMP** | ✅ 已验证 | `omp -p --mode json --auto-approve --cwd <cwd> --session-id <uuid>` | `--session-id` 复用 | 本机 `omp/19.8.14` 实测：思考 / 文本 / 工具事件 / 多轮续聊 / 用量与费用 |
| **Claude Code** | ✅ 已验证 | `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions --session-id <uuid>` | `--resume <uuid>` | 本机 `2.1.358`（全局 `%APPDATA%\npm`，经 `claude.cmd` 启动）实测两轮续聊通过：模型走 `~/.claude/settings.json` 的 commandcode Anthropic 兼容端点（`https://api.commandcode.ai/provider`，`deepseek/deepseek-v4.1-flash`），首轮 4 次工具调用 + 思考 + 用量费用，次轮 `--resume` 正确答出暗号。可执行文件解析顺序：`OPENBUDDY_CLAUDE_BIN` → PATH 上的 `claude` → 自动探测 `~/.claude/downloads/claude-*.exe` 与 npm 平台包。注意：**不要在 WorkBuddy 沙箱内启动本服务**（沙箱会拦截 `claude.exe`，探测显示「拒绝访问」），在普通终端 `npm start` 即可 |
| **opencode** | 🟡 Beta | `opencode run --format json --auto --session <id>` | `--session <id>` 复用 | 本机实测原生 JSON 事件；测试时免费额度受限触发 `error` 事件（界面以错误卡片展示） |
| **Codex** | 🟡 Beta | `codex exec --json --skip-git-repo-check -C <cwd> --sandbox workspace-write` | `codex exec resume <thread_id> --json …` | 适配器与解析器单测已完成；本机未登录（`codex login` 后可用） |
| **Demo 内核** | 🟢 内置 | 进程内 | — | 离线、不调用模型；流式输出 + 真实列目录工具，用于零配置体验与回归测试 |

内核探测在服务启动时并行执行并缓存 20 秒；「内核管理」中可随时重新检测。**仅可用内核**能被选为新会话内核或设为默认；会话建立后内核不再可更换。

## 项目结构

```text
openbuddy/
├─ server/                 Node.js 本地服务（Express + SSE）
│  ├─ app.js               REST / SSE / 静态资源组装
│  ├─ runs.js              RunManager：并发保护、流式聚合（旧数据摘要回放）
│  ├─ store.js             JSON 存储（v2 迁移与备份、原子写、节流落盘、损坏备份；临时会话不持久化）
│  ├─ schema.js            v2 状态模型：分组 / 文件夹 / 置顶 / 状态 / 会话数量上限常量
│  ├─ worktree.js          Worktree：探测 / 分支列表 / 创建（含回滚）/ 删除 / 状态
│  ├─ workspace.js         右侧面板只读工作区接口：目录 / 文件 / 图片 / git 变更 / 产物
│  └─ harnesses/           omp / claude / opencode / codex / mock 适配器与注册表
├─ web/                    React 18 + TypeScript + Vite 前端
│  └─ src/
│     ├─ App.tsx           全局状态、SSE 订阅、操作回调
│     ├─ events.ts         SSE 事件纯函数归约（幂等）
│     ├─ sidebar-*.ts      侧栏规则纯函数：分区选择器 / 拖拽判定 / 搜索 / 筛选 / 批量 / 旗标 / 分区顺序
│     ├─ group-rules.ts    分组名称与移除文案规则（与 server/schema.js 同源）
│     ├─ worktree-rules.ts Worktree 芯片、删除确认与未提交改动文案
│     ├─ components/       Sidebar / ChatPanel / Topbar / MessageList / Composer / RightPanel / Modals …
│     └─ styles.css        设计令牌与全部样式（含响应式）
├─ tests/                  node:test：解析器单测 + 存储 / 侧栏规则 / Worktree / API-SSE 端到端测试
│  └─ manual/              真实浏览器验证脚本（Playwright；不随 npm test 运行，见该目录 README）
├─ docs/DESIGN.md          完整设计方案（架构、协议、数据模型、安全、路线图）
├─ docs/PROJECT_GROUP_ALIGNMENT.md  分组 / 任务管理对齐规格、验收记录与有意偏离
├─ docs/screenshots/       界面截图（README / 设计文档引用）
├─ CONTRIBUTING.md         贡献指南（重点：如何接入新的内核适配器）
├─ CHANGELOG.md            版本变更记录
├─ LICENSE                 MIT 许可证
└─ data/openbuddy.json     运行时数据（已 gitignore）
```

### 常用脚本

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 同时启动后端（4826）与 Vite 前端（5173） |
| `npm run build` | `tsc --noEmit` 类型检查 + 构建 `web/dist` |
| `npm start` | 以生产构建启动（单端口 4826，同时提供 API 与前端） |
| `npm test` | 运行全部后端与解析器测试（214 项） |

## 如何接入新的内核

1. 在 `server/harnesses/` 新建适配器（参考 `omp.js` / `mock.js`），实现 `probe()` 与 `run(turn)`，通过 `turn.emit` 发出 `text / thinking / toolStart / toolUpdate / toolEnd / meta` 事件。
2. 若 CLI 支持调用方预分配会话 ID，实现 `createHandle()`；否则在解析到真实会话 ID 时调用 `turn.setHandle(id)`。
3. 在 `server/harnesses/index.js` 的 `adapters` 数组注册。
4. 在 `tests/parsers.test.js` 增加解析器用例。

接口契约、事件归一化表、内核绑定规则与各内核命令映射详见 [`docs/DESIGN.md` §5–§6](docs/DESIGN.md)。

## 测试

```bash
npm test
```

- `tests/parsers.test.js`：OMP / opencode / Claude Code / Codex 四种事件流解析器与标题生成。
- `tests/api.test.js`：启动真实 HTTP + SSE 服务，使用隔离的数据目录，覆盖项目创建、草稿等价流程（创建会话 → 发消息）、流式事件、内核绑定不可更改（含 `409` 与同值 no-op）、并发保护、停止、持久化、级联删除；以及右侧面板接口——目录浏览、Markdown / 代码 / 图片 / 二进制预览、图片 raw 输出、路径越界防护、git 变更、产物集合、临时会话创建与重启清理。
- `tests/store.migration.test.js`：v1 → v2 无损迁移、备份与只读降级、分组移除两种语义、移动分组不改 `cwd`、旧 `needsContext` 键被剥离。
- `tests/sidebar.*.test.js`：三分区选择器、拖拽判定、搜索、筛选、批量、状态旗标、分区顺序（均为纯函数单测）。
- `tests/worktree*.test.js` / `tests/group.editor.test.js` / `tests/session.status.test.js` / `tests/task.hover-card.test.js` / `tests/max-sessions.test.js` / `tests/events.*.test.js`：Worktree 创建 / 回滚 / 删除、分组编辑器与移动、任务状态生命周期、悬停卡、上限文案、SSE 归约白名单审计。
- `tests/manual/`：真实 Chromium 手动验证脚本（需先 `npm run build` 并安装 `playwright`），对应 `docs/PROJECT_GROUP_ALIGNMENT.md` §10 的验收项。

> 自动化测试使用 Mock 内核以保证确定性；真实 OMP 内核已在开发机上完成端到端人工联调（见设计文档 §11）。

## 安全提示（请务必阅读）

- OpenBuddy 是本地开发者工具，**内核进程以当前用户权限运行**，会在项目目录内读写文件并执行命令。
- MVP 中内核以**自动批准 / 跳过权限确认**模式运行（`--auto-approve` / `--auto` / `--dangerously-skip-permissions` / Codex `workspace-write` 沙箱），界面在输入区和空状态持续提示。
- 默认不鉴权、仅监听 `127.0.0.1`；不要把端口暴露到不可信网络。
- 模型凭据完全由各 CLI 自己管理，OpenBuddy 不读取也不存储 API Key。
- 移除项目只删除 OpenBuddy 中的记录，**不会删除本地文件**。
- 右侧面板的所有文件接口都只允许**项目目录内的相对路径**（解析真实路径防止符号链接越界），图片 raw 接口只输出图片类型并带 `CSP sandbox`。

## 已知限制与路线图

MVP 暂不包含：逐次工具审批 UI、附件/图片上传、行内 Diff 查看器、文件编辑、终端标签页、手动重命名会话、深色模式、桌面壳。
P1 / P2 计划（权限策略与审批流、ACP / 长驻协议适配器、插件式内核、桌面打包、远程鉴权等）见 [`docs/DESIGN.md` §12–§13](docs/DESIGN.md)。

右侧工作台说明：文件夹与预览是**只读**的（`node_modules` 与 `.git` 不列出）；内置浏览器通过 `<iframe>` 嵌入页面，部分站点（如 GitHub、Bing）会拒绝被嵌入，可点击地址栏右侧「在新窗口打开」；临时对话是带 `temporary` 标记的会话，不出现在左侧列表，关闭标签页即删除，服务重启时也会自动清理。

## 参与贡献

欢迎提交 Issue / PR，尤其是接入新的执行内核（OMP、Claude Code、opencode、Codex 之外还有大量 CLI Agent）。开发约定、适配器实现规范与 PR 检查清单见 [`CONTRIBUTING.md`](CONTRIBUTING.md)；版本变更见 [`CHANGELOG.md`](CHANGELOG.md)。

## 许可证

[MIT](LICENSE) © 2026 Jayvinz
