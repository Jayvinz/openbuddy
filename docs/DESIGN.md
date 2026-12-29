# OpenBuddy 设计方案（MVP）

> 版本：v0.1.0 · 2026-12-28  
> 一句话定位：**参考 WorkBuddy 的项目 / 会话 / 对话工作台体验，但把「执行内核」做成可替换的适配器层**——同一套界面与会话记录，可以驱动 OMP、Claude Code、opencode、Codex，或任何按约定接入的 Agent CLI。

---

## 1. 背景与目标

WorkBuddy 一类产品把「选一个本地项目 → 在项目里开会话 → 和 Agent 多轮协作」变成了很顺手的桌面工作流。但这类产品通常绑定了单一执行内核。

OpenBuddy 想验证一个不同的假设：

1. **界面与内核解耦**：项目、会话、转录、流式事件与界面属于 OpenBuddy；推理、工具调用和真实执行交给外部 harness（CLI）。
2. **内核可随时更换**：一个会话在任意两轮之间可以切换内核，历史消息一条不丢，下一轮自动把此前的对话摘要交给新内核。
3. **内核可扩展**：新增一个 harness 只需要实现一个适配器文件，不改界面、不改存储、不改事件协议。
4. **本地优先**：默认只监听 `127.0.0.1`，所有数据落在本机 JSON 文件里，不依赖任何云端数据库。

### MVP 范围

- 左侧：类似 WorkBuddy 的**项目 / 会话管理列表**；每个项目带 **`+` 按钮**，点击即在该项目下开始一个新会话（草稿态）。
- 右侧：**会话对话主面板**——流式文本、思考过程、工具调用卡片、Markdown 代码高亮、错误 / 停止状态、用量与耗时。
- 内核：`omp`、`Claude Code`、`opencode`、`Codex` 四个真实 CLI 适配器，加一个零配置的离线 `Demo 内核`。
- 内核切换：会话顶栏下拉切换内核，输入面板右下角切换 / 覆盖模型；切换时保留转录并迁移上下文。
- 项目 / 会话 CRUD、内核探测与默认内核设置、桌面与移动端响应式布局。

### 非目标（本 MVP 不做）

- 多用户、登录、远程访问鉴权。
- 工具调用的逐次人工审批 UI（当前以各 CLI 的自动批准 / 跳过权限模式运行，见 §10）。
- 附件 / 图片上传、文件树、Diff 查看器、终端面板。
- 内核原生会话的完整导入导出（目前只迁移 OpenBuddy 自己记录的历史摘要）。

---

## 2. 产品概览

### 2.1 主界面

会话页采用三栏结构：左侧项目 / 会话列表、中间对话主面板、可收起的**右侧工作台**（标签页面板，默认在宽屏打开，顶栏按钮或 `Ctrl+Shift+B` 切换；移动端为全屏覆盖）。右侧工作台复刻 WorkBuddy 的新标签页：打开浏览器、查看文件夹、查看变更、新建临时对话，以及当前会话 / 工作区的「产物」列表。

```text
┌──────────────┬─────────────────────────────┬────────────────────────┐
│ 项目 / 会话   │  对话主面板（流式消息 + 输入） │  ☑ 标签页 ×  +   ⤢ ⇥  │
│              │                             │  打开浏览器             │
│  + 新建会话   │                             │  查看文件夹             │
│              │                             │  查看变更               │
│              │                             │  新建临时对话           │
│              │                             │  产物 (N)               │
└──────────────┴─────────────────────────────┴────────────────────────┘
```

```
┌──────────────────────────────┬──────────────────────────────────────────────────────────┐
│  ◆ OpenBuddy        v0.1.0   │  会话标题  [运行中]                      [ ◉ OMP  ⌄ ]   │
│  本地 Agent 工作台            │  📁 项目名 / C:\path\to\project                           │
│  ┌────────────────────────┐  ├──────────────────────────────────────────────────────────┤
│  │  ＋ 新建项目            │  │                                                          │
│  └────────────────────────┘  │                  （对话消息流 / 新会话主页）              │
│  项目                      1 │                                                          │
│  ⌄ 📁 OpenBuddy      2  ＋ … │   用户气泡（右对齐）                                      │
│    │ ● 会话标题…      OMP     │   OpenBuddy  ◉ OMP  model-chip                            │
│    │   新会话      [草稿]    │   ▸ 思考过程（可展开）                                     │
│    │ ● 会话标题…     DEMO    │   ┌ 工具卡片：list_files / bash … ────────────────┐       │
│                              │   └ 参数 / 输出（点击展开）───────────────────────┘       │
│                              │   Markdown 回复（代码高亮 / 复制）                         │
│                              │   13,919 tokens · $0.0004 · 4.9 s                         │
│  ┌────────────────────────┐  ├──────────────────────────────────────────────────────────┤
│  │ ● 3 个内核就绪      ⚙  │  │  ┌────────────────────────────────────────────────────┐  │
│  └────────────────────────┘  │  │ 输入消息…                                 [ ↑ / ■ ] │  │
│                              │  └────────────────────────────────────────────────────┘  │
│                              │  ◉ OMP · 工具自动批准 · 路径        Enter 发送 · Shift+…  │
└──────────────────────────────┴──────────────────────────────────────────────────────────┘
```

### 2.2 核心流程：在项目里点 `+` 新建会话

1. 用户点击项目行右侧的 **`+`**。
2. 左侧该项目的会话列表顶部出现一个 **「新会话 · 草稿」** 高亮项；右侧切到新会话主页。
3. 主页展示项目路径、执行内核卡片（含可用性 / 不可用原因 / 版本）、模型说明与快捷提示词。
4. 用户点击内核卡片选择内核（默认跟随设置的默认内核），输入消息并发送。
5. 此刻才真正创建会话：`POST /api/sessions` → `POST /api/sessions/:id/messages`。
   **草稿不会落盘**，因此反复点 `+`、切换项目不会留下空会话。
6. 第一条用户消息自动生成会话标题（截取前 26 个字符）；侧栏出现该会话并置顶。

> 为什么是「草稿」而不是点 `+` 立刻建会话：避免大量空会话污染列表，同时允许用户在发送第一条消息前先挑选内核与模型。新建项目成功后也会直接进入该项目的草稿态。

### 2.3 核心流程：会话中途切换内核

1. 会话右上角的内核胶囊按钮（如 `◉ OMP ⌄`）打开切换浮层。
2. 浮层列出全部内核：`已验证 / Beta / 离线演示` 标签、版本、不可用原因；不可用项禁用。
3. 选择另一个可用内核后：
   - 转录（`messages`）保持不变，每条助手消息保留自己当时的 `harnessId / kernelName / model`；
   - 会话切换 `harnessId`，重置原生会话 `handle`；
   - 如果已有历史消息，设置 `needsContext = true`，顶栏出现「上下文待迁移」徽标；
   - 模型覆盖清空（不同内核的模型名不通用）。
4. 下一轮发送时，服务端从转录中提取**有界历史摘要**（最近消息优先，最多约 5.2k 字符）作为前缀交给新内核；成功后 `needsContext = false`。
5. 运行期间禁止切换内核（后端 `409`、前端按钮禁用），避免中断中的回合被换壳。

---

## 3. 核心概念

