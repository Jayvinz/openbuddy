# 参与贡献 OpenBuddy

感谢你愿意改进 OpenBuddy！无论是接入新的执行内核、修复解析器、改进界面还是补充文档，都欢迎提交 Issue / Pull Request。

## 开发环境

- Node.js ≥ 20.11（推荐 22 LTS），npm
- 首次拉取后：

```bash
npm install
npm run build   # 类型检查（tsc --noEmit）+ 构建前端 web/dist
npm test        # 解析器单测 + API/SSE 端到端测试
npm run dev     # 后端 :4826 + Vite HMR :5173
```

- 数据默认写在 `data/openbuddy.json`（已 gitignore）。自动化测试使用独立临时数据目录与 Demo 内核，不会污染本地数据，也不消耗模型额度。

## 目录速览

| 路径 | 职责 |
| --- | --- |
| `server/app.js` | Express 路由：REST + SSE + 静态资源 |
| `server/runs.js` | `RunManager`：并发保护、流式聚合、内核切换与上下文迁移 |
| `server/store.js` | JSON 存储：原子写、节流落盘、损坏备份 |
| `server/harnesses/*.js` | 内核适配器；每个文件导出一个适配器对象 + 一个纯解析器函数 |
| `web/src/` | React 18 + TypeScript 前端（`App.tsx` 管全局状态，`events.ts` 是 SSE 事件归约纯函数） |
| `tests/` | `node:test`：`parsers.test.js`、`api.test.js` |

完整的架构、协议与数据模型见 [`docs/DESIGN.md`](docs/DESIGN.md)。

## 接入一个新的内核（最常见的贡献）

适配层的契约见 [`docs/DESIGN.md` §5](docs/DESIGN.md#5-内核适配层kernelf--harness-adapter)。核心步骤：

1. 在 `server/harnesses/` 新建 `<id>.js`，导出适配器对象（`id / name / command / tagline / description / maturity / accent / capabilities / probe() / run(turn)`，可选 `createHandle()`）以及一个纯解析器函数（如 `createMyCliParser()`）。
2. 解析器只做「一行/一段 CLI 输出 → 调用 `emit.text / thinking / toolStart / toolUpdate / toolEnd / meta` 或 `setHandle`」，不碰 I/O，方便单测。
3. 在 `server/harnesses/index.js` 的 `adapters` 数组注册；如需专属图标，在 `web/src/components/Kernel.tsx` 的 `KERNEL_ICONS` 增加一项（未匹配会回退 `Cpu` 图标）。
4. 在 `tests/parsers.test.js` 为解析器补充用例（建议覆盖：文本增量、思考、工具调用开始/结束、用量、错误与退出码）。
5. 在 `README.md` 的内核支持矩阵与 `docs/DESIGN.md` §5.3 中补充该内核的启动命令、续聊方式与实测状态。

**适配器实现约定**

- 仅通过 `turn.emit` 输出事件；不要直接访问存储或 HTTP。
- 若 CLI 支持调用方预分配会话 ID，实现 `createHandle()`；否则拿到真实会话 ID 后调用 `turn.setHandle(id)`。
- 中止统一处理：监听 `turn.signal`，触发时 `killTree(child)`（Windows 下为 `taskkill /pid <pid> /T /F`，跨平台 spawn 用 `cross-spawn`），并 resolve `{ aborted: true }`。
- 错误要可读：非零退出码、`error` 事件、stderr 尾部都转成中文原因，`RunManager` 会放进助手消息的 `error` 字段并在界面显示错误卡片。
- 探测要真实：`probe()` 必须实际执行 `--version`（或 `login status`）而不是只看文件是否存在；不可用时给出原因文案。

## 代码风格

- 后端：纯 ESM（`"type": "module"`），Node ≥ 20.11 内置能力优先，尽量不新增运行时依赖。
- 前端：TypeScript 严格模式（`tsc -p web/tsconfig.json --noEmit` 必须通过）；状态与事件归约保持为纯函数，便于测试。
- 样式：所有视觉令牌与组件样式集中在 `web/src/styles.css`，优先复用已有 CSS 变量（`--ink-*`、`--line-*`、`--accent` 等），并同时检查桌面与窄屏（≤ 820px）布局。
- 提交信息建议用 `feat:` / `fix:` / `docs:` / `refactor:` / `test:` 前缀（Conventional Commits 风格）。

## 提交 Pull Request 前

- [ ] `npm test` 全部通过（新增内核请附解析器用例）
- [ ] `npm run build` 通过（含类型检查）
- [ ] 如影响界面：在桌面（≥ 1280px）与移动端（390px）各检查一次
- [ ] 如涉及真实内核行为：在 PR 描述中注明内核名称、版本与实测结果；涉及密钥 / 本机路径的内容请先脱敏
- [ ] 文档同步：`README.md`、`docs/DESIGN.md`、`CHANGELOG.md` 按需更新

## 报告问题

提交 Issue 时请尽量附上：操作系统、Node 版本、相关内核及版本（`<cli> --version`）、复现步骤、期望与实际结果、以及可脱敏的日志或截图。安全问题请勿公开提交 Issue，请直接联系维护者。