| 概念 | 说明 |
| --- | --- |
| **Project** | 对应本机一个工作目录。会话的内核进程 `cwd` 即该项目路径。移除项目不删除本地文件。 |
| **Session** | 属于一个项目，有一份消息转录，同一时刻只绑定一个**当前内核**（`harnessId`）与可选的模型覆盖（`model`）。 |
| **Message** | `user` 或 `assistant`。助手消息包含 `content`、`thinking`、`toolCalls[]`、`status`、`usage`、`durationMs`、`error`、`harnessId / kernelName / model`。 |
| **Run** | 一次「用户消息 → 内核进程 → 流式事件 → 落盘」的执行回合。同一会话同一时间只允许一个 Run（`409` 保护）。 |
| **Harness / Kernel** | 执行内核适配器。OpenBuddy 用统一接口屏蔽各 CLI 在命令行参数、输出格式、会话续聊上的差异。 |
| **Native Handle** | 某内核自己的会话 ID：OMP/Claude 用 UUID，opencode 用 `ses_…`，Codex 用 `thread.started.thread_id`。仅用于该内核在该会话内的多轮续聊。 |
| **Draft** | 仅存在于前端内存的新会话草稿；首次发送才创建 Session。 |

---

## 4. 系统架构

```mermaid
flowchart LR
  subgraph Browser["浏览器 · React 18 + Vite"]
    UI["Sidebar / ChatPanel / Topbar<br/>KernelSwitcher / Modals"]
    RED["applyEvent()<br/>纯函数事件归约"]
    UI <--> RED
  end

  subgraph Server["Node.js 本地服务 · Express · 127.0.0.1:4826"]
    API["REST API"]
    SSE["SSE /api/events"]
    RM["RunManager<br/>并发保护 · 流式聚合 · 上下文迁移"]
    ST["Store<br/>data/openbuddy.json 原子写"]
    REG["Harness Registry<br/>探测缓存 · 默认内核选择"]
    API --> RM
    API --> ST
    API --> REG
    RM --> ST
    RM --> REG
    RM --> SSE
  end

  subgraph Kernels["可替换执行内核（本机 CLI 子进程）"]
    OMP["omp"]
    CC["Claude Code"]
    OC["opencode"]
    CX["Codex"]
    MOCK["Demo（内置离线）"]
  end

  RED -- "fetch /api/*" --> API
  SSE -- "text/event-stream" --> RED
  RM -- "spawn(cwd = project.path)" --> OMP & CC & OC & CX
  RM --> MOCK
```

### 4.1 技术选型

| 层 | 选择 | 理由 |
| --- | --- | --- |
| 前端 | React 18 + TypeScript + Vite | 组件化、类型安全、构建快；无 UI 框架依赖，样式完全可控 |
| Markdown | `react-markdown` + `remark-gfm` + `rehype-highlight` | 流式渲染 GFM，代码块高亮并可复制 |
| 图标 / 字体 | `lucide-react`；`Manrope Variable`、`JetBrains Mono Variable` 本地打包 | 离线可用，不依赖外部 CDN |
| 后端 | Node.js ESM + Express 4 | 轻量、原生 `child_process` 管理内核进程 |
| 实时通道 | **SSE（EventSource）** + REST | 服务端 → 客户端单向流足够；比 WebSocket 简单、自动重连；REST 负责命令 |
| 存储 | 单文件 JSON（原子替换 + 流式节流落盘） | 零原生依赖、可直接查看 / 备份；MVP 规模足够 |
| 进程管理 | `cross-spawn` + `which` | 兼容 Windows 下 `.cmd` 垫片与可执行文件解析 |
| CLI 探测 | 解析可执行文件后运行 `--version` / `login status` | 真实反映「已安装但登录/权限异常」状态，而不是只查 PATH |
| 测试 | `node:test` + 原生 `fetch` | 无额外测试框架；覆盖解析器与完整 API 流程 |

### 4.2 目录结构

```
openbuddy/
├─ server/
│  ├─ index.js               # 启动入口（端口 / 优雅退出）
│  ├─ app.js                 # 组装 Express、SSE、REST、静态资源（可测试导出）
│  ├─ runs.js                # RunManager + 上下文迁移 buildReplayContext
│  ├─ store.js               # JSON 存储与数据校验（temporary 会话不持久化）
│  ├─ workspace.js           # 右侧面板：目录 / 文件预览 / 图片 raw / git 状态 / 产物
│  ├─ util.js                # ID / 标题 / 用量归一化 / HttpError
│  └─ harnesses/
│     ├─ index.js            # 注册表：probeAll / 可用性缓存 / 默认内核
│     ├─ common.js           # 命令解析、探测、spawn、killTree、JSONL 行读取
│     ├─ omp.js              # OMP 适配器 + createOmpParser
│     ├─ claude.js           # Claude Code 适配器 + createClaudeParser
│     ├─ opencode.js         # opencode 适配器 + createOpencodeParser
│     ├─ codex.js            # Codex 适配器 + createCodexParser
│     └─ mock.js             # 离线 Demo 内核
├─ web/
│  ├─ index.html
│  ├─ vite.config.ts         # /api 代理到本地服务；构建输出到 web/dist
│  └─ src/
│     ├─ App.tsx             # 全局状态、SSE 订阅、操作回调、弹窗与 Toast
│     ├─ events.ts           # applyEvent：SSE 事件的幂等纯函数归约
│     ├─ api.ts / types.ts / format.ts
│     ├─ styles.css          # 设计令牌 + 全部组件样式（含响应式）
│     └─ components/         # Sidebar / ChatPanel / Topbar / MessageList / RightPanel / ...
├─ tests/
│  ├─ parsers.test.js        # 4 个解析器 + 上下文迁移 + 标题
│  └─ api.test.js            # 真实 HTTP + SSE 的端到端流程 + 右侧面板接口（Mock 内核）
├─ docs/DESIGN.md
├─ data/openbuddy.json       # 运行时生成（已 gitignore）
└─ package.json
```

---

## 5. 内核适配层（Kernel / Harness Adapter）

这是 OpenBuddy 的核心扩展点。所有差异被收敛在 `server/harnesses/<id>.js` 的一个对象里。

### 5.1 适配器契约

```ts
interface HarnessAdapter {
  id: string;                 // 'omp' | 'claude' | 'opencode' | 'codex' | 'mock'
  name: string;               // 界面显示名
  command: string;            // 可执行命令，或 'builtin'
  tagline: string;            // 一句话能力标签
  description: string;        // 内核卡片 / 管理弹窗说明
  maturity: 'verified' | 'beta' | 'demo';
  accent: string;             // 界面强调色
  builtin: boolean;
  capabilities: { streaming: true; tools: boolean; resume: boolean; thinking?: boolean };

  probe(): Promise<{ available: boolean; version: string|null; path: string|null; reason: string|null }>;
  createHandle?(): string|null;   // 部分内核（OMP / Claude / opencode）支持调用方预分配会话 ID

  run(turn: TurnContext): Promise<{ ok?: true; aborted?: boolean; error?: string }>;
}

interface TurnContext {
  sessionId: string;
  prompt: string;             // 实际传给内核的文本（可能带上下文迁移前缀）
  rawPrompt: string;          // 用户本轮原始输入
  cwd: string;                // 项目工作目录
  projectName: string;
  model: string;              // 模型覆盖，空串表示使用 CLI 默认
  handle: string | null;      // 当前会话在该内核下的原生会话句柄
  resumable: boolean;         // 当前 handle 已被本内核某次运行确认为真实存在的原生会话（切换内核后重置为 false）
  signal: AbortSignal;        // 用户点击停止时触发，适配器负责 kill 进程树
  emit: {
    text(delta: string): void;
    thinking(delta: string): void;
    toolStart(t: { id: string; name: string; args: object }): void;
    toolUpdate(t: { id: string; output: string }): void;
    toolEnd(t: { id: string; output: string; isError: boolean }): void;
    meta(m: { model?: string; provider?: string; usage?: Usage }): void;
  };
  setHandle(handle: string): void;  // 若 CLI 返回了真实会话 ID，用它更新并持久化
}
```

**设计要点**

- 适配器只做「构造参数 → spawn → 按行解析 JSON → 调用 `emit`」，不直接碰数据库或 HTTP。
- 每个适配器把「解析器」导出为纯函数（如 `createOmpParser`），因此可以在不启动真实进程的情况下做单元测试。
- 适配器对中止的处理统一：监听 `signal.abort` → `killTree(child)`（Windows 用 `taskkill /pid <pid> /T /F`，`cross-spawn` 兼容 `.cmd`）→ `run` resolve `{ aborted: true }`。
- 退出码非 0、`error` 事件、stderr 尾部都会转成可读的中文错误消息；`RunManager` 再包装成助手消息的 `error` 字段，界面渲染为错误卡片。

### 5.2 事件归一化

不同 CLI 的事件词汇被映射为同一组语义：

| 归一化事件 | OMP 来源 | opencode 来源 | Claude 来源 | Codex 来源 |
| --- | --- | --- | --- | --- |
| `text(delta)` | `message_update.assistantMessageEvent.text_delta`；无流式时用 `message_end` 文本兜底 | `text` 事件的 `part.text`（按 `part.id` 做前缀增量去重） | `stream_event.content_block_delta.text_delta`；无流式时用 `assistant` 文本兜底 | `item.updated/completed.agent_message.text`（按 item.id 增量） |
| `thinking(delta)` | `thinking_delta` | `reasoning` 事件 | `thinking_delta` / `assistant.thinking` | `item.completed.reasoning` |
| `toolStart / toolUpdate / toolEnd` | `tool_execution_start/update/end` | `tool_use` 的 `part.state.status`：`running → completed/error` | `assistant.content[].tool_use` 启动；下一条 `user.content[].tool_result` 结束 | `item.started → item.updated → item.completed`（`command_execution` / `file_change` / `mcp_tool_call` / `web_search`） |
| `meta(model, usage)` | `message_start/turn_end.message.{model,provider,usage}`，cost 取 `usage.cost.total` | 聚合多次 `step_finish.{tokens,cost}` | `system init` 模型；`result.{usage,total_cost_usd}` | `turn.completed.usage`（无 cost） |
| `setHandle` | `session.id` | 事件的 `sessionID` | `system init.session_id` / `result.session_id` | `thread.started.thread_id` |

`opencode` 的 `text` 事件给的是「完整文本」而不是 token 增量，所以解析器为每个 `part.id` 维护已输出长度，只发送新增后缀；非前缀重写会被忽略，避免重复刷屏。

### 5.3 各内核的命令与句柄策略

| 内核 | 首次调用 | 后续调用（续聊） | 原生句柄策略 | 成熟度 |
| --- | --- | --- | --- | --- |
| **OMP** | `omp -p --mode json --auto-approve --cwd <cwd> --session-id <uuid> [--model m] <prompt>` | 同左，复用同一 `--session-id` | 建会话时本地生成 UUID；`session` 事件可校正 | **verified**：本机 v19.8.14 实测流式文本、思考、工具事件、多轮续聊、用量与费用 |
| **Claude Code** | `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions --session-id <uuid> [--model m] <prompt>` | 把 `--session-id` 换成 `--resume <uuid>` | UUID 预分配；仅当 `turn.resumable` 为真（内核已回报过 `init/result` 事件确认会话存在）才用 `--resume`，否则用 `--session-id` 创建；若仍遇 `already in use` 且尚无输出，自动改用 `--resume` 重试一次 | **verified**：本机 `2.1.358` 实测两轮续聊（记忆 `ORANGE-88`）通过，流式文本 / 思考 / 工具事件 / 用量与费用正常；模型走 CLI 自身配置（`~/.claude/settings.json` 的 commandcode Anthropic 兼容端点） |
| **opencode** | `opencode run --format json --auto --session <ses_openbuddy_…> [--model m] <prompt>` | 复用同一 `--session`（不存在则创建） | 预分配 `ses_openbuddy_<hex>`，并采用事件中的真实 `sessionID` | **beta**：本机 v2.5.1 实测 JSON 事件与自定义 session；当前免费额度受限时 `error` 事件会在界面呈现 |
| **Codex** | `codex exec --json --skip-git-repo-check -C <cwd> --sandbox workspace-write [-m m] <prompt>` | `codex exec resume <thread_id> --json --skip-git-repo-check [-m m] <prompt>` | 首次回合由 `thread.started.thread_id` 回填 | **beta**：按 `codex exec --json` 事件实现并有解析器单测；本机未登录，界面显示不可用原因 |
| **Demo 内核** | 进程内实现 | 无原生续聊 | 无 | **demo**：离线可用的回归测试内核 |

> 模型覆盖参数原样传递给 CLI（`--model` / `-m`），留空则完全交给各 CLI 自己的默认模型配置。切换内核时模型覆盖会自动清空。

### 5.4 探测与可用性

- `probeAll()` 并行探测全部适配器，结果缓存 20 秒；`POST /api/harnesses/probe` 强制刷新。
- 先 `which` 解析命令路径，再真实执行 `--version`（6 秒超时）。Windows 中文环境下的 `.cmd` 垫片可能输出 GBK，`runCapture` 会对包含替换字符的输出回退用 `gb18030/gbk` 解码。
- Codex 还需执行 `codex login status`，未登录时状态为「不可用：已安装，但尚未登录」。
- Claude Code 的可执行文件解析：`OPENBUDDY_CLAUDE_BIN` 环境变量 → PATH 上的 `claude`（Windows 下即 `claude.cmd`）→ 自动探测 `~/.claude/downloads/claude-*.exe`（按修改时间从新到旧）与 npm 平台包 `@anthropic-ai/claude-code-win32-<arch>`，逐个真实执行 `--version` 取第一个能启动的；全部失败时在 `reason` 中给出首个失败的原始原因与已尝试数量。**排查经验**：若探测报 `EPERM` /「拒绝访问」但人工终端可正常运行，先确认服务是否是在受限沙箱进程树（如 WorkBuddy 的 `sandbox-cli.exe → tsbx-launcher.exe`）中启动的——沙箱内拉起的子进程无法执行 `claude.exe`，换成普通终端启动服务即可。
- 不可用原因原文回传并在内核卡片、切换浮层、管理弹窗中展示；**不可用内核不能被选为默认、不能在草稿中选择、不能切换到已有会话**（前端禁用 + 后端 `409` 双保险）。
- 创建新会话时若未指定内核，使用「已设置的默认内核 → 若不可用按 `omp → opencode → claude → codex → mock` 回退」。

### 5.5 新增一个内核（约 5 步）

1. 在 `server/harnesses/` 新建 `mycli.js`，导出适配器对象与（建议）纯解析器函数。
2. 实现 `probe()` 与 `run(turn)`：按 §5.1 的 `emit` 协议输出文本 / 思考 / 工具 / 用量。
3. 若 CLI 支持预分配会话 ID，实现 `createHandle()`；否则在输出中拿到会话 ID 后调用 `setHandle()`。
4. 在 `server/harnesses/index.js` 的 `adapters` 数组里注册（数组顺序即界面顺序）。
5. 在 `tests/parsers.test.js` 补充解析器用例；如需出现在图标映射中，在 `web/src/components/Kernel.tsx` 的 `KERNEL_ICONS` 增加一项（未匹配时回退 `Cpu` 图标，不阻塞接入）。

---

## 6. 内核切换与上下文迁移

### 6.1 状态机

```
          PATCH /api/sessions/:id { harnessId: B }   (仅空闲时允许)
 Session ───────────────────────────────────────────────► harnessId = B
   harnessId = A                                             handle = B.createHandle()
   handle = hA                                               needsContext = messages.length > 0
   needsContext = false                                      model = null（除非同时显式传入）
                                                            转录 messages 不变

 下一轮 run.start():
   needsContext && history 非空
     → buildReplayContext(history) 作为前缀拼进 prompt
     → 适配器 spawn 内核 B
     → 成功 / 被用户停止且拿到 handle：needsContext = false
     → 失败：needsContext 保持 true（下次仍会携带摘要）
```

### 6.2 迁移摘要规则（`buildReplayContext`）

- 输入：本轮之前的所有消息（不含刚插入的 user 与 assistant 占位）。
- 只取 `role = user` 的文本与「有内容且没有 `error`」的助手文本；跳过空消息与失败回合。
- 从最新消息往前收集，单条最多 900 字符，总量预算约 5,200 字符；超出预算时丢弃更早的消息。
- 助手消息标注其原内核名：`助手（OMP）：…` / `助手（Demo 内核）：…`。
- 包装为明确指令：

```
[OpenBuddy 上下文迁移]
这个会话此前由其他内核处理。下面是从 OpenBuddy 转录中提取的历史摘要，请把它当作已经发生的对话上下文，
继续完成用户的新消息，不要重复历史内容，也不要复述本说明。

用户：…
助手（OMP）：…

[历史结束]

---

用户的新消息：
<本轮输入>
```

### 6.3 设计取舍

| 方案 | 取舍 |
| --- | --- |
| **每个内核各存一份原生会话，切回时恢复** | 需要把切换期间其他内核产生的消息补进旧内核的原生会话；各 CLI 的「注入历史」能力不一致，容易造成上下文错位。MVP 不采用。 |
| **切换即重置原生 handle + 一次性回放摘要**（采用） | 语义简单、可预测、对所有内核一致；代价是摘要截断（只回放最近约 5.2k 字符）且不包含工具输出细节。 |
| **每次发送都把全量转录作为 prompt** | 不依赖 CLI 原生会话，但 token 成本高且会丢失工具调用链。仅作为切换后的补充手段。 |

### 6.4 可观察性

- 顶栏在 `needsContext = true` 时显示「上下文待迁移」徽标；切换成功的 Toast 会说明「下一轮会自动携带此前对话摘要」。
- 每条助手消息头部展示其内核胶囊与模型，转录本身即内核归属的证据链。
- Demo 内核会在回复中显示「上下文：已收到跨内核迁移的历史摘要 / 本会话新开始」，可用于无成本验证切换行为（集成测试正是这样断言）。

---

## 7. 数据模型

> **注意**：本节描述的是 v0.1.0 的 `version: 1` 结构。分组 / 任务管理对齐后已升级为
> **`version: 2`**（分组关联多文件夹、置顶 / 排序 / 归档 / 未读、`sidebar` 设置、任务状态、
> `worktree` 等），完整结构与 v1→v2 迁移规则见
> [`PROJECT_GROUP_ALIGNMENT.md` §2](PROJECT_GROUP_ALIGNMENT.md)；v1 文件首次加载时自动备份为
> `openbuddy.json.v1-backup-<时间戳>` 后迁移，备份失败则只读运行。

存储位置：`<repo>/data/openbuddy.json`（可用 `OPENBUDDY_DATA_DIR` 覆盖）。写入采用「临时文件 + rename」的原子替换；流式输出期间每 350ms 节流落盘，关键状态（创建、启动 / 结束回合、切换内核等）立即落盘。若文件损坏，会重命名为 `openbuddy.json.corrupt-<timestamp>` 并以空状态启动，不静默丢弃。

```jsonc
{
  "version": 1,
  "settings": { "defaultHarnessId": "omp" },
  "projects": [
    {
      "id": "prj_562e2b464646",
      "name": "OpenBuddy",
      "path": "C:\\Users\\garen\\WorkBuddy\\2026-12-28-13-47-29",
      "createdAt": "2026-12-28T06:04:12.000Z",
      "updatedAt": "2026-12-28T06:04:40.000Z"
    }
  ],
  "sessions": [
    {
      "id": "ses_1df449d017fa",
      "projectId": "prj_562e2b464646",
      "title": "先用一句话说明 OpenBuddy 的定位，然后只回…",
      "harnessId": "omp",
      "model": null,
      "handle": "uuid-or-provider-session-id",
      "needsContext": false,
      "temporary": false,             // 仅右侧面板临时对话为 true；不进入左侧列表，重启时清理
      "createdAt": "…",
      "updatedAt": "…",
      "messages": [
        { "id": "msg_…", "role": "user", "content": "…", "createdAt": "…" },
        {
          "id": "msg_…",
          "role": "assistant",
          "content": "Markdown 文本",
          "thinking": "思考文本（可为空串）",
          "toolCalls": [
            {
              "id": "call_…",
              "name": "bash",
              "args": { "command": "…" },
              "status": "done",           // running | done | error | stopped
              "output": "…",
              "isError": false,
              "startedAt": "…",
              "endedAt": "…"
            }
          ],
          "status": "done",               // streaming | done | error | stopped
          "harnessId": "omp",
          "kernelName": "OMP",
          "model": "deepseek-v4.1-flash-1214",
          "provider": "odp-copy",
          "usage": {
            "inputTokens": 53,
            "outputTokens": 298,
            "cacheReadTokens": 13568,
            "cacheWriteTokens": 0,
            "totalTokens": 13919,
            "costUsd": 0.0003604875
          },
          "durationMs": 4914,
          "error": null,
          "createdAt": "…",
          "completedAt": "…"
        }
      ]
    }
  ]
}
```

- 消息 ID、会话 ID、项目 ID、Run ID 均使用 `前缀_随机十六进制`。
- `handle` 仅服务端使用，不包含在 `sessionMeta` 实时事件里。
- 工具输出在服务端上限 12,000 字符，stderr 上限 6,000 字符，错误文本上限 1,800 字符，防止单条消息无限膨胀。
- 用量统一归一化为 `{ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens, costUsd }`。
- `temporary: true` 的会话由右侧面板「新建临时对话」创建：仍在 `openbuddy.json` 中短暂存在以便 API / SSE 复用同一套运行管线，但启动加载时会被过滤；关闭标签页时前端调用 `DELETE /api/sessions/:id` 立即删除。

---

## 8. API 与实时事件协议

### 8.1 REST

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 `{ ok, name, version }` |
| `GET` | `/api/state` | 应用全量状态：`app / settings / harnesses / projects / sessions（含消息）/ activeRuns` |
| `GET` | `/api/events` | SSE 事件流 |
| `POST` | `/api/projects` | `{ path, name? }`；相对路径基于工作区根目录，缺失目录自动 `mkdir -p`；同目录重复 `409` |
| `PATCH` | `/api/projects/:id` | `{ name }` 重命名 |
| `DELETE` | `/api/projects/:id` | 移除项目及其会话（先停止相关运行中的 Run），不删除磁盘文件 |
| `POST` | `/api/sessions` | `{ projectId, harnessId?, model?, temporary? }`；未指定内核用默认内核；校验内核可用；按需 `createHandle()`；`temporary: true` 用于右侧面板临时对话 |
| `PATCH` | `/api/sessions/:id` | `{ title?, harnessId?, model? }`；运行中返回 `409`；切换内核执行 §6 语义 |
| `DELETE` | `/api/sessions/:id` | 删除会话（运行中先停止） |
| `POST` | `/api/sessions/:id/messages` | `{ content }`；返回 `202 { runId, sessionId, messageId }`，实际执行异步进行 |
| `POST` | `/api/sessions/:id/stop` | 中止当前 Run；无运行任务返回 `404` |
| `GET` | `/api/harnesses` | 当前探测结果（缓存） |
| `POST` | `/api/harnesses/probe` | 强制重新探测并广播 `harnesses:updated` |
| `PATCH` | `/api/settings` | `{ defaultHarnessId }`；必须是存在且可用的内核 |
| `GET` | `/api/projects/:id/tree?path=` | 右侧「文件夹」视图：单层目录列表（目录在前；过滤 `node_modules` / `.git`；上限 600 项） |
| `GET` | `/api/projects/:id/file?path=` | 只读预览：Markdown / 文本返回内容（上限 1 MB，`truncated` 标记）；图片返回元数据与 `rawUrl`；二进制返回 `kind: binary` |
| `GET` | `/api/projects/:id/raw?path=` | 图片原始字节（仅图片扩展名，带 `X-Content-Type-Options: nosniff` 与 `CSP sandbox`） |
| `GET` | `/api/projects/:id/changes` | 右侧「变更」视图：`{ isRepo, branch, files: [{ path, code, raw, label, additions, deletions }], error }`，来自 `git status --porcelain=v1 -uall` 与 `git diff --numstat HEAD` |
| `GET` | `/api/projects/:id/artifacts?sessionId=` | 右侧「产物」列表：会话工具调用涉及的文件 + 项目未提交文件（仅存在的文件，去重，最多 60 项） |

错误统一返回 `{ "error": "中文说明" }` 与对应 HTTP 状态码（400 / 404 / 409 / 413 / 500）。

### 8.2 SSE 事件

`GET /api/events` 返回 `text/event-stream`，每帧为 `data: {"type": "...", ...}\n\n`，每 15 秒发送 `: ping` 保活。所有事件有一个 `ts` 字段。

| 事件 `type` | 触发时机 | 关键字段 | 前端归约行为 |
| --- | --- | --- | --- |
| `hello` | 连接建立 | — | 忽略 |
| `run:start` | Run 启动、用户消息与助手占位已入转录 | `sessionId, runId, userMessage, assistantMessage, session(meta)` | 追加两条消息、更新会话元信息、记录 `activeRuns[sid]`、会话置顶 |
| `assistant:delta` | 文本增量 | `sessionId, messageId, delta` | 追加到助手消息 `content` |
| `assistant:thinking` | 思考增量 | `sessionId, messageId, delta` | 追加到 `thinking` |
| `tool:start` | 工具开始 | `messageId, tool{ id,name,args,status:"running",… }` | 插入工具卡片 |
| `tool:update` | 工具流式输出 | `messageId, toolId, output` | 替换输出文本 |
| `tool:end` | 工具结束 | `messageId, toolId, tool{…status, output, isError }` | 替换整张工具卡片 |
| `assistant:done` | Run 正常 / 错误 / 停止收尾 | `message（完整）, session(meta)` | 用最终消息替换助手消息、清除 `activeRuns[sid]`、会话置顶 |
| `run:end` | 收尾完成 | `sessionId, runId, status` | 兜底清除 `activeRuns[sid]` |
| `session:created` / `session:updated` / `session:deleted` | 会话变更 | 完整 session 或 `sessionMeta` / `sessionId, projectId` | 增 / 合并元信息 / 删除 |
| `project:created` / `project:updated` / `project:deleted` | 项目变更 | `project` / `projectId, sessionIds` | 增改 / 级联删除会话 |
| `harnesses:updated` | 重新探测完成 | `harnesses[]` | 替换内核列表 |
| `settings:updated` | 默认内核变更 | `settings` | 合并设置 |

**可靠性与幂等**

- `applyEvent` 是纯函数；`project:created`、`session:created` 对重复 ID 幂等，因此「REST 响应本地应用 + SSE 广播到达」不会产生重复项。
- 收到 `session:deleted / project:deleted` 后，若当前激活会话不存在，`App` 的协调 effect 会清空 `activeSessionId`。
- `EventSource` 断线自动重连；前端记录是否发生过错误，重连成功时调用 `GET /api/state` 做一次全量校准（运行中的任务通过 `activeRuns` 继续显示转圈）。
- 后端是唯一事实来源：所有会话 / 项目 / 设置写入都先经 REST 校验，SSE 只负责广播结果。

---

## 9. 前端设计

### 9.1 状态模型（`App.tsx`）

```
state: AppState | null          // 服务端全量状态 + SSE 增量归约
activeSessionId: string | null  // 当前查看的已有会话
draft: { projectId, harnessId, model } | null   // 当前新会话草稿（不落盘）
sidebarOpen                     // 移动端抽屉
panelOpen / panelMax / panelWidth              // 右侧工作台开关、最大化、宽度（localStorage 记忆）
panelTabs: PanelTab[] / activePanelTabId       // 标签页：new | browser | folder | changes | file | scratch
modals: newProject | kernelManager | renameProject | confirm
toasts[] / probing
```

- **渲染优先级**：`activeSession`（且其项目存在）→ `ChatPanel(session)`；否则 `draft`（且项目存在）→ `ChatPanel(draft)`；否则 `WelcomeView`。
- `ChatPanel` 的 `key`：已有会话为 `session:<id>`，草稿为 `draft:<projectId>`。**草稿的 key 不含 `harnessId`**，因此在卡片或顶栏切换内核不会清空用户正在输入的内容。
- 切换会话 / 草稿时组件重挂载，输入框与滚动位置自然重置；运行中的会话切走再切回，靠 `state.activeRuns` 与 SSE 持续合并恢复完整现场。
- 草稿发送：`createSession → 本地 applyEvent(session:created) → setActiveSessionId → sendMessage`；之后由 SSE 的 `run:start` 接管消息呈现。
- 配置分发：`onConfigure({harnessId?, model?})` 对草稿是纯本地更新；对已有会话调用 `PATCH /api/sessions/:id` 并把响应再喂给 `applyEvent`。
- 右侧面板状态与规则：切换项目时重置标签页并删除旧项目的临时对话；关闭最后一个标签页自动收起面板；再次打开时自动补一个「新标签页」；`temporary` 会话由 SSE 照常合并进 `state.sessions`，但侧栏与初始选中会话会跳过 `temporary`。

### 9.2 侧边栏（`Sidebar`）

- **品牌区**：Logo、OpenBuddy、副标题「本地 Agent 工作台」、版本胶囊。
- **新建项目**：全宽深色主按钮。
- **项目列表**：按创建时间倒序；项目行 = 折叠箭头 + 彩色文件夹图标 + 名称 + 会话数 + **`+` 新建会话按钮** + `…` 操作菜单（重命名 / 复制路径 / 移除项目）。
- **会话列表**：嵌套在项目下、左侧树线；运行中显示旋转图标，空闲显示内核强调色圆点；右侧显示内核短码（`OMP / CC / OC / CX / DEMO`）；悬停 / 选中显示删除按钮；草稿行显示「新会话 + 草稿」。
- **空项目**：显示可点击的虚线提示「还没有会话，点击 + 开始」。
- **底部**：内核就绪状态按钮（`N 个内核就绪 · 共 M 个`），点击打开内核管理。
- 宽度 296px；≤900px 变为 `transform` 滑出的抽屉 + 半透明遮罩。

### 9.3 对话主面板（`ChatPanel`）

- **顶栏（`Topbar`）**：标题、草稿 / 上下文待迁移 / 运行中徽标；项目名 + 等宽字体完整路径；右侧内核胶囊按钮。
  - 内核浮层：说明文案、全部内核选项（不可用项禁用并显示原因），底部提示「模型在输入框右下角切换」。
  - 运行中内核按钮禁用（后端同样会拒绝）。
- **新会话主页**：Logo、`NEW SESSION · 项目名`、大标题、路径说明、内核卡片网格（3 列，含第 6 张「接入自定义内核」说明卡）、三条快捷提示词（点击填入输入框并聚焦）、自动批准安全提示。
- **消息流（`MessageList`）**：
  - 用户消息：右对齐深绿气泡，下方小号时间。
  - 助手消息：BrandMark 头像 + `OpenBuddy` + 内核胶囊 + 模型 chip + 时间。
  - **思考块**：流式且尚无正文时默认展开并显示 `LIVE`；正文开始输出后自动折叠，可手动展开 / 收起。
  - **工具卡片**：工具图标、名称、单行参数摘要、状态图标（运行旋转 / 成功 / 失败 / 停止）；运行中且折叠时显示底部渐隐的实时输出尾部；点击展开参数 JSON 与完整输出（最大高度 230px 可滚动）；出错自动展开。
  - **Markdown**：GFM 表格 / 列表 / 引用 / 链接；代码块使用 `highlight.js`（github-dark-dimmed），带复制按钮；流式期间正文末尾有闪烁光标。
  - **等待状态**：三点动画 + 文案随阶段变化（等待内核 / 思考中 / 正在执行工具）。
  - **错误卡片**：内核名 + 原文错误（可滚动）+ 排查提示（登录 / 额度 / 切换内核）。
  - **停止**：`已手动停止` 胶囊；助手消息 `status = stopped`。
  - **元信息行**：总 tokens（悬停显示输入 / 输出 / 缓存读取）、费用（仅 >0 时）、耗时。
  - 自动滚动：用户接近底部（<140px）时随内容增长自动跟随；用户上翻后停止跟随并出现「回到底部」按钮。
- **输入区（`Composer`，复刻 WorkBuddy 会话页输入面板）**：整张圆角卡片内分两层——
  - 上层：自适应高度（最多 200px）的 textarea；占位文案「今天帮你做些什么？@ 添加上下文，/调用技能与指令」；Enter 发送、Shift+Enter 换行、兼容中文输入法组合态（`isComposing` / `keyCode 229`）。
  - 下层工具栏（卡片内）：左侧 `+`（弹出「添加上下文」，可把 `@<项目路径>` 插入光标处，附件与文件选择器留待后续）、`允许完全访问` 权限胶囊（橙红警示色；弹出权限说明：当前仅自动批准，逐次确认列为 P1）；右侧空闲 / 运行状态环（运行中旋转）、模型选择器（显示当前生效模型：模型覆盖 → 当前内核最近一次回复的模型，弹层内可设置覆盖 / 恢复 CLI 默认）、语音输入（Web Speech API，浏览器不支持时禁用并提示）、圆形发送按钮（空输入为浅绿禁用态，可发送为品牌绿；运行中变为停止按钮，提交中显示加载态）。
  - 内核不可用时整张卡片禁用（虚线底 + 黄色原因条）；旧版底部的内核 / 路径元信息行已移除，由顶栏与权限胶囊承担。
- **响应式**：≤900px 隐藏侧栏为抽屉、顶部显示菜单按钮；≤640px 内核卡片单列、内核浮层改为全宽固定面板、隐藏路径面包屑与模型 chip 截断、代码块与工具卡片保持可读。`prefers-reduced-motion` 下关闭动画。

### 9.4 右侧工作台（`RightPanel`）

复刻 WorkBuddy 会话页右侧标签页面板，与 `ChatPanel` 并排放在 `.workspace` 中：

- **顶栏标签条**：当前标签为浅绿胶囊（图标 + 标题 + 关闭 ×），`+` 新建「新标签页」；右侧为最大化 / 还原（隐藏对话区，面板占满工作区）与收起按钮。标签支持中键关闭、窄屏横向滚动并自动滚动到当前标签；鼠标悬停顶栏开关显示「打开 / 收起右侧面板 Ctrl+Shift+B」深色提示。
- **新标签页**：快捷操作纵向列表（打开浏览器、查看文件夹、查看变更、新建临时对话，带分隔线）；下方「产物 (N) ⌄」可折叠，展示产物文件名 + 文件类型徽标（Markdown 青绿 `M↓`、图片蓝色、代码灰色），点击在新标签页中打开只读预览。
- **查看文件夹**：单层目录浏览，面包屑可回上级；目录优先排序，隐藏 `node_modules` / `.git`；文件显示类型徽标与大小，点击打开文件标签页。
- **只读文件预览**：Markdown 使用现有 `Markdown` 组件渲染（`resolveImage` 把相对图片路径改写到项目 `/raw` 接口，因此 README 内嵌截图可正常显示）；文本 / 代码在等宽 `<pre>` 中显示（>1 MB 截断并提示）；图片带棋盘格背景自适应显示；二进制显示不可预览占位。工具栏提供路径、大小、复制路径与重新读取。
- **查看变更**：展示分支名、变更数量、每条记录的状态徽标（`M / A / D / R / C / U / T`）、增删行数与路径；点击非删除文件打开预览；非 Git 目录与干净工作区有明确空状态。
- **内置浏览器**：地址栏支持 URL 或搜索词（`normalizeUrl` 自动补协议 / 转为 Bing 搜索）；支持刷新与在新窗口打开；本地地址用 `<iframe>` 直接渲染，外部站点底部提示「部分网站不允许被嵌入」。地址栏为空时展示起始页与快捷链接。
- **新建临时对话**：在面板内嵌一个紧凑对话标签页（复用 `MessageList` 渲染消息与工具卡片）；首次发送才调用 `POST /api/sessions { temporary: true }`，因此关闭未发言的标签页不会产生记录。标签标题随会话标题更新；关闭标签页调用 `DELETE /api/sessions/:id` 停止并删除临时会话；页签顶部提示条说明「不会出现在左侧列表，关闭标签页后自动删除」。输入区 Enter 发送、Shift+Enter 换行，运行中显示停止按钮。
- **产物聚合**：`GET /api/projects/:id/artifacts` 先从当前会话所有 `toolCalls.args` 中提取路径类参数（`file_path / path / target_file / file / …` 等）并校验文件仍在项目内，再合并 `git status` 中未提交且存在的文件（按修改时间倒序）；只读、只返回元数据，不读取文件内容。流式文本增量期间不会重复请求，仅在工具状态变化或回合结束时刷新。
- **布局与响应式**：桌面端面板宽度默认为 456px（`clamp(320px, –rp-w, 100vw − 696px)` 随视口收缩），左缘拖动条可调宽（320–760px，视口上限），宽度与开关写入 `localStorage`；≤900px 面板变为 `position: fixed; inset: 0` 全屏覆盖，并隐藏最大化与拖动手柄（效果见 `docs/screenshots/right-panel-mobile.png`）。
- **快捷键**：全局 `Ctrl+Shift+B`（macOS 兼容 `⌘`）切换面板；无项目上下文（欢迎页）时不响应。

### 9.5 弹窗与反馈（`Modals`）

- **新建项目**：名称（可选）、工作目录（绝对路径或相对工作区根目录）、快捷按钮「使用当前工作区 / 新建示例目录」、目录自动创建与安全提示、内联错误。
- **内核管理**：解释内核扩展架构；列出 5 个内核的状态、成熟度、版本、命令、路径、不可用原因；可「设为默认」「重新检测全部内核」。
- **重命名项目** / **确认对话框**（删除会话、移除项目）：删除类操作用红色主按钮并明确「不删除本地文件」。
- **Toast**：顶部居中，成功 / 信息 / 错误三种色调；错误停留更久；最多同时 3 条。

### 9.6 视觉系统

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--bg-chat` | `#fbfaf7` | 主面板暖白画布 |
| `--sidebar` | `#efece4 → #ece9e1` | 侧栏暖灰渐变 |
| `--ink` | `#1a1e1b` | 主文字 / 深色按钮 |
| `--accent` | `#0f7a5a` | 品牌绿（选中、焦点、运行态） |
| `--lime` | `#c8f169` | 品牌点缀（Logo、主按钮图标、草稿徽标） |
| `--danger` | `#b23a30` | 错误 / 停止 / 删除 |
| 字体 | Manrope Variable + 系统中文回退；JetBrains Mono Variable | 界面 / 等宽路径、内核码、代码 |
| 圆角 | 9–13px 控件、16–20px 面板与输入框、99px 胶囊 | 统一的柔和几何 |

深色模式、主题切换不在 MVP 内。

---

## 10. 安全与信任边界

**必须明确的假设：OpenBuddy 是一个本地开发者工具，执行的内核进程拥有当前用户权限。**

1. **只监听本地回环**：默认 `HOST=127.0.0.1`。如改为 `0.0.0.0`，任何能访问该端口的人都可以通过 API 在项目目录执行命令——MVP **没有鉴权**，不要暴露到公网或不可信局域网。
2. **任意目录 = 任意代码执行**：`POST /api/projects` 接受任意本机目录并自动创建缺失目录；随后内核会在其中执行命令。只添加可信项目。
3. **自动批准模式**：为了在无人工审批 UI 的情况下保证流式体验，各适配器使用自动批准参数：
   - OMP：`--auto-approve`
   - opencode：`--auto`
   - Claude Code：`--dangerously-skip-permissions`
   - Codex：`--sandbox workspace-write`（沙箱内自动执行）
   这些标志意味着内核可读写项目文件并运行 shell 命令，无需逐次确认。界面在输入区、空状态与欢迎页均持续提示「工具自动批准」。
4. **上下文迁移即提示词拼接**：`buildReplayContext` 把历史消息拼进新内核的 prompt。历史内容可能包含不可信文本；同时不同内核的系统提示 / 工具集不同，迁移后的行为可能变化。MVP 通过明确分隔符、指示语与长度上限降低风险；更严格的做法见路线图（结构化消息注入 / 人工审阅摘要）。
5. **停止机制**：`POST /stop` 触发 `AbortSignal` → 适配器 `killTree`（Windows 使用 `taskkill /T /F` 终止进程树），并确保会话回到可继续状态。
6. **数据**：转录以明文 JSON 保存在本机 `data/openbuddy.json`；模型凭据由各 CLI 自己管理，OpenBuddy 不读取、不存储 API Key。
7. **路径校验**：`POST /api/projects` 拒绝文件路径、重复目录（Windows 下大小写不敏感比较）、空路径；消息长度上限 60,000 字符，请求体上限 1MB。
8. **右侧工作台文件访问**：`tree / file / raw` 只接受项目内相对路径，拒绝 `..`、绝对路径与盘符，并对符号链接解析真实路径后再校验一次；`raw` 只允许图片 MIME 并附 `CSP sandbox`；所有文件视图为**只读**。内置浏览器由 `iframe` 以 `sandbox` 属性加载外部页面，外部站点无法读取本地页面上下文。

### 建议的下一步安全能力（P1）

- 每个会话可选「只读 / 工作区写入 / 自动执行」策略，映射到各 CLI 的权限参数，并在工具调用前增加审批事件（`tool:approval_required`）。
- 将写入类与命令类工具调用纳入可审计的操作日志。
- 远程模式启用一次性 Token / 会话鉴权，并限制可访问的工作区根目录。
- 对迁移摘要做长度 + 内容提示加固，或改为由目标内核自己的会话导入能力接管。

---

## 11. 验证状态

### 11.1 自动化测试（`npm test`，213 项全部通过）

> 分组 / 任务管理相关的测试（存储迁移、侧栏规则、Worktree、SSE 白名单审计等）见 README「测试」一节与 [`PROJECT_GROUP_ALIGNMENT.md`](PROJECT_GROUP_ALIGNMENT.md) §10；下面只列 v0.1.0 时期的解析器与主流程用例。

`tests/parsers.test.js`

- OMP：文本 / 思考增量、工具 update/end、用量与费用、handle、非流式兜底、`error` 事件。
- opencode：增长文本去重、对同一 part 重复事件不重复输出、工具 running→completed、跨 step 用量累加、`error` 事件。
- Claude Code：`stream_event` 增量、`assistant.tool_use` 与 `user.tool_result` 配对、`result` 用量与费用、非流式兜底、错误 result。
- Codex：`thread.started`、`command_execution` 工具生命周期、`agent_message`、`turn.completed` 用量、`turn.failed`。
- `buildReplayContext` 预算裁剪、错误消息跳过、内核名标注；`deriveTitle`。

`tests/api.test.js`（真实 HTTP + SSE，隔离临时数据目录与工作区）

- 启动探测、SSE 连接；项目相对路径创建 / 自动建目录 / 重复 409 / 文件路径 400。
- 会话创建、Mock 回合流式完成、标题生成、工具与用量断言、SSE 事件序列与增量拼接一致性。
- 内核切换：转录保留、handle 重置、`needsContext` 语义；下一轮回复确认收到迁移摘要。
- 并发发送 409、停止运行、空消息 400、空闲停止 404。
- 设置默认内核、空会话删除、重启后数据恢复、删除项目级联删除会话但保留磁盘文件。
- 右侧面板接口：目录树排序与隐藏项、relative 路径解析、Markdown / 文本 / 二进制 / 图片预览与 `raw` 字节一致、非图片 `raw` 415、路径越界 400、缺失 404、git 状态与 numstat、产物集合（会话工具文件 + 未提交文件）、临时会话创建 / 删除 / 重启后不恢复。

### 11.2 真实内核联调（本机）

| 内核 | 本机版本 | 探测结果 | 实测情况 |
| --- | --- | --- | --- |
| OMP | `omp/19.8.14` | 可用 | **端到端跑通**：通过 OpenBuddy API 启动真实回合，捕获 thinking、文本、model/provider、usage（输入 53 / 输出 298 / 缓存 13,568，总 13,919）、费用 `$0.00036`、耗时 4.9s；另在探测阶段验证了工具事件与 `--session-id` 多轮记忆（`MANGO` 续聊）。 |
| opencode | `v2.5.1` | 可用 | 基础调用实测返回原生 JSON 事件（`step_start / text / step_finish`）；随后本机免费额度触发 `provider.free-limit`，适配器将其转为错误消息，界面会显示错误卡片；多轮续聊与工具事件尚未在本机完整验证（Beta）。 |
| Claude Code | `2.1.358 (Claude Code)`（npm 全局 `%APPDATA%\npm`，经 `claude.cmd`） | 可用 | **端到端跑通**：卸载全部旧版后重装最新 2.1.358。此前探测到的「拒绝访问 / `EPERM`」根因是**执行探测的 WorkBuddy 沙箱进程树**（`sandbox-cli.exe → tsbx-launcher.exe`）禁止拉起 `claude.exe`，并非系统或 360 拦截；在普通终端或脱离沙箱的进程中 `claude --version` 正常。脱离沙箱后通过 OpenBuddy 完成两轮真实会话：首轮 `OK`（4 次工具调用、thinking 249 字、usage `input 112,822 / output 564 / cacheRead 74,752`、耗时 19.8s），次轮 `--resume` 正确答出暗号 `ORANGE-88`（耗时 15.6s）；模型 `deepseek/deepseek-v4.1-flash`（commandcode 的 Anthropic 兼容端点，由 `~/.claude/settings.json` 指向）。 |
| Codex | `0.172.0` | 不可用 | `codex login status` 返回未登录；解析器已覆盖 `codex exec --json` 事件（Beta，待登录后验证）。 |
| Demo | `0.1.0` | 可用 | 自动化测试与界面交互验证覆盖。 |

### 11.3 界面检查

使用 Playwright（本机 Chrome，无头模式）在 1440×900 与 390×844 两种视口下检查了：会话主面板、内核切换浮层、项目 `+` 新建会话主页、Demo 工具卡片展开、内核管理弹窗、新建项目弹窗、移动端会话页与侧栏抽屉。

右侧工作台端到端检查（22 项全部通过）：桌面默认展开、顶栏开关提示与 `Ctrl+Shift+B` 开关、文件夹浏览与面包屑、Markdown 相对图片解析、图片预览、Git 变更列表、标签页新建 / 切换 / 关闭与相邻选中、浏览器内嵌加载、临时对话创建 → 发送 → 侧栏隐藏 → 关闭标签页删除临时会话、最大化 / 还原、拖动调宽；移动端（390×844）面板全屏覆盖且无横向溢出、可正常打开目录并收起；控制台无报错。

---

## 12. 路线图

### P1（体验与安全补齐）

- **权限策略与审批流**：只读 / 工作区写入 / 自动执行三档；统一的工具审批卡片（批准 / 拒绝 / 本会话内总是允许），并按内核映射权限参数。
- **迁移前的摘要预览**：切换内核时展示即将注入的历史摘要，可编辑 / 排除某条，再确认迁移。
- **附件与多模态输入**：图片、文件粘贴；按内核能力映射为 `@file` 或 `--image` / `-f`。
- **工作台增强**：行内 Diff 查看器（在现有 Git 变更列表上展开 patch）、终端标签页、文件编辑与保存、产物按会话精确归因。
- **内核配置面板**：每个内核的默认模型、额外参数、环境变量（凭据仍由 CLI 管理或存入系统钥匙串，不落 JSON 明文）。
- **桌面壳**：Tauri 或 Electron 打包，系统托盘、目录选择器、通知。
- **会话管理增强**：手动重命名、置顶、归档、按内核筛选、转录导出 Markdown / JSON。

### P2（平台化）

- **ACP / 协议级内核**：OMP 与 opencode 均提供 `acp` 子命令，Codex 有 app-server；可增加「长驻协议适配器」类型，降低每次 spawn 的冷启动成本。
- **插件式适配器**：把 `harnesses/*.js` 变成可安装插件目录（`~/.openbuddy/kernels/`），支持版本与健康检查。
- **多内核并行 / 对比**：同一问题分发给多个内核并排展示结果；或「规划内核 + 执行内核」协作。
- **远程与团队**：带鉴权的服务端模式、工作区共享、会话同步；导入 WorkBuddy / Claude Code / Codex 的既有会话。
- **可观测性**：按会话 / 项目 / 内核聚合 token 与费用、工具成功率、延迟指标。

---

## 13. 已知限制

1. 流式过程没有逐 token 的持久化检查点：若服务在回合中途崩溃，重启后该助手消息可能停留在 `streaming` 状态（前端可通过 `activeRuns` 为空识别，但目前不自动修复）。MVP 依赖正常退出与 `store.persist` 的 350ms 节流。
2. 同一会话只能串行运行一个回合；运行中无法发送下一条消息或切换内核。
3. 流式 Markdown 在代码块尚未闭合时可能出现短暂的样式闪烁，这是边生成边渲染的正常现象。
4. 迁移摘要按字符预算截断，不感知各模型的真实上下文窗口。
5. 会话与项目的排序依赖 ISO 时间字符串；同一毫秒内的创建顺序可能不稳定（不影响功能）。
6. Codex 适配器尚未在已登录环境完成端到端实测，成熟度标为 Beta。Claude Code 适配器依赖 CLI 自身的模型配置：若要改用其他模型，需修改 `~/.claude/settings.json`（或通过 shell 环境变量）指向对应网关——OpenBuddy 的模型覆盖只透传 `--model`，而当前 commandcode 套餐会拒绝 `claude-*` 系列模型，故保持与 OMP 相同的 `deepseek/deepseek-v4.1-flash`。
7. 单文件 JSON 存储适合本地单用户与数百个会话；更大规模应切换 SQLite 等嵌入式数据库。
8. 没有清理草稿的显式按钮：草稿只存在于前端内存，切换会话、刷新页面或删除项目都会使其消失。
9. 右侧工作台的文件 / 产物视图是只读的，且产物列表是启发式的（会话工具调用的路径参数 + 项目未提交文件），并非精确的「本次会话新生成文件」；预览支持 ≤1 MB 文本与常见图片，二进制文件不展示内容。
10. 内置浏览器依赖 `iframe`：真实产品中禁止被嵌入的站点（GitHub、Bing、多数需要登录的站点）会显示空白，只能在新窗口打开；地址栏未实现历史前进 / 后退、Cookie 隔离或下载。
11. 右侧面板标签页与宽度只在当前浏览器本地记忆 UI 偏好，不随项目 / 会话持久化到服务端；切换项目会重置为「新标签页」。临时对话关闭标签页即删除，不做归档。
