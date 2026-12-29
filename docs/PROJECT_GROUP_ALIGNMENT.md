# 项目 / 分组管理：WorkBuddy 功能对齐需求文档

> 版本：v1.3（实施完成 / 阶段收尾 + Worktree 软提醒补齐）· 2026-12-29
> 范围：左侧栏的「分组（项目）→ 任务（会话）」管理能力，含**分组内 `+` 新建会话时的 Worktree 独立工作区选项**
> 目标：**严格复刻 WorkBuddy 的分组管理体验**，把当前 OpenBuddy 的「一目录一项目、只能重命名和移除」升级为与 WorkBuddy 一致的分组模型。
> 本文同时充当验收记录：§10 的勾选只代表**有实测或单测证据**（每条注明方式），未勾选的条目均为
> 「明确不复刻」或「无法对齐」，不再是实现缺口（清单见文末 §10 末尾的小结）。
>
> **v1.1 变更**：决策点 A/B/C/D 已确认（§8）；新增第 6 章 Worktree 完整规格；新增决策点 E；实施计划与验收清单补充 Worktree 条目。
>
> **v1.3 变更**：补齐 **Worktree 数量软提醒**（§6.5）——阈值 25、硬上限 50、每仓库每草稿一次、
> 6 秒自动消失的 warning toast；`/api/worktrees/count` 的 `count` 改为 WorkBuddy 同款口径
> （`git worktree list --porcelain` 的已注册 linked worktree 数，含手工创建的，排除主工作树）。
> 新增 `tests/manual/verify-worktree-warning.mjs`（真实 Chromium + 真 git 仓库，6/6）。
>
> **v1.2 变更（阶段收尾）**：
> 阶段一~四全部实施完毕并做了逐项复核。复核中发现并修复了 5 处缺陷（其中 2 处是
> **文档标了 ✅ 但实现不符**），并把此前只做了单测或根本没验的验收项补齐了实测：
> 1. §4.6 移除分组弹窗缺「同时删除该分组下的所有对话」勾选项（已补，含 §4.6 文案与请求体实测）。
> 2. §4.1 「新建分组」走的是遗留单路径弹窗，不是完整编辑器（已统一走 `GroupEditorModal`，旧弹窗删除）。
> 3. §3.9 搜索高亮把结果行标题转成小写（`MIGRATE` 命中 `Migrate the store` 却显示小写，已修）。
> 4. §3.9 搜索命中折叠分组里的任务时不展开分组（已修，用 `revealTick` 而非监听 id）。
> 5. §3.6 切到手动排序时列表跳变（新增 `freezeGroupOrder`，两条入口都传 `groupOrder`，含破坏性验证）。
> 6. 真实拖拽手势（此前只单测判定函数）补跑 10/10 通过；搜索 / 校验 / 危险操作 / 兼容四节验收项逐项实测。
>
> **验证证据清单**（均为本轮在真实 Chromium 或接口层执行；脚本入库在 `tests/manual/`，用法见该目录 README）：
> - `tests/manual/verify-drag-ui.mjs` — 真实拖拽手势 10/10
> - `tests/manual/verify-search-ui.mjs` — 搜索/校验/危险操作/兼容 22/22
> - `tests/manual/verify-search-keys.mjs` — 搜索键盘与折叠展开 8/8
> - `tests/manual/verify-sort-freeze.mjs` — 切换手动排序不跳变（含破坏性验证）
> - `tests/manual/verify-remove-group.mjs` — 移除分组勾选项与请求体
> - `tests/manual/verify-create-group.mjs` — 新建分组走完整编辑器 7/7
> - `tests/manual/verify-wrapup-ui.mjs` — 结构/归属/上限 9/9
> - `tests/manual/verify-worktree-warning.mjs` — Worktree 软提醒 6/6
> - 自动化测试：`npm test` **213 项**全部通过。
>
> **仍存在的验证缺口（如实记录）**：
> - 逐像素视觉保真（间距、字号、颜色值）未量化，只按规格描述实现。
> - 移动端触摸拖拽不可用（原生 HTML5 DnD 限制），桌面端已覆盖。
> - 搜索的 Ctrl+K 仅验证了 Windows/Linux 的 `Ctrl`，`⌘K`（macOS）按代码同一分支处理，未在 macOS 实机验证。

---

## 0. 调研方法与证据链

本次差距分析不靠截图或记忆推断，而是直接读取本机 WorkBuddy 桌面端（`5.14.1`）的三类一手材料，三者互相校验：

| 证据来源 | 路径 | 用途 |
| --- | --- | --- |
| **数据模型（权威）** | `~/.workbuddy/workbuddy.db` 中 `spaces` / `space_folders` / `space_library_folders` / `sessions` 表的 `CREATE TABLE` DDL 与实际数据 | 确认字段、约束、排序语义、删除语义 |
| **文案与交互词表（权威）** | `app.asar` → `renderer/assets/zh-cn-D4sE33qk.js`（14,565 条键） | 确认每一个菜单项、空状态、错误提示的**确切文案** |
| **行为逻辑** | `app.asar` → `renderer/assets/src-GJTD7FZ0.js`（侧栏控制器）、`slot-CXyQzLy2.js`（分组编辑器 + Worktree 选择器）、`home-Bbg0LEOz.js`（新建任务 + worktree 创建）、`main/server.js`（`TaskListService` + `createWorktreeTaskService`）、`file-path-z1DmwB3h.js`（名称校验） | 确认排序模式、置顶布局、上限常量、校验规则、worktree 命名与回滚 |
| **Worktree 运行时数据** | `~/.workbuddy/app/session/Local Storage/leveldb/*` 中的 `cb:worktree-source-map` | 证实 `worktreePath → sourceCwd` 映射真实存在（§6.3） |

关键常量与结论均可复核：
- 分组关联文件夹上限 = **16**（`spaceEditor.limitReached` 传参 `{max:16}`）
- 分组名称上限 = **32 宽度单位**（ASCII 记 1、CJK 记 2，即最多 16 个汉字或 32 个字符）
- 侧栏快速重命名上限 = **255 字符**，禁用 `\ / : * ? " < > |`，保留名 `con prn aux nul com1-9 lpt1-9`
- 分组/任务列表单页上限 = **100**
- 侧栏布局标识 = `pinnedRecentSpaces`（置顶 → 最近 → 分组）
- 排序模式只有两种：`updatedAt`（默认）与 `manual`
- Worktree 软提醒阈值 = **25**，硬上限 = **50**（`OB=50`）
- Worktree 根目录默认 = `~/WorkBuddy/Worktrees`，目录 `/<仓库名>/<分支slug>-<8位hex>`，分支 `workbuddy/<dirName>`

---

## 1. 结论摘要：差距总览

> **调研边界说明**：以下结论来自对 `workbuddy.db` DDL 与实际数据、`zh-cn` 语言包词表、以及渲染/主进程 bundle 逻辑的静态分析。**未做**逐像素的视觉测量（间距、字号、颜色值），也未做交互录制。因此本文对「有哪些行为、文案是什么、规则是什么」是可信的；对「精确到 px 的视觉还原」只给出方向性描述，实施时需以实机截图为准逐个校准。

### 1.1 一句话结论

OpenBuddy 现在实现的是「**项目 = 一个本地目录，会话挂在其下**」，只有增、删、改名、复制路径 4 个动作；WorkBuddy 实现的是「**分组 = 一个可命名的任务容器，绑定 1~16 个本地文件夹**」，围绕它有一整套组织能力（置顶、手动排序、未归组收件箱、搜索、筛选、批量、拖拽、归档、文件夹失效检测）。

差距不是「少几个按钮」，而是**缺少三层结构**：置顶层、未归组层（最近）、分组层。

### 1.2 差距矩阵

等级：`P0` = 不做就等于没对齐；`P1` = 明显影响日常使用；`P2` = 有则更好。

| # | 维度 | WorkBuddy 行为 | OpenBuddy 现状 | 等级 |
| --- | --- | --- | --- | --- |
| 1 | 列表结构 | 三个分区：**置顶** → **最近** → **分组**（`layout: pinnedRecentSpaces`） | 只有一个扁平「项目」分区，按 `createdAt` 倒序 | **P0** |
| 2 | 未归组任务 | 「最近」分区收纳所有**未加入分组、未置顶**的任务 | 不存在。会话必须属于某个项目，无法脱离 | **P0** |
| 3 | 分组绑定文件夹 | 1 个分组可关联 **1~16** 个文件夹，可指定「主要文件夹」 | 项目 = 恰好 1 个目录，无多文件夹概念，无主要概念 | **P0** |
| 4 | 置顶 | 任务和分组都可置顶；置顶区是**混合有序列表**，可拖拽调序；空区提示「拖到此处置顶」 | 无 | **P0** |
| 5 | 分组排序 | 两种模式：`更新时间排序`（默认）/ `手动排序`（可拖拽）；切换有引导气泡 | 硬编码 `createdAt` 倒序 | **P0** |
| 6 | 分组编辑器 | 新建/编辑弹窗：名称 + 关联文件夹列表（增删、设为主要、失效标记）+ 说明文案 | 只有「新建项目」：名称 + 单个路径输入框 | **P0** |
| 7 | 分组右键菜单 | `编辑分组` / `在 CodeBuddy 打开` / `移除分组` | `重命名项目` / `复制路径` / `移除项目` | **P1** |
| 8 | 移除分组语义 | **保留**分组内任务（仅解除归属），可勾选「同时删除该分组下的所有对话」 | 无条件级联删除该项目下所有会话 | **P0** |
| 9 | 重命名语义 | 弹窗副标题明示「仅修改显示名称，不会改变实际文件夹路径」 | 只改 `name`，语义碰巧一致但无提示 | **P2** |
| 10 | 新建分组 | 命名后**在本机自动创建同名文件夹**（默认工作空间根目录下） | 目录不存在时自动创建（语义接近但要显式填路径） | **P1** |
| 11 | 任务移到分组 | 任务右键 `移动到分组` → 分组选择器（含 `保存到新分组`、`不选择分组`） | 无。会话 `projectId` 不可变 | **P0** |
| 12 | 拖拽 | 任务拖入分组 / 拖出分组 / 拖到置顶 / 分组之间拖拽调序；有插入位置指示线 | 无 | **P1** |
| 13 | 单元格展开 | 分组默认只显示前 N 条，底部「显示更多」 | 全部渲染 | **P1** |
| 14 | 折叠 | 分组可折叠；分组头右键 `折叠所有分组 / 展开所有分组` | 每个项目可折叠，但**无全部折叠**，且无右键菜单 | **P1** |
| 15 | 搜索 | 顶部搜索任务：结果计数、上下切换、Enter 打开、Esc 关闭 | 无 | **P1** |
| 16 | 筛选 | 状态（进行中/待处理/已完成/失败/规划中/已归档）+ 时间（今天/昨天/近 7 天/近 30 天/自定义） | 无 | **P2** |
| 17 | 批量操作 | 全选 / 已选 N 项 / 批量归档 / 批量删除 / 进度条 / 可中止 | 无 | **P2** |
| 18 | 归档 | 任务可归档，归档后从列表移除，在「设置 → 数据管理 → 已归档的任务」恢复 | 无 | **P2** |
| 19 | 会话状态标识 | 运行中/失败/待确认/未读 分组头上的状态小旗标 | 有运行中转圈 + 内核色点，无失败/未读聚合标识 | **P2** |
| 20 | 悬停卡 | 悬停任务显示：更新于 X、所属分组、代码开发/日常办公、本地电脑/云电脑 | 只有原生 `title` | **P2** |
| 21 | 文件夹失效检测 | 点击分组内「新建任务」时校验文件夹存在，缺失提示「文件夹不存在，可能已被重命名或删除」 | 无（后端 `projectRoot()` 抛 404，但只在调用右侧面板时才暴露） | **P1** |
| 22 | 空状态 | `暂无任务` + `点击上方按钮开始新任务` | 有一致的空状态 | ✅ 已对齐 |
| 23 | 折叠状态持久化 | 不持久化（仅会话内） | 不持久化 | ✅ 已对齐 |
| 24 | 分组名称校验 | 完整编辑器：32 宽度单位 + 区分大小写去重；快速重命名：255 字符 + 非法字符 + 保留名 + 同级重名 | 空值校验 + 60 字符截断 + 同目录去重 | **P1** |
| 25 | 任务数量显示 | 分组行显示任务总数（不受展开条数影响） | 显示会话数 | ✅ 基本对齐 |
| 26 | 会话数量上限 | 有上限提示「会话数量已达上限」，引导归档或删除 | 无 | **P2**（注意：WorkBuddy 只发布了弹窗，无触发点与上限值，见 §3.15） |
| 27 | **Worktree：随任务创建** | 分组点 `+` 后，输入框工具栏可开「本次使用 Worktree」，选基线分支，发送时创建独立工作区；失败自动回退为普通任务 | 无。会话 `cwd` 恒等于项目目录 | **P0** |
| 28 | **Worktree：命名规则** | 目录 `<分支slug>-<8位hex>`，分支 `workbuddy/<dirName>`，根目录 `~/WorkBuddy/Worktrees/<仓库名>/` | 无 | **P0** |
| 29 | **Worktree：任务归属** | worktree 任务通过 `sourceCwd` 映射仍归原分组，不掉进「最近」 | 无 | **P0** |
| 30 | **Worktree：删除确认** | 三层确认（普通/ worktree / worktree+清理），默认**不**删文件与分支，有未提交改动时红字警告 | 无 | **P0** |
| 31 | **Worktree：上限** | 25 软提醒 + 50 硬上限，达上限禁用开关与发送 | 无 | **P1** |
| 32 | Worktree：批量清理向导 / 分支切换 dirty 三选一 | 按天数或全部清理、风险明细、强制删除；切换分支时提交/暂存/丢弃 | 无 | **P2**（本次不做，见 §6.8） |

### 1.3 已经对齐、不要改坏的部分

以下行为当前已经与 WorkBuddy 一致，改造时必须保留：

- 分组行的折叠箭头 + 彩色文件夹图标 + 名称 + 计数 + `+` 新建 + `…` 更多 的**行结构与信息位**。
- 折叠状态**不跨会话持久化**。
- 「点击 `+` 进入草稿，首次发送才落盘」——WorkBuddy 同样是先建空任务再发消息，OpenBuddy 的草稿策略更干净，不应为了对齐而退化。
- 空状态层级（标题 + 描述 + 行动按钮）。

---

## 2. 目标模型

### 2.1 术语映射

对齐后 **弃用「项目」这个词**，统一叫「**分组**」，避免与 WorkBuddy 的「项目（团队协作）」概念撞车。

| WorkBuddy | OpenBuddy 目标 | 说明 |
| --- | --- | --- |
| `spaces`（分组） | `Project` 改造为 `Group` | 保留现有 ID 前缀语义，字段扩展 |
| `space_folders`（关联文件夹） | `GroupFolder[]` | 新增；`Project.path` 降级为「主要文件夹」 |
| 任务 / Task / 会话 | `Session` | 保持不变，`projectId` 允许为 `null` |
| 置顶 / pinned | `pinned` + `pinOrder` | 新增 |
| 最近 / 未归组 | `session.projectId === null` | 新增状态 |
| 已归档 | `archivedAt` | 新增（P2） |
| 工作空间根目录 | `workspaceRoot` | 复用现有 `AppInfo.workspaceRoot` |

### 2.2 数据模型（对齐后）

```jsonc
{
  "version": 2,
  "settings": {
    "defaultHarnessId": "omp",
    "sidebar": {
      "groupSortMode": "updatedAt",      // updatedAt | manual，默认 updatedAt
      "hideOtherSectionsInRecent": true, // 对齐 WorkBuddy 默认值
      // 只存可重排的两个分区；`pinned` 由 normalizeSidebar 每次强制前置（§3.14）
      "sectionOrder": ["pinned", "recent", "groups"]
    }
  },

  "projects": [
    {
      "id": "prj_562e2b464646",
      "name": "openbuddy",              // 显示名，最长 32 宽度单位
      "path": "D:\\Repo\\openbuddy",     // = primaryFolderPath，保留兼容
      "folders": [                       // 新增：1~16 个关联文件夹，有序
        { "path": "D:\\Repo\\openbuddy", "primary": true, "displayName": null },
        { "path": "D:\\Repo\\openbuddy-docs", "primary": false, "displayName": null }
      ],
      "pinned": false,                    // 新增
      "pinOrder": null,                   // 新增：置顶区内的序号，非置顶为 null
      "sortOrder": 0,                     // 新增：手动排序模式下的分组序号
      "sourceKind": "user",               // user | seed（seed = 自动迁移产生）
      "createdAt": "…",
      "updatedAt": "…"
    }
  ],

  "sessions": [
    {
      "id": "ses_1df449d017fa",
      "projectId": "prj_562e2b464646",    // ★ 允许为 null（未归组，出现在「最近」）
      "title": "…",
      "cwd": "D:\\Repo\\openbuddy",        // 内核进程实际工作目录；有 worktree 时为 worktree 路径
      "worktree": null,                   // 新增：worktree 任务才有；见 §7.4
      "pinned": false,                    // 新增
      "pinOrder": null,                   // 新增
      "archivedAt": null,                 // 新增（P2）
      "createdAt": "…",
      "updatedAt": "…",
      "messages": []
    }
  ]
}
```

`worktree` 非空时的形状：

```jsonc
"worktree": {
  "sourceCwd": "D:\\Repo\\openbuddy",                       // 归组依据，不随任务移动改变
  "worktreePath": "C:/Users/garen/WorkBuddy/Worktrees/openbuddy/main-05fbc2c2",
  "taskBranch": "workbuddy/main-05fbc2c2",
  "baseBranch": "main"
}
```

**关键约束**

1. `folders` 至少 1 项；`primary: true` 恰好 1 项。`path` 字段与主要文件夹的 `path` 始终同步（用于右侧工作台、git 变更、产物列表等所有已有接口）。
2. 关联文件夹**去重**：同一分组内不允许同一路径出现两次（对齐 WorkBuddy `space_folders` 的 `PRIMARY KEY (space_id, path)`）。
3. 跨分组允许同一文件夹（WorkBuddy 允许，`space_folders` 主键只约束单分组内）。
4. 会话归属**二选一**：要么属于某个分组，要么 `projectId = null`。不存在「属于多个分组」。
5. 置顶顺序用**独立字段 `pinOrder`** 承载，不掺杂 `sortOrder`，因为 WorkBuddy 的置顶区是**任务与分组的混合有序列表**（`pinnedLayoutItemKey = kind:id`）。B1 已确认，采用任务+分组混合置顶。
6. `worktree` 非空时，`cwd === worktree.worktreePath`；归组与「所属分组」展示一律以 `worktree.sourceCwd` 为准（§6.3）。

### 2.3 迁移（v1 → v2）

必须**无损、可回滚、幂等**：

1. 每个 `Project` → `folders = [{ path: project.path, primary: true }]`，`pinned = false`，`sortOrder = 按当前 createdAt 倒序生成的连续整数`（保证升级后视觉顺序与升级前完全一致）。
2. 每个 `Session.projectId` 保持不变 → **升级后没有任何会话进入「最近」**，用户不会看到列表"突然空了"。
3. `settings.sidebar` 写入默认值：`groupSortMode: 'updatedAt'`、`hideOtherSectionsInRecent: true`。
4. 迁移写盘前先 `copy openbuddy.json → openbuddy.json.v1-backup-<ts>`，失败则整体放弃迁移并继续以 v1 只读方式运行（不让用户丢数据）。
5. 迁移只跑一次：`version: 2` 即为完成标记。

**已实现的补充规则**（`server/schema.js` / `server/store.js`，超出原方案的三条必要细化）：

| 规则 | 原因 |
| --- | --- |
| 已有显式 `sortOrder` 时**保留原值**，只有 v1 记录才从 `createdAt` 重建顺序 | 否则每次加载都会把手动排序抹平（v2→v2 也必须幂等） |
| `projectId` 指向**已不存在的分组**时置为 `null`，任务进入「最近」 | 悬空引用会让会话在所有分区都不可见，等于隐形丢数据 |
| `cwd` 从所属分组的主要文件夹**回填** | 未归组任务需要独立工作目录才能继续运行（见 §7.2 与 `resolveSessionCwd`） |
| 迁移写盘失败时进入**只读模式**（内存用 v2，磁盘保持 v1） | 比"回退 v1 运行"更简单，且绝不会覆盖用户原文件 |

> 关于 `version` 缺失的历史文件：`version` 不等于 `2` 一律视为需要迁移，因此早期无版本号的文件也会被正确升级。

---

## 3. 交互规格：左侧栏

### 3.1 整体结构（自上而下）

```
┌─────────────────────────────────┐
│ ◆ OpenBuddy            v0.2.0   │  品牌区
│   本地 Agent 工作台              │
├─────────────────────────────────┤
│  ＋ 新建分组                     │  主行动按钮
│  🔍 搜索任务…                    │  搜索（P1）
├─────────────────────────────────┤
│  置顶                       + ˅ │  分区头（可折叠、可右键）
│   📌 会话标题 A                  │   任务行
│   📌 📁 分组 X          3       │   分组行（在置顶区内同样可展开）
│   （空时）拖到此处置顶            │   ← 空态提示
├─────────────────────────────────┤
│  最近                   筛选 ˅  │  未归组收件箱
│   ● 会话标题 B          OMP      │
│   ● 会话标题 C          DEMO     │
│   （空时）暂无任务                │
├─────────────────────────────────┤
│  分组                    ⚙ ˅    │  分组区
│   ⌄ 📁 openbuddy    4   ＋ …    │   分组行
│      ● 会话标题 D       OMP      │
│      ● 会话标题 E       DEMO     │
│      显示更多                     │   ← 超出 N 条
│   ⌄ 📁 quote_server 3   ＋ …    │
│   （空时）分组已折叠提示          │
├─────────────────────────────────┤
│ ● 4 个内核就绪               ⚙  │  现有底部
└─────────────────────────────────┘
```

**分区顺序**：`置顶` → `最近` → `分组`。`置顶` 固定在顶部、不可拖动；`最近` 与 `分组` 可拖动分区头互换
（WorkBuddy 的 `sectionOrder` 只包含 `tasks` / `space` 两项，`pinned` 不在其中，详见 §3.14）。

### 3.2 分区头规格

| 项 | 规格 |
| --- | --- |
| 高度 | 与现有 `sidebar-section-head` 一致（28px 量级） |
| 内容 | 折叠箭头（hover 时显示，可点）+ 标题文字 + 右侧操作槽（hover 或分区折叠时显示） |
| 标题 | `置顶` / `最近` / `分组`（12px / 600 字重） |
| 计数 | 分区标题后显示计数，**折叠时也显示** |
| 「最近」额外操作 | 筛选按钮（P2）；开关「隐藏其他分区的任务」（见 3.4） |
| 「分组」额外操作 | `+ 新建分组`、`⚙ 分组排序`、`折叠所有 / 展开所有` |
| 右键分区头 | 菜单：`新建分组` / `折叠所有分组` / `展开所有分组` / `分组排序` |
| 空态 | 置顶区：`拖到此处置顶`（灰字、不可点）；最近区：`暂无任务`；分组区：`暂无任务` + `点击上方按钮开始新任务` |
| 折叠动画 | 高度过渡 200ms，`prefers-reduced-motion` 下取消 |

### 3.3 分组行规格

一行三段：`折叠箭头 | 文件夹图标 + 名称 + 计数 | 操作区`。

| 元素 | 规格 |
| --- | --- |
| 折叠箭头 | 14px，展开时朝下、折叠时朝右，`transition: transform .2s` |
| 文件夹图标 | 16px，底色取 `projectColor(project.id)`（保留现有算法），图标白色 |
| 名称 | 单行省略；`text-overflow: ellipsis`；hover 显示完整名 |
| 计数 | 该分组下**全部未归档任务数**（不是可见条数），灰色小字，位于名称右侧 |
| `+` 按钮 | 17px；点击 = 在该分组新建任务（进入草稿，展开该分组） |
| `…` 按钮 | 16px；点击打开分组菜单 |
| hover 态 | 整行背景 `--bg-hover`；`+` 与 `…` 由透明度 0 → 1 淡入（150ms） |
| 当前分组 | 若当前打开的会话属于该分组，行保持选中背景 |
| 拖拽把手 | 整行可拖；拖动时 `opacity: .4`、`transform: scale(.98)`；插入位置用 2px 高亮线（上/下） |

### 3.4 分组菜单（`…`）

严格复刻 WorkBuddy `spaceMenu` 三项 + OpenBuddy 已有能力，顺序与分组：

| 顺序 | 菜单项 | 行为 |
| --- | --- | --- |
| 1 | `新建任务` | 同 `+` |
| 2 | `编辑分组` | 打开分组编辑器（§4） |
| 3 | `重命名` | 打开快速重命名弹窗（§4.3） |
| 4 | `打开文件夹` | 在系统文件管理器中打开主要文件夹；目录不存在则 toast「文件夹不存在，可能已被重命名或删除」 |
| 5 | `复制路径` | 复制主要文件夹路径（保留现有能力） |
| — | 分隔线 | |
| 6 | `置顶` / `取消置顶` | 切换 `pinned`，写入/清除 `pinOrder` |
| 7 | `移动到分组` | 打开分组选择器，把**整个分组**？→ **不做**。WorkBuddy 分组不能互相嵌套，此处不提供 |
| — | 分隔线 | |
| 8 | `移除分组` | 见 §4.6 |

> 「在 CodeBuddy 打开」是 WorkBuddy 独有能力（唤起自家 IDE），OpenBuddy 不做，用「打开文件夹」替代，避免死链。

### 3.5 任务行规格

保留现有结构（状态点/转圈 + 标题 + 内核短码 + 删除），补齐：

| 元素 | 规格 |
| --- | --- |
| 状态点 | 空闲 = 内核 `accent` 色 6px 圆点；运行中 = 转圈图标 |
| 标题 | 单行省略；未命名显示 `未命名` |
| 内核短码 | `OMP / CC / OC / CX / DEMO`，12px，灰色，仅在非运行态显示 |
| Worktree 标识 | 若该任务的 `cwd` 是 worktree（有 `sourceCwd`），标题后显示分支芯片 `workbuddy/xxx`，点击可复制分支名（见 §6） |
| 置顶标识 | 置顶区内若有任务，行前显示 📌 |
| 删除 | 悬停/选中显示；点击打开确认（Worktree 任务需额外确认，见 §6.6） |
| 右键菜单 | `重命名` / `移动到分组` / `置顶` / `复制路径` / `复制 Worktree 分支名`（仅 worktree 任务）/ `打开工作目录` / `删除任务` |
| 拖拽 | 可拖入任意分组（成为该分组任务）、拖到「最近」（取消归属）、拖到「置顶」（置顶） |
| 悬停卡（P2） | 延迟 400ms 显示：`更新于 X` / `所属分组：Y` / 工作目录（worktree 任务显示 worktree 路径而非源目录） |

### 3.6 排序规则（必须逐条对齐）

**分组排序**（`groupSortMode`）

```
updatedAt 模式（默认）：
  compare by lastActivityAt DESC
  相等时 → id ASC（保证稳定）

manual 模式：
  两边 sortOrder 均非 null → sortOrder ASC，相等时回退 lastActivityAt DESC
  一边为 null、一边非 null → null 的排后面
```

> 注意：`updatedAt` 用的**不是 `updatedAt` 字段，而是 `lastActivityAt`**（组内最新任务的活动时间）。WorkBuddy 明确如此（`compareActivity`）。OpenBuddy 需要为分组维护 `lastActivityAt`，不能复用 `project.updatedAt`（后者会被"改名"这类元数据操作刷新）。

**任务排序**：`updatedAt` DESC，相等时 id ASC。

**分区内任务与分组的混合顺序**：仅「置顶」区存在混合；顺序完全由 `pinOrder` 决定，与类型无关。

**手动排序模式的切换体验**（WorkBuddy 有引导，必须复刻）

- 用户尝试拖拽分组但当前是 `updatedAt` 模式时，**不执行拖拽**，弹出引导气泡：
  - 标题：`想拖动分组调整顺序？`
  - 描述：`当前按更新时间排序。切换为"手动排序"后，即可拖动分组调整顺序。`
  - 操作：`切换为手动排序` / 关闭
  - 同一用户只提示一次（按 `groupSortScope` 记忆）
- 切到 `manual` 后，`分组排序` 菜单里选中项变为 `手动排序`，并显示说明 `保持自定义顺序，可拖拽调序`。
  - ⚠️ 实现差异：**「只提示一次」未复刻**。每次拒绝拖拽都会提示。理由：OpenBuddy 没有
    `groupSortScope` 这套多用户作用域，而「只提示一次」意味着用户第二次想拖动时得不到任何
    反馈——那读起来更像功能坏了。宁可多提示一次，也不做只提示一次的记忆。

**切换模式时列表不能跳（v1.2 补齐，两处入口都要管）**

两种模式读的是**不同字段**：`updatedAt` 按 `lastActivityAt` 排，`manual` 按 `sortOrder` 排。
直接翻模式下，`sortOrder` 还停在 v2 迁移算出来的老值，于是整个列表会跳一次——

- 菜单路径（`handleSetGroupSortMode`）与引导气泡路径（`applySortGuide`）**都必须**把
  当前渲染顺序一起发给服务端（`api.updateSettings({ sidebar, groupOrder })`）；
  只有客户端知道它现在渲染的是什么顺序，服务端推不出来。
- 服务端 `store.freezeGroupOrder(visibleIds)` 把该顺序写进 `sortOrder`：先按客户端给的顺序，
  未提及的分组按原有手动顺序跟在后面（不丢、不重复）。
- 冻结会改写每个分组的 `sortOrder`，所以响应与 `settings:updated` 事件都**带上 `projects`**，
  否则客户端留着旧值，下次渲染又按旧值排一遍。
- 实测（`tests/manual/verify-sort-freeze.mjs`，fixture 故意让 `sortOrder` 与活动顺序**完全相反**）：
  菜单切换前后都是 `最新组/中间组/最旧组`，持久化为 `0/1/2`，刷新后不变；
  引导气泡路径（独立重置 fixture 后单独跑）同样 `jumped: false`。
  **破坏性验证**：删掉引导气泡路径的 `groupOrder` 后列表直接反转成 `最旧组/中间组/最新组`
  （`jumped: true`），说明这个检查不是空跑。

> 注意：这里说的「冻结」只在**进入** manual 模式时发生，`updatedAt` 模式下 `sortOrder` 不参与
> 渲染，所以不需要反向冻结。

**拖拽判定表（实现契约，`web/src/sidebar-drag.ts`）**

拖拽的难点不在拖，而在「拖到某处到底意味着什么」。以下每条都是刻意的决定，改动前请先看理由。

| 拖动项 | 落点 | 结果 | 理由 |
| --- | --- | --- | --- |
| 任务 | 分组主体 / 分组行（含折叠态） | 加入该分组 | 折叠的分组不渲染主体，所以行本身也必须接收，否则拖到折叠分组上毫无反应 |
| 任务 | 分组的上/下边缘 | **也**是加入该分组 | 任务恒按活动时间排序，组内没有可插入的位置，画插入线会骗人 |
| 任务 | 「最近」任意位置（含某条任务行上） | 脱离分组（`projectId = null`） | 「最近」只有「取消归属」一个动作，所以整区都是落点 |
| 任务 | 「置顶」区空白 / 标题 | 置顶，追加到末尾 | — |
| 任务 | 置顶区的某个条目 | 置顶并插入该条目前后 | 未置顶时等价于「插入到该位置」 |
| 分组 | 分组的上/下边缘（`manual` 模式） | 调序 | — |
| 分组 | 分组的上/下边缘（`updatedAt` 模式） | **拒绝** + 引导气泡 | 静默无反应会被当成 bug |
| 分组 | 分组主体 | 无操作 | 分组不能嵌套 |
| 分组 | 「最近」 | 无操作 | 分组不存在「未归组」状态 |
| 分组 | 「置顶」区 | 置顶 | — |
| 任意 | 已置顶项落在置顶区 | 调序 | — |
| 任意 | 原位置（位置未变） | 无操作 | 否则会写一次库、刷新 `lastActivityAt`，列表自己跳一下 |

另外两点实现约束：

- **分组丢到分组之间的空隙不做任何事。** 「分组」分区整体不是落点；只有分组行的上下边缘才是。
  否则那条缝会被误判成「置顶」。
- **插入边必须从 drop 事件本身算。** 读 React state 会用到上一行的 `dragover`
  结果，落点会偏一条。实现里所有 `onDrop` 都用 `edgePosition(event.currentTarget.getBoundingClientRect(), event.clientY)` 现算。

**分组排序菜单**

| 项 | 说明文案 |
| --- | --- |
| `更新时间排序` | `按组内任务最新更新时间自动排序，不支持拖拽调序` |
| `手动排序` | `保持自定义顺序，可拖拽调序` |

### 3.7 「最近」分区的语义（最容易做错的地方）

WorkBuddy 的「最近」**不是**「全部任务」，而是「未归组的收件箱」。规则：

```
最近 = 所有满足以下条件的任务：
        projectId === null
        && pinned === false
        && archivedAt === null
```

并且有一个默认**开启**的开关 `hideOtherSectionsInRecent`：

- 开启（默认）：已加入分组的任务、已置顶的任务**不出现**在「最近」。
- 关闭：所有任务都出现在「最近」，已归组/置顶的任务会**重复出现**在两个分区。
- 开关文案：
  - 名称：`隐藏其他分区的任务`
  - 说明：`开启后，已加入分组的任务和置顶任务不再出现在「最近」中`

**推论（必须在文档里写清，避免实现时扯皮）**：一条任务从「最近」拖进分组后，它会**从「最近」消失**，只在分组里出现。用户如果"找不到"某条任务，需要靠搜索或「关闭隐藏」找回。这是对齐 WorkBuddy 的既定行为，不做特殊处理。

**置顶区与分组区必然重复，这是设计而非 bug**：置顶是一个**快捷入口**，不是第三份归属。因此：

| 现象 | 是否符合预期 |
| --- | --- |
| 置顶的任务同时出现在「置顶」和它所属分组里 | ✅ 是。`hideOtherSectionsInRecent` 只约束「最近」，不约束分组区 |
| 置顶的分组同时出现在「置顶」和「分组」里 | ✅ 是 |
| 置顶区里的分组行**不展开任务列表** | ✅ 是。展开会让同一任务在一个滚动区里出现两次；点击该行应滚动到分组区里的真实位置 |
| 取消置顶后条目从置顶区消失，分组区里的那份不受影响 | ✅ 是 |

> 实现对应：`web/src/components/Sidebar.tsx` 的 `inPinned` 分支（分组行在置顶区固定为单行）；纯函数在 `web/src/sidebar-sections.ts` 的 `listPinned` / `listRecent`。

### 3.8 单元格展开（显示更多）

- 分组默认显示前 **N** 条任务（默认 `N = 5`；WorkBuddy 的确切默认值未在 bundle 中直接读到，此处按侧栏 296px 宽度与单行 32px 的视觉密度取值，实施时以实机为准；决策点 C 已确认 N=5，见 §8）。
- 超出时分组底部出现 `显示更多` 按钮：左缩进（与任务标题对齐）、12px、600 字重、灰色、hover 变深。
- 点击一次增加 N 条；全部展开后按钮消失。
- 「最近」分区同理，另有独立的 `更多置顶` / `收起置顶` 控制置顶区。
- 分组头计数始终显示**总数**，与展开条数无关。

### 3.9 搜索任务

**形态：弹窗，不是列表内过滤。** 这是本节的唯一重要决定。

WorkBuddy 侧栏顶栏的搜索按钮**不**就地过滤列表，而是打开全局搜索弹窗（`GlobalSearchModal`，
尺寸 `min(800px, 100vw-48px)` × `min(640px, 100vh-96px)`，`Ctrl+K` / `⌘K` 唤起）。照此复刻的原因不是
「它这么做所以抄」，而是就地过滤有一个真实缺陷：**折叠分组里的任务搜不到**（它压根没渲染）。
搜索结果必须能跨折叠状态命中并直接打开，这只能靠弹窗。

| 元素 | 规格 |
| --- | --- |
| 入口 | 侧栏「新建分组」下方的搜索按钮（`搜索任务` + `Ctrl K` 角标）；全局 `Ctrl+K` / `⌘K` |
| 快捷键守卫 | 焦点在 `input` / `textarea` / `contentEditable` 时**不拦截** `Ctrl+K`——在输入框里按 `Ctrl+K` 不是搜索请求，劫持会打断正在写的消息 |
| 输入框 | 打开即聚焦；右侧有内容时显示清空按钮，为空时显示 `Esc` 角标 |
| 空查询 | 显示 `最近任务`（按活动时间倒序），使弹窗同时充当快速切换器，且永不为空白 |
| 结果行 | 状态点/转圈 + 标题（命中词 `<mark>` 高亮）+ 所属分组名 + 内核短码 + 置顶标识 |
| 未归组 | 分组位显示斜体 `最近` |
| 结果计数 | `搜索到 {count} 个任务`；超过 50 条时追加 `仅显示前 50 个` |
| 键盘 | `↑`/`↓` 循环切换（到底部回顶部）、`Enter` 打开、`Esc` 关闭 |
| 打开行为 | 关闭弹窗 → 切入该任务 → 若其分组折叠则展开并滚动到可见 |

**匹配规则**（`web/src/sidebar-search.ts`，全部有单测覆盖）

| 规则 | 说明 | 为什么 |
| --- | --- | --- |
| 只匹配**标题** | 不搜索 `messages[]` 正文 | 正文按会话存储、体量常达数十 KB，每次击键全扫会卡；且命中后标题看不出为什么匹配，用户无法判断 |
| 大小写不敏感 | 折叠后比较（`lower()`），但**渲染保留原文大小写** | 大小写只影响比较，不该改写标题 |
| 多词 AND，不计顺序 | 空白切词，全部命中才算 | `迁移 备份` 应能命中 `迁移脚本与备份策略`，且词序无关 |
| **命中位置优先** | 匹配越靠前排名越高，再按活动时间 | 否则搜 `aaa` 会返回最新的任务，而不是名字就叫 `aaa` 的那个 |
| 置顶**不**加权 | 置顶是组织行为，不是相关度信号 | 加权会悄悄改变结果顺序，用户无法预期 |
| 用 `indexOf` 而非 `RegExp` | 词按字面匹配 | 标题含 `(a+b)` `[x]` `*y*` 时正则方案会抛错或误匹配 |

> **v1.2 修复：结果行标题被转成小写**。首版高亮组件用 `normalize(text)`（含 `toLowerCase()`）
> 渲染标题，于是搜 `MIGRATE` 命中 `Migrate the store` 时，结果行显示成 `migrate the store` ——
> 匹配对了，但标题被悄悄改写，用户看到的不再是任务真实名字。
> 现在拆成两个函数：`collapse(text)`（只折叠空白、保留大小写，用于渲染与范围索引）与
> `lower(text)`（仅用于比较）；`highlightRanges()` 在折叠大小写会改变长度时（如 `İ`）返回空
> 范围而不是高亮错位。回归测试：`tests/sidebar.search.test.js` 的两条新用例。

**不复刻的部分**：WorkBuddy 的全局搜索还匹配**分组**、**资料库节点**、**URL**，并有 `project` / `library`
等结果类型分栏。本次只做任务，理由见 §11。

### 3.10 筛选任务（状态 + 时间）

**形态：侧栏顶栏的漏斗按钮 → 就地弹出面板，就地过滤列表。** 和搜索相反——筛选是「持续的文件管理器
模式」，不是一次性跳转，所以它必须就地生效，并能从按钮上的小圆点看出「列表被裁剪过」。

调研来源（`renderer/assets/src-GJTD7FZ0.js`：`TaskFilterMenu` / `getFilterState` /
`matchesConversationFilters` / `statusFilterBuckets`，配合 `zh-cn` 字典的 `filter.*` 键）：

| 元素 | 规格（逐条对齐 WorkBuddy） |
| --- | --- |
| 入口 | 侧栏顶栏漏斗按钮（与搜索并排）；`aria-label` = `筛选` |
| 已生效指示 | 任一条件生效时，按钮右上角显示 `task-filter-trigger__dot` 小圆点 |
| 面板结构 | `筛选状态` 分段 → 6 个选项 → 分隔线 → `筛选时间` 分段 → 4 个选项 → 分隔线 → `重置筛选条件` |
| 状态选项 | `全部状态` / `进行中` / `已完成` / `失败` / `待处理` / `规划中`（`value` 依次 `null`/`working`/`completed`/`failed`/`pending`/`planning`） |
| 时间选项 | `全部时间` / `今天` / `最近 7 天` / `最近 30 天`（`value` 依次 `null`/`Today`/`Last 7 days`/`Last 30 days`） |
| **状态：单选** | 点未选中的项 = 只选它；点已选中的项 = 回到「全部状态」。**不做多选**（压缩源码里 `sessionStatus` 虽是数组，但 `handleStatusSelect` 用 `[i]` 整体替换，不是累加） |
| **时间：单选且可取消** | 点已选中的项 = 取消（`date:f===i?null:i`） |
| 重置 | 仅当有条件生效时可点（`hasFilter`）；点击后两个条件都清空 |
| 空结果 | 分区内显示 `没有匹配的任务`（`conversation.section.noFilterResult`） |
| 关闭 | 点面板外部 / `Esc` |

**判定规则**（`web/src/sidebar-filter.ts`，全部有单测覆盖）

| 规则 | 说明 | 为什么 |
| --- | --- | --- |
| 状态归一化 | `terminated` / `error` → `failed` | 内核异常终止在用户眼里就是「失败」，不该自成一类 |
| **进行中是一个家族** | `working` / `planning` / `running` / `connecting` 互认：选「进行中」能命中 `running`、`connecting` 的任务 | 否则「进行中」会漏掉正在跑的任务——这与直觉相反，是这套筛选最隐蔽的坑 |
| 已完成 / 失败 / 待处理 | 精确匹配，不扩张 | — |
| **规划中单列** | `planning` 同时属于 `进行中` 家族与 `规划中` 自己，两者都能选中它 | 压缩源码 `statusFilterBuckets` 就是「本状态 + 进行中家族」两个桶，照此保留 |
| 时间字段 | 用**最后活动时间**（`lastActivityAt ?? updatedAt`） | WorkBuddy 用的 `conversation.timestamp` 即列表排序用的同一个时间；用 `createdAt` 会让「今天」筛出上周创建、今天刚聊过的任务之外的东西，与排序口径打架 |
| `今天` | 本地时区当日 `00:00:00` 起 | 按本地日界，不按 UTC——否则中国用户凌晨 0–8 点的任务会算成昨天 |
| `最近 7 / 30 天` | `now - 7 / 30 × 86400000`（滑动窗口，**不是**从今天零点起算） | 与源码一致；从零点起算会少算近一天的窗口 |
| 无活动时间 | 视为 `0`（必定被时间条件排除） | 没有时间的任务无法判断是否「今天」，排除比误留更安全 |

**状态来源**：OpenBuddy 的 `Session` 目前没有 `status` 字段（WorkBuddy 的 `sessions.status` 才是数据源）。
筛选必须先有状态，因此本次同时引入会话状态聚合（见 §2.2 的 `status`）：

```
status ∈ { pending, working, planning, completed, failed }
```

由服务端在会话生命周期上维护：创建即 `pending`；`run:start` → `working`；内核报规划阶段 → `planning`；
正常收尾 → `completed`；异常/被中止 → `failed`。

**「已归档」不进入筛选**：WorkBuddy 的菜单里没有 `已归档` 选项（虽然字典有
`filter.status.archived` 键），归档任务靠 §11 的归档子系统另行处理。本次同样不放进去。

**不复刻的部分**：`自定义范围...`（`filter.date.customRange` 有键但当前版本菜单未提供该项）、
URL 同步筛选（`parseFiltersFromURL` 把 status/date/page 写进地址栏，OpenBuddy 侧栏没有路由）。

---

### 3.11 批量操作（归档 / 删除）

**形态：侧栏顶部「批量操作」按钮 → 任务行变成复选框 → 底部页脚被批量条替换。** 属于模式而非弹层：
选择是持续的、跨分区的，所以必须能一眼看出「我在批量模式里」，也要能随时退出。

调研来源（`renderer/assets/src-GJTD7FZ0.js`：`BatchOperationBar` / `useBatchOperations` /
`runBatchOperation` / `runWithConcurrencyLimit` / `getSelectableState` / `useBatchShortcuts` /
`useExitBatchOnEscape`，配合 `zh-cn` 字典的 `batch.*` 32 个键）。

| 元素 | 规格 |
| --- | --- |
| 入口 | 侧栏顶部按钮（漏斗旁），`aria-pressed` 反映状态；右键任务行进入并预选该行 |
| 任务行 | 变为 `role="checkbox"`，整行可点；行内的移动/置顶/删除按钮隐藏（批量模式下它们没有意义） |
| 不可选行 | `aria-disabled` + `title` = `该任务正在运行中，请结束后再操作`，点击无效 |
| 分组头 | 出现群组全选复选框；本组没有可选任务时不显示 |
| 底部条 | `全选 (n)` + 退出按钮 → `归档` / `删除` 两个等宽按钮 |
| 进度态 | 操作进行中时，两个按钮被 `正在处理，请勿关闭页面（completed/total）` + `取消` 取代 |
| 取消 | 协作式：已开始的继续完成，未开始的跳过（计入 `cancelledIds`，**不算失败**） |
| 退出 | `Esc` 两级：有选择先清空，无选择再退出；`退出批量操作` 按钮直接退出 |
| 确认文案 | 删除：`确认删除 {count} 项任务？`；归档：`确认归档 {count} 项任务？` |
| 结果 toast | 中止 / 全失败 / 部分失败 / 全部成功 四档（见下表） |

**并发上限**（`BATCH_CONCURRENCY`，照抄 WorkBuddy 的 `Dw`）：删除 3、归档 5。

**可选中判定**（`web/src/sidebar-batch.ts`）：

| 规则 | 说明 | 为什么 |
| --- | --- | --- |
| 运行中的任务不可选 | `working` / `planning`，或 `activeRuns[id]` 为真 | 归档或删除正在跑的任务等于丢弃用户刚发起的回合 |
| **`pending` 可选（与 WorkBuddy 有意偏离）** | WorkBuddy 把 `pending` 也当运行中，因为它的 `pending` 是「排队待执行」；OpenBuddy 的 `pending` 是「创建后还没用过」 | 照抄会让**所有新建任务永远无法批量删除**，这是数据模型差异，不是行为差异 |
| 全选的 `allSelected` | 要求**每一行**都可选，不只「所有可选行都已选」 | 列表里有运行中任务时，全选框保持半选态，符合「我选了所有我能选的」 |
| 筛选后的全选 | 只覆盖**当前可见**的行 | 否则会删掉用户看不见的任务 |

**「已归档」必须可逆**。WorkBuddy 归档后在 `设置 · 数据管理 · 归档的任务` 里恢复；OpenBuddy 没有设置页，
因此在侧栏顶部提供「已归档的任务」入口（带数量徽标），支持搜索、恢复、永久删除。
没有这个入口，批量归档就是把任务藏进用户找不到的地方——与删除无法区分，所以它与批量操作同期交付。

**结果文案**：

| 情况 | 文案 | 色调 |
| --- | --- | --- |
| 中止 | `已中止批量{删除/归档}，已{删除/归档} N 项，M 项失败，剩余 K 项已跳过` | info |
| 全失败 | `操作失败，请稍后重试` | error |
| 部分失败 | `已{删除/归档} N 项，M 项失败` | warning |
| 归档全部成功 | `已归档 N 项任务，可在「已归档的任务」中查看或恢复` | success |
| 删除全部成功 | `已删除 N 项任务` | success |

**不复刻的部分**：`暂不支持助理和项目任务归档`（OpenBuddy 没有「助理」「项目任务」这两个类别）、
`定时任务不支持批量操作`（没有定时任务）、跨标签页的选择同步、`window.dispatchEvent` 式的归档变更广播。

---

### 3.12 状态聚合小旗标

**形态：折叠的分组头右侧出现一枚小旗标，一眼回答「这个组需要我吗」。** 展开后旗标消失。

调研来源（`renderer/assets/slot-CXyQzLy2.js`：`computeSectionTaskFlags` / `FlagAccumulator` /
`pickHighestFlag` / `resolveSectionStatusDisplay` / `Hr` / `SectionStatusFlagInner`，文案取自
`conversation.sectionFlag.tooltip.*` 与 `taskStatus.pending.tag`）。

#### 3.12.1 优先级是固定数组，不是「越严重越优先」

`FLAG_PRIORITY = ['pending', 'failed', 'unread', 'working']`，索引最小者胜：

| 组合 | 显示 | 为什么 |
| --- | --- | --- |
| 有 failed + 有 pending | 「待确认」 | 审批请求正在阻塞用户，失败的可以稍后再读 |
| 有 unread + 有 failed | 失败三角 | |
| 有 working + 有 unread | 蓝点 | |

「失败的比待确认更严重」是很自然的直觉，但实现是数组顺序。**照直觉写就会错**。

#### 3.12.2 运行中是并行桶，不是第七种旗标

`FlagAccumulator` 有 `buckets` 和 `workingBuckets` 两套账本，所以一个聚合结果可以同时是
`flag: 'failed'` 且 `hasWorking: true`。这把「主导旗标」和「是否有任务在跑」拆成了两个独立事实——
否则「有一个失败 + 一个在跑」的组只能报告其中一个，另一个就永久不可见。

#### 3.12.3 三个函数的职责，以及我第一版抄错的地方

| 环节 | 真实实现 | 第一版的错误 |
| --- | --- | --- |
| 调用侧 | `statusSlot(key, !expanded, badgeCount > 0)`——第二实参是 **collapsed** | 传了 `hasDot` 的位置 |
| 早返回 | `Hr(key, collapsed, hasDot)`：`if (!collapsed) return` | 以为在 `resolveSectionStatusDisplay` 里 |
| 判定 | `resolveSectionStatusDisplay(aggregate, unifiedBadgeEnabled, hasDot)`——第二实参是 **特性开关** `EnableUnifiedBadge`（默认 `false`） | 当成了 `expanded` |

因为签名读错，第一版把「展开」当成了工作流开关，行为正好相反：**折叠时不显示、展开时才显示**。
首次浏览器验证就暴露了（三个展开的分组头全部带旗标）。修正后三条职责各自独立：

```
statusSlot(key, collapsed, hasDot)
  └─ if (!collapsed) return null          // 展开不画，旗标只是折叠态的摘要
     └─ resolveSectionStatusDisplay(aggregate, unifiedBadge, hasDot)
          ├─ unifiedBadge = false（OpenBuddy 走的路径）
          │    └─ 主导旗标原样返回；working 主导时返回 spinner
          └─ unifiedBadge = true
               └─ 有 dot → 不画；无 dot → spinner；无运行中 → 不画
```

`unifiedBadgeEnabled` 那条分支在 OpenBuddy 里**不会触发**（没有统一徽标系统），但保留下来并加了测试，
这样以后有人对照 WorkBuddy 源码时不会以为漏抄了一个分支。

#### 3.12.4 视觉

| 旗标 | 图形 | 颜色 |
| --- | --- | --- |
| `failed` | 16px 实心三角（`CircleAlert`，`fill: currentColor`） | `--danger` |
| `working` | 14px spinner（`prefers-reduced-motion` 时静止） | `--accent` |
| `unread` | 6px 圆点 | `#3b7dd8` |
| `pending` | 文字「待确认」+ 5px 圆点，药丸底 | `--warn` / `--warn-soft` |

**没有数字徽标。** 第一版我自己加了 `(n)` 计数，但 `SectionStatusFlagInner` 里没有任何计数——
旗标回答的是「需不需要我」，而一个数字会诱使用户去做「还剩 3 个要处理」的心算，折叠列表撑不起这个语义。已删除。

状态挂在 `data-flag` 属性上（与 WorkBuddy 一致），样式用属性选择器，类名不再承载状态。

#### 3.12.5 点击行为

旗标整体是 `role="button" tabIndex={0}`，`Enter` / `Space` 等价于点击。点击做三件事：
展开分组 → 展开预览（越过 `GROUP_PREVIEW_COUNT` 截断）→ 滚动到第一个触发该旗标的任务行。
这样才能兑现 tooltip 承诺的「点击打开」。`event.stopPropagation()` 保证不会同时触发分组头的折叠切换。

#### 3.12.6 `pending` 语义差异（与 WorkBuddy 有意偏离）

这是本项里唯一的主动偏离，也是最容易踩的一处：

| 产品 | `pending` 的含义 |
| --- | --- |
| WorkBuddy | **Agent 被阻塞，等你审批**——所以它排在优先级第一位 |
| OpenBuddy | **创建后从未运行**——`store.js` 创建会话时就写 `status: 'pending'`，只有跑起来才会改 |

直接搬过来，**每一个新建任务的分组都会亮起「待确认」**——最响的假阳性，因为新任务什么都没在要求用户。
OpenBuddy 也没有任何审批流（`web/src` 与 `server` 全局搜 `待确认` / `awaiting` / `approval` 无结果），
所以这个旗标在 OpenBuddy 永远不该出现。

处理方式：`adaptFlagStatus()` 把 `pending` 映射为「无旗标」，集中在一处，并把原因写在代码里；
`FlagKind` 与优先级数组保留 `pending` 分支，这样对照 WorkBuddy 源码时不会以为漏抄。

验证方式：新建分组 + 新建任务（状态确认为 `pending`），折叠后**不出现**「待确认」旗标。

#### 3.12.7 未读与「已看过失败」

两条独立的注意力信号，数据源不同，必须分开看。

**① `unread`（未读）—— 会话自身的字段，由服务端写入**

WorkBuddy 的 `unread` 是会话数据上的一个布尔值，由服务端在一轮结束后置位，
客户端读取并渲染，不会自己写。判定优先级见 §3.12.1：`unread` 排在 `failed` 之后、`working` 之前。

OpenBuddy 的对齐：

| 项 | 实现 |
|---|---|
| 字段 | `session.unread`（`store.js` 创建时为 `false` —— 刚建的任务不算「对你是新的」） |
| 置位时机 | **仅** 在一轮跑完时（`runs.js` 结算处）。完成、失败、被停止都置位：被停止的一轮仍需用户去看发生了什么 |
| 清除时机 | 点开该任务时（行点击回调），`PATCH /api/sessions/:id { unread: false }` |
| 与 `updatedAt` | **不改**。标记已读不是活动，改时间戳会让侧栏因一次点击而重排 |
| 行内呈现 | 标题右侧 6px 圆点（`--accent`），与左侧状态色点**分离**——「已完成」和「还没看」是两件事，合成一个点必然丢掉其中一个 |

**② `failedSeenIds`（已看过的失败）—— 整集合，按用户维度**

WorkBuddy 把它存在 `localStorage` 的 `conversationList:failedSeenIds:user:<uid>`，
上限 500，裁剪时保留**最新的**（`normalizeIds` 取尾部）；写入走
`saveFailedSeenIds({ keep, dropped })` —— 整集合替换，不是逐条打标。

置位规则（`useFailedSeenIds` 的 effect，逐字还原）：

```js
// a = 当前窗口正在看的会话 id 集合（只在窗口聚焦时非空）
for (const id of 已看集合) if (!所有会话.has(id) || !失败中.has(id)) { 删除(id) }   // 清理：任务被删或已不再失败
for (const id of viewingIds) if (失败中.has(id) && !已看集合.has(id)) { 添加(id) } // 置位：正在看一个失败的任务
```

三点值得单独指出：

1. **清理不是可选的**。任务被删、或从失败变成完成，对应 id 必须摘掉；否则 id 复用时会误抑制旗标。
2. 置位要求 **`viewingIds` 非空**，而 `viewingIds` 只在窗口聚焦时才非空（`effectiveViewingIds`）。
   后台窗口不算「看过」——这是对的：切到别的应用不能替你确认失败。
3. 上限与裁剪方向：500，留最新的。否则这个集合只增不减。

OpenBuddy 的对齐：

| 项 | WorkBuddy | OpenBuddy |
|---|---|---|
| 存储 | `localStorage`（设备维度） | **服务端** `settings.sidebar.failedSeenIds`（见下方偏离说明） |
| 上限 | 500，留最新 | 同左（`MAX_FAILED_SEEN_IDS`，服务端强制） |
| 写入 | 整集合替换 | `PUT /api/sidebar/failed-seen { ids }`，整集合同样是幂等的 |
| 置位 | 窗口聚焦且正看着失败任务 | 点击打开一个 `status === 'failed'` 的任务 |
| 清理 | 任务删除 / 不再失败时摘除 | 同左（写入时由客户端过滤，服务端再校验一遍） |
| 效果 | 抑制该任务的 `failed` 旗标 | 同左 |

**有意偏离：存在服务端而非 `localStorage`。**

WorkBuddy 放设备侧是为了让徽标（Dock / 任务栏）能离线算。OpenBuddy 没有徽标系统，
而「失败我看过了」在多窗口下若不共享，会出现**一个窗口显示失败、另一个不显示**的分歧——
这正是本项目一直在避免的那类不一致。代价是这条状态跟着账号走、不跟设备走；对这个功能来说，
跟着人反而是更符合直觉的语义。

**③ 一个真实缺陷（已修）**

接入 `unread` 时发现 `web/src/events.ts` 的 `mergeMeta` 是**逐字段白名单**：
`unread` 不在名单里，于是服务端每次 `session:updated` 都把它丢掉，行上的圆点永远不消失。
症状隐蔽——接口数据是对的、面板也对，只有行不对。

已补字段，并新增 `tests/events.merge.test.js`：把**每个**字段都改一遍，断言全部能通过 merge。
以后再加会话字段而忘了写进 `mergeMeta`，会在这里失败，而不是等到浏览器里才发现。

#### 3.12.8 白名单的机械审计

`unread` 那次事故的根因不是"忘了写一行"，而是**没有任何机制能发现忘了写**。
所以补了 `tests/events.whitelist.test.js`，直接读源码比对三份清单：

| 断言 | 防的是什么 |
|---|---|
| `SessionMeta` 的每个字段都被 `mergeMeta` 写入 | 客户端丢弃服务端发来的字段（`unread` 那次） |
| `mergeMeta` 写的每个字段都存在于某个类型 | 改名只改一侧，留下一行永不生效的赋值 |
| `Session` 的每个字段要么被合并、要么显式列入 `SESSION_ONLY` | 新增字段既不合并也不声明，服务端改了客户端永远看不到 |
| `SESSION_ONLY` 保持诚实 | 字段开始随事件发送后，必须移进 `mergeMeta` 而不是留在名单里 |
| `store.sessionMeta()` 与前端 `SessionMeta` 字段集合一致 | 只改服务端，字段在传输层就没了，客户端连症状都没有 |
| `mergeMeta` 以 `...session` 打底 | 漏字段应退化为"不变"，而不是变成 `undefined` |

**这套断言做过破坏性验证**（否则等于没测）：

- 删掉 `mergeMeta` 里 `unread` 那一行 → 行为测试 2 条 + 结构审计 2 条同时失败
- 同时在 `Session` 与 `SessionMeta` 里加一个 `snoozedUntil` 但不写进 `mergeMeta`
  → 结构审计 2 条失败并点名字段

**审计结论（当前状态无遗漏）**：`Session` 18 项 / `SessionMeta` 17 项 / `mergeMeta` 15 项，
差额全部有解释——`id` 是匹配键，`messageCount` 不是会话状态（全量数据用 `messages[]`），
`handle` 与 `messages` 是有意不随元数据发送。`events.ts` 其余分支（`settings:updated`、
`project:updated`）走的是**整对象替换**，新增字段不会漏，不存在同类风险。

**仍未复刻**：`buildSubfolderFlagKey` 的子文件夹聚合（OpenBuddy 分组不分层级）、
`EnableUnifiedBadge` 徽标系统本身、「后台自动化按 `automationId` 去重只算最新一条」
（OpenBuddy 没有后台自动化）。

---

### 3.13 任务悬停卡

**形态：鼠标在侧栏任务行停留 400ms 后，行下方弹出一张 272px 宽的只读卡片。**

调研来源（`renderer/assets/slot-CXyQzLy2.js`：`TaskHoverCard` / `ConversationTaskHoverCard` /
`TaskHoverBranchRows` / `resolveTaskOriginLabel`，文案取自 `taskHoverCard.*`）。

#### 3.13.1 卡片内容

| 行 | 内容 | 出现条件 |
| --- | --- | --- |
| 标题 | 任务标题，最多两行后省略 | 始终 |
| 位置 | `本地电脑` | 始终（WorkBuddy 还有云电脑，用这一行区分） |
| 分组 | **分组名原文** | 有分组时；无分组则退回工作目录 |
| 更新于 | `更新于 HH:mm` / `更新于 M月D日` | 有可用时间戳时 |

#### 3.13.2 三个必须按源码写、不能凭直觉的地方

**① 分组与工作目录共用同一行，且分组优先。** 源码是
`(De||Ee) && <div className="task-hover-row">…{De||Ee}</div>`——`groupName` 胜出，`workspaceName`
是回退值。我最初在文档草稿里写成「两行分别显示所属分组与工作目录」，那是错的。

**② `taskHoverCard.workspace`（「所属分组：{name}」）是个死键。** 它在全部 11 个语言包里都存在，
但**没有任何代码引用它**（在非语言包文件中搜索 0 命中）。所以分组行显示的是裸名字，没有
「所属分组：」前缀。照字面使用这个键会凭空造出一个 WorkBuddy 并不存在的标签。

**③ 时间是绝对时间，不是相对时间。** 源码调用 `afe(timestamp)` 做绝对格式化。悬停卡回答的是
「什么时候动过」，「3 小时前」无法据此行动，所以当天显示 `HH:mm`，更早显示日期。

#### 3.13.3 交互

| 行为 | 规格 |
| --- | --- |
| 触发 | 指针进入任务行后延迟 400ms |
| 关闭 | 指针离开该行、滚动、窗口尺寸变化、或行被删除 |
| 定位 | `position: fixed`，锚在行的左下方 6px；卡片自身 `pointer-events: none`，绝不吃掉行上的点击 |
| 渲染位置 | 挂在侧栏根节点而非行内——行是 `overflow: hidden`，272px 的卡片放进去会被裁掉 |
| 批量模式 | 不显示（此时行本身是复选框，卡片会干扰选择） |

**不复刻**：分支行（`TaskHoverBranchRows`，WorkBuddy 每次悬停都调 git `getCurrentBranch`）、
「复制分支名」按钮、导入来源药丸（`settings.dataImport.fromSource`）、企业微信来源行、
工作模式药丸、云电脑 / 远程设备。

---

### 3.14 分区顺序拖拽

WorkBuddy 侧栏是**三个分区头 + 可重排其中两个**。真实规则来自主进程与渲染进程两处，必须同时看：

```js
// main/server.js
function isSidebarSectionId(e){ return e === 'tasks' || e === 'space' }
function normalizeSectionOrder(e){ /* 只保留已知键、去重、再补齐缺失 */ }

// renderer
var WQ = Object.freeze(['tasks','space']);              // DEFAULT_SIDEBAR_SECTION_ORDER
function isMainSectionId(i){ return i === 'tasks' || i === 'space' }
function isFlatSectionReorderable(i){ return i.type === 'section-header' && isMainSectionId(i.section) }
```

`makeSectionHeader` 只有三个来源（`pinned` / `tasks` / `space`），但 `pinned` **永远不进 `sectionOrder`**
——它靠「不在可重排集合里」保持在顶部，而不是靠一条额外规则去挡住它。

**OpenBuddy 的映射**：`tasks → recent`、`space → groups`、`pinned → pinned`。
照抄源码的键名是错的（这些键在这里不存在）；照抄**规则**得到的行为与 WorkBuddy 一致。

| 项 | WorkBuddy | OpenBuddy 实现 |
|---|---|---|
| 可拖分区 | `tasks`、`space` | `recent`、`groups` |
| 固定分区 | `pinned`（不在 order 数组内） | `pinned`（`normalizeSectionOrder` 每次强制前置） |
| 拖动手柄 | 分区头上按住拖动 | 同左；手柄 `opacity: 0`，hover / 聚焦 / 拖动中才显形 |
| 落点判定 | `dropPosition`：头的中线上下 | 同左（WorkBuddy 用修正偏移带，因其列表仍含被拖项；此处先把头从列表移除，取中线等价） |
| 重排算法 | `moveMainSection`：先摘出再 splice | `moveSection` / `reorderOnDrop` 同一顺序 |
| 越界键 | `normalizeMainSectionOrder` 丢弃未知键并补齐缺失 | 同左；`'bogus'`、重复键、`null` 全部被丢弃 |
| 落点指示 | 2px 插入线贴在被悬停头的上/下缘 | `.section-drop-line.is-before / .is-after` |
| 持久化位置 | **服务端** `preferences.set('tasklist','sectionOrder',…)` | 服务端 `settings.sidebar.sectionOrder` |
| 折叠状态 | `localStorage`（`wb:conversation-list:expanded-state`） | `localStorage` 同左（顺序跟账号、展开跟设备） |
| 写入优化 | 与当前值相同则不发请求 | `isSameSectionOrder` 先比，相同直接 return |
| 拖拽中 | 源分区头半透明 | `.is-section-dragging { opacity: .45 }` |

**写入策略**：先本地乐观更新再发请求；失败回滚到上一个顺序并 toast。
不这样做的后果是分区头会先弹回原位再跳过去，读起来像拖拽失败。

**不复刻**：`mainSectionOrder` 的 localStorage 镜像（WorkBuddy 同时存 localStorage 和 preferences，
是为离线可用；此处只保留服务端一份，避免两份状态互相打架）、
跨账号切换时的 `setExpandedStateAccountKey` 分键。

---

### 3.15 会话数量上限提示

**这是一个必须先讲清楚的发现**：WorkBuddy 5.14.1 **只发布了弹窗，没有任何触发点，也没有上限数值**。

证据（全量 asar 扫描，非抽样）：

| 检索 | 命中 | 结论 |
|---|---|---|
| `openMaxSessionsDialog` | 3 处 | 定义（`ConversationSessionDomain`）、解构、传入 `useConversationSessionActionsValue`，**无任何调用** |
| `SessionMaxSessionsDialog` | 2 处 | 均为组件定义文件自身 |
| `conversation.maxSessions.dialog.*` | 11 个语言包各 2 条 + 组件文件 | 只有文案与 UI，无业务侧引用 |
| `main/server.js` 中 `maxSessions` | 6 处 | 全部是 SSE 代理会话淘汰、realtime session TTL、`maxSessionsPerRun` 回填，**与任务数无关** |
| 上限常量（`MAX_SESSIONS` / `maxConversation*` / `sessionQuota` 等） | 0 | 不存在 |

真实弹窗（`session-max-sessions-dialog-Wjqy7oAW.js`）：

```jsx
<Dialog visible title={t('conversation.maxSessions.dialog.title')}
        content={t('conversation.maxSessions.dialog.content')}
        confirmText={t('common.gotIt')} onConfirm={close} onClose={close} />
```

| 项 | 值 | 来源 |
|---|---|---|
| 标题 | 会话数量已达上限 | `conversation.maxSessions.dialog.title` |
| 正文 | 您已达到最大会话数量限制，请先归档或删除一些会话后再创建新会话。 | `conversation.maxSessions.dialog.content` |
| 按钮 | **只有「知道了」**（`common.gotIt`） | 源码 `confirmText` |
| 关闭行为 | 确认与关闭是**同一个回调**，Esc / ✕ / 按钮完全等价 | 源码 `onConfirm={t} onClose={t}` |
| 宽度 | 420px | 单段文案 + 单按钮，520px 会显得空 |
| 数值 | **文案里不出现任何数字** | 原文如此 |

**两处容易写错的地方**：

1. **不能加「取消」**。WorkBuddy 只有一个按钮，因为服务端已经拒绝、没有任何东西可取消；
   加一个取消按钮会暗示「创建被中止、可以重试」。
2. **不能把上限数字写进文案**。原文字面不提数值，加了就偏离。

**OpenBuddy 的适配（有意偏离，已明确标注）**：上限值 `MAX_SESSIONS` 是**本项目自有选择**（500），
不是从 WorkBuddy 抄来的——那个数值在这个版本里根本不存在。

| 项 | 实现 |
|---|---|
| 默认上限 | `MAX_SESSIONS = 500`（`server/schema.js`） |
| 覆盖方式 | `OPENBUDDY_MAX_SESSIONS` 环境变量（仅接受正整数，否则回落默认）——用于端到端验证，不必真造 500 条 |
| 计数口径 | **排除已归档**（`store.countActiveSessions()`）。归档正是弹窗推荐的出路，计入归档等于「无解」 |
| 拦截位置 | `POST /api/sessions` 最前，`409` + 正文文案 |
| 客户端判定 | `isMaxSessionsError()` 按**完整句子**匹配，不按状态码——409 同时被「内核不可用」和「worktree 上限」占用 |
| 呈现 | 弹窗而非 toast；创建失败时**草稿保留**在输入框 |

**为什么选 500**：这个护栏的目的是防止脚本把 `openbuddy.json` 撑爆，不是让正常使用感到被限制；
500 远高于任何手工维护的侧栏规模。

---

## 4. 交互规格：分组编辑器与重命名

WorkBuddy 有**两个**改名入口，语义不同，必须都做。

### 4.1 新建分组（完整编辑器）

触发：侧栏顶部 `＋ 新建分组`、分组区 `+`、任务「移动到分组」→`保存到新分组`、以及空任务页的 `新建分组`。

| 元素 | 规格 |
| --- | --- |
| 标题 | `新建分组` |
| 说明文案 | `分组可用于整理你的任务列表，还可关联文件夹，让 WorkBuddy 参考已有资料，并将生成的产物文件保存到该文件夹` |
| 名称字段 label | `分组名称` |
| 名称占位符 | `输入分组名称` |
| 名称校验 | 见 §4.4；超限即时阻断并 toast `分组名称超出字数上限`；重名行内提示 `已存在同名分组，请换一个` |
| 文件夹区 label | `关联本地文件夹` |
| 文件夹说明 | `WorkBuddy 可参考文件夹内已有资料，并将生成的产物文件优先保存到该文件夹内` |
| 文件夹列表 | 每行：文件夹图标 + 名称 + （非主要时）`设为主要` + `移除`；主要项显示 `主要` 徽标；hover 显示完整路径 |
| 添加文件夹 | 底部 `添加文件夹` 按钮，走系统目录选择器；已达 16 个时禁用并 tooltip `已达到 16 个文件夹上限` |
| 主要文件夹提示 | tooltip `优先参考此文件夹，优先将生成的产物文件保存到此文件夹内` |
| 校验 | 名称非空、不重名、至少 1 个文件夹 |
| 底部 | `取消` / `创建` |
| 创建成功后 | toast `分组已保存`（首目录是自动建的则 `已创建目录并添加分组「{name}」`）或 `已保存到分组「{name}」`；分组插到 `sortOrder` 末尾；自动展开；并进入该分组的新任务草稿 |

> **v1.2 修复：入口走了另一套旧弹窗**。侧栏顶部「新建分组」与空任务页的「新建分组」原本打开的是
> 遗留的单路径 `NewProjectModal`（只有名称 + 路径），上表这套完整编辑器只能从「编辑分组」进入；
> 文档阶段一第 8 项却标了 ✅。已改为**所有新建入口统一走 `GroupEditorModal`**，旧弹窗删除。
> 原旧弹窗的「创建后自动进入新会话草稿」行为保留（否则建完分组只看到空屏）。
> 浏览器实测（`tests/manual/verify-create-group.mjs`，7/7）：点侧栏按钮 → 弹窗标题为 `新建分组`
> 且带文件夹区 → 加两个文件夹 → 设第二个为主要 → 保存 → 服务端两个文件夹且 primary 正确
> → 自动进入草稿（textarea 出现）→ 侧栏出现新分组。

**自动建目录**：WorkBuddy 新建分组时，若用户只给了名称（未选文件夹），会**在工作空间根目录下自动创建同名文件夹**，文案为 `为分组命名，本地将自动创建同名文件夹`。

> OpenBuddy 的取舍：既然已有「必须至少 1 个文件夹」，建议**不提供**"仅名称自动建目录"路径，降低误建目录风险。若要对齐该路径，必须复用现有 `POST /api/projects` 里 `mkdirSync` 的行为，并在 UI 明确告知将创建的完整路径。

### 4.2 编辑分组（复用编辑器）

| 差异点 | 规格 |
| --- | --- |
| 标题 | `编辑分组` |
| 副标题 | 无 |
| 名称 | 预填当前名 |
| 文件夹 | 预填当前列表，可增删、可改主要 |
| 失效文件夹 | 路径不存在时该行加 `已失效` 徽标，tooltip `该关联文件夹已不存在（可能被删除、移动，或所在磁盘未挂载）；保存不会自动移除，可手动移除或重新选择` |
| 保存失败 | toast `保存分组失败，请重试` |

> **关键行为**：移除某个关联文件夹**不删除**该文件夹里的任务。任务仍留在分组内，只是它的 `cwd` 不再被绑定。WorkBuddy 行为一致（`spaces.setFolders` 只动绑定表）。

### 4.3 快速重命名（侧栏入口）

触发：分组菜单 → `重命名`。

| 元素 | 规格 |
| --- | --- |
| 标题 | `重命名分组` |
| 副标题 | `仅修改显示名称，不会改变实际文件夹路径` |
| 占位符 | `请输入分组名称` |
| Enter | 提交 |
| Esc / 点遮罩 | 取消（保存中禁止） |
| 校验 | 见 §4.5 |
| 成功 | toast `分组已重命名` |
| 失败 | toast `重命名失败` |

### 4.4 名称校验（完整编辑器）

```
长度：宽度单位 len(s) = Σ (ch.code <= 0x7F ? 1 : 2)，要求 len <= 32
      即：最多 32 个半角字符，或 16 个全角字符
裁剪：超限时按宽度单位截断（不切断代理对/组合字符）
去重：与同级其它分组比较，trim() 后 **区分大小写** 精确比较
空：trim() 后为空 → 禁用提交，行内提示
```

### 4.5 名称校验（快速重命名）

WorkBuddy 走的是另一套更严格的路径校验（因为它同时要能当文件夹名）：

```
空：`分组名称不能为空`
非法字符：/[\\/:*?"<>|]/ → `名称不能包含 \ / : * ? " < > |`
长度：> 255 → `名称不能超过 255 个字符`
保留名：^(con|prn|aux|nul|com[1-9]|lpt[1-9])$ → `该名称为系统保留名，请换一个`
重名：`同级分组不能重名`
```

> OpenBuddy 只有「显示名」概念（不落成真实目录），理论上不需要非法字符与保留名校验。但既然要**严格复刻**，建议两条入口共用这两套规则中的**并集**：宽度 ≤ 32 且不含非法字符。决策点 D 已确认采用此方案，见 §8。

### 4.6 删除 / 移除分组（三层语义，必须区分）

WorkBuddy 有三种删除，文案完全不同，混用会让用户误删数据：

**A. 移除分组（默认路径）**

> 说明：WorkBuddy 语言包中同时存在 `delete.space.*` 与 `delete.workspace.*` 两套文案，且前者的说明是「仅移除分组，任务保留」，后者是「任务将被同时删除」。这对应两代侧栏（新旧 UI 开关 `sidebar.mode.toggleToNext`）。**本文建议统一采用 `delete.space.*` 这一代语义**（保留任务），因为它更安全，也符合 WorkBuddy 当前主推的新侧栏。

| 元素 | 规格 |
| --- | --- |
| 标题 | `移除分组` |
| 确认按钮 | `确认移除`（危险色） |
| 无任务时 | `确认后将从列表中移除该分组，请确认是否移除？` |
| 有任务时 | `该分组下有 {count} 个任务。移除分组后这些任务将保留，可在「全部任务」中继续查看。` |
| 可选勾选 | `同时删除该分组下的所有对话`（默认**不勾选**） |
| 副作用 | 分组删除；任务 `projectId → null`，进入「最近」；本地文件**永不删除** |
| 成功 | toast `移除成功` |
| 失败 | toast `移除失败，请重试` |

**B. 移除分组 + 删除对话（勾选后）**

勾选后确认，等价于「移除分组」+「删除该分组下全部会话」，需二次确认文案体现数量。

> **实现现状（v1.2 已补齐）**：首版只做了 A（保留任务），勾选项与 B 完全缺失，但阶段一第 5 项
> 当时被标成 ✅ —— 这是自查发现的一处**文档虚标**，已按本节补实现，不是改文档迁就代码。
>
> - 文案函数 `web/src/group-rules.ts` 的 `projectRemovalCopy(project, count, deleteConversations)`，
>   四份文案（0 任务 / 保留 / 勾选删除 / 勾选但 0 任务）逐字取自 `delete.space.*` 与
>   `delete.workspace.dialog.contentWithTasks`，有单测锁定。
> - **一处有意的措辞偏离**：WorkBuddy 写「可在『全部任务』中继续查看」，但 OpenBuddy 没有
>   「全部任务」这个分区，未归组任务去的是「最近」。指向一个用户找不到的分区比改一个词更糟，
>   所以此处写「最近」。这是本节唯一不与语言包逐字一致的地方。
> - 勾选后走 `DELETE /api/projects/:id` 的 `deleteSessions: true`，toast 变为
>   `已移除分组「X」，N 个任务已删除`（而不是「已移到最近」）。
> - 浏览器实测：默认不勾选、勾选后正文即时改写、不勾选发 `{"deleteSessions":false}`、
>   勾选发 `{"deleteSessions":true}` 且三条任务确实被删、保留组的两条任务仍在（`tests/manual/verify-remove-group.mjs`）。

**C. 删除任务**

| 元素 | 规格 |
| --- | --- |
| 标题 | `删除任务？` |
| 内容 | `删除后，该任务将从你的所有设备中移除。`（本地单机版改为 `删除后，该任务及其全部消息记录将被移除。`） |
| 运行中 | 标题 `删除任务？`，内容 `该任务正在执行中，删除将立即终止运行。`，按钮 `停止并删除` |
| 成功 | toast `删除成功` |

> OpenBuddy 现状：`DELETE /api/projects/:id` 无条件级联删除会话。**这是最危险的一处不对齐**，必须改。

---

## 5. 「移动到分组」选择器

触发：任务右键 → `移动到分组`；任务拖到分区外。

| 元素 | 规格 |
| --- | --- |
| 面板标题 | `分组` |
| 列表项 | 每个分组一行：文件夹图标 + 名称 + 任务数；当前所属分组带勾选标记 |
| 顶部固定项 | `不选择分组`（= 移出分组，进入「最近」） |
| 底部固定项 | `保存到新分组` → 打开完整编辑器，创建后自动移入 |
| 空列表 | `暂无分组` |
| 成功 | toast `移动成功`；若是从「最近」移入，文案 `已添加至分组` |
| 失败 | toast `移动失败，请重试`；不支持时 `当前环境不支持分组功能` |

**移动副作用（必须明确）**

1. 任务 `projectId` 变更。
2. 若目标分组的主要文件夹存在且任务原 `cwd` 不在目标分组的文件夹集合内，**是否改写任务 `cwd`？**
   - WorkBuddy：不改写。任务保留自己的 `cwd`，分组的文件夹集合只用于「新建任务时的默认目录」与「产物优先落盘目录」。
   - OpenBuddy 对齐：**不改写**。任务的内核进程 `cwd` 保持原值。这一点必须在 UI 上通过悬停卡（`工作目录`）可见，否则用户会以为文件跑到了别处。
3. 任务从「最近」消失（受 `hideOtherSectionsInRecent` 控制）。

**已实现**：`web/src/components/MoveToGroupModal.tsx`（选择器）、`server/store.js` 的 `#moveSessionToProject`（只改 `projectId`，**不动 `cwd`**）。入口是任务行的移动按钮，以及任务行右键。

---

## 6. Worktree：在分组里点 `+` 时可选独立工作区

这是 WorkBuddy 里我觉得最值得抄的一个设计：**新建任务时顺手决定「这次改动要不要碰原目录」**。它把原本要预先做的 git 操作（建分支、建 worktree），降级成新建任务表单里的一个开关。

### 6.1 核心逻辑（WorkBuddy 实测）

用户点分组行右侧的 `+` → 输入框获得焦点 → 输入框工具栏上出现 **Worktree 芯片**。点开是分支选择器，选一个基线分支，开关打开。

发送消息时，WorkBuddy 做这几件事（源码逻辑，`home.js` 的 `createTask`）：

```
if (是本地任务 && 选了 worktreeBaseBranch && 有 cwd) {
  ① 显示遮罩：「正在创建独立工作区 / 代码和环境一起搬，大项目稍等一下...」，发送按钮禁用
  ② createWorktree({ repoCwd: cwd, baseBranch })
  ③ 成功 → 会话的 cwd 改为返回的 worktreePath，并记录 sourceCwd + taskBranch
  ④ 失败 → toast「Worktree 创建失败，已回退为普通任务。」，用原 cwd 继续创建
}
```

**第 ④ 步是关键**：worktree 创建失败**不阻断任务创建**，而是降级成普通任务并告知用户。这让开关可以放心默认打开——不会因为 git 状态异常就卡住整个流程。

### 6.2 命名规则（可直接照抄）

```js
uid       = randomUUID().replace(/-/g,'').slice(0,8)        // 8 位十六进制
slug      = baseBranch.replace(/^refs\/(heads|remotes)\//,'')
                       .toLowerCase()
                       .replace(/[^a-z0-9]+/g,'-')
                       .replace(/^-+|-+$/g,'') || 'worktree'
dirName   = `${slug}-${uid}`                                 // 例: main-05fbc2c2
taskBranch= `workbuddy/${dirName}`                           // 例: workbuddy/main-05fbc2c2
worktreePath = <worktreeRoot>/<仓库目录名>/<dirName>
                   例: ~/WorkBuddy/Worktrees/openbuddy/main-05fbc2c2
```

- `worktreeRoot` 默认 `~/WorkBuddy/Worktrees`，与「默认工作空间存储路径」设置项联动。
- 仓库目录名会做文件名安全化：`[<>:"/\\|?*\u0000-\u001F]` 替换为 `_`，空则用 `workspace`。
- **工作目录命名固定为 `workbuddy/` 前缀**（`getWorktreeBaseBlockReason` 会屏蔽所有 `workbuddy/*` 分支，防止拿任务分支再建一层 worktree）。

### 6.3 任务归属：worktree 任务仍在原分组（易错点）

这是最容易实现错的地方。worktree 任务的实际 `cwd` 是 `.../Worktrees/xxx/main-abc123`，**不属于分组关联的任何文件夹**。如果按 `cwd` 匹配分组，任务会掉进「最近」。

WorkBuddy 的做法是维护一张 **`worktreePath → sourceCwd` 的映射**（localStorage 键 `cb:worktree-source-map`），在归组时用**源目录**而不是 worktree 路径：

```js
// 前端归组用的不是真实 cwd，而是"归属 cwd"
resolveOwnerCwd(cwd) => worktreeSourceMap[cwd]?.sourceCwd ?? cwd
```

实测数据确认这一层存在：

```json
{ "C:/Users/garen/.workbuddy/.../main-05fbc2c2": { "sourceCwd": "E:\\repo\\...", "taskBranch": "workbuddy/main-05fbc2c2" } }
```

**OpenBuddy 的对齐要求（比 WorkBuddy 更好一点）**：不要用 localStorage 存这层映射，而是把它落到会话数据本身（`session.worktree = { sourceCwd, taskBranch, baseBranch }`），因为：

1. localStorage 清缓存就丢，任务会瞬间从分组掉进「最近」，是可见的 bug。
2. 侧栏归组、悬停卡、删除确认、右侧工作台都要读它，放服务端才有单一事实来源。
3. 跨设备/备份时不用单独迁移一份 localStorage。

### 6.4 交互规格：Worktree 选择器

触发：草稿态（点了 `+` 还没发消息）时，输入框工具栏的 Worktree 芯片。

```
┌──────────────────────────────────────────┐
│  🔍 搜索分支…                        ✕  │
├──────────────────────────────────────────┤
│  ⟳ 拉取更新                               │
├──────────────────────────────────────────┤
│  本地分支                                 │
│   ├ main                          ✓      │
│   ├ feat/group-alignment                 │
│   └ fix/abc                              │
│  远程分支                                 │
│   ├ origin/main                          │
│   └ origin/dev                    ⓘ      │  ← 远程已丢失时显示 ⓘ
├──────────────────────────────────────────┤
│  Worktree                        ⋯       │
│  ⑂ 本次使用 Worktree            [ 开关 ] │
│     ⓘ 启用后，OpenBuddy 会基于所选分支为   │
│       任务创建独立工作区，避免直接修改原   │
│       工作目录中的文件。                  │
└──────────────────────────────────────────┘
```

| 元素 | 规格 |
| --- | --- |
| 宽度锁定 | 打开期间锁定触发器宽度，避免弹出层撑宽导致跳动 |
| 搜索 | 输入即过滤（本地/远程分支都过滤），命中关键词高亮 |
| 分支行 | 分支图标 + 名称；`workbuddy/*`（任务分支保留名）与已被其它 worktree 占用的分支会被 `getWorktreeBaseBlockReason` **过滤掉**，不出现在可选列表里 |
| 当前分支 | 右侧打勾 |
| 远程同名歧义 | 本地与远程同名时，远程项显示完整 `origin/xxx` 以区分 |
| 分组标题 | `本地分支` / `远程分支`；`noBranches` 为空时显示 `未找到分支` |
| 虚拟滚动 | 行数 > 40 时启用虚拟滚动（行高 32，分组标题 24，间距 2） |
| 拉取更新 | 触发 `fetchBranches`；成功 toast `分支列表已更新`，失败 toast `拉取分支失败，请重试。` |
| 开关行 | `本次使用 Worktree` + ⓘ（tooltip `启用后，OpenBuddy 会基于所选分支为任务创建独立工作区，避免直接修改原工作目录中的文件。`） |
| 非 git 仓库 | 开关禁用；提示 `初始化 Git 仓库以启用 Worktree` |
| 上限 | 已达上限时开关禁用，tooltip `已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。` |
| 清理入口 | 分区头 `⋯` → `清理 Worktree`，副标显示 `{count}/{limit}` |

### 6.5 数量上限与提醒

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `WORKTREE_CLEANUP_HINT` | **25** | 达到 25 个时弹一次提醒（每个仓库只弹一次，6s 自动消失） |
| `WORKTREE_LIMIT` | **50** | 硬上限。达到后 worktree 开关禁用、发送受限 |

提醒文案：`Worktree 任务工作区即将达到上限（{count}/{cleanupLimit}），可清理闲置任务，释放空间后再新建。`

> **OpenBuddy 实现（v1.3 补齐，源码依据 `WbWorktreeChip` + `countWorktrees`）**：
> - **计数口径**：`git worktree list --porcelain` 的 `worktree ` 行数减 1（排除主工作树），
>   即该仓库**已注册的 linked worktree 总数**——用户手工 `git worktree add` 的也计入，因为 25/50 是
>   git 级磁盘预算，不是 OpenBuddy 任务数（对应 WorkBuddy `parseRegisteredLinkedWorktreeCount`）。
>   非 git 目录或 git 失败时退回 OpenBuddy 会话数，保持接口形状稳定。
> - **提醒文案**：`worktree.countWarning` 逐字照抄；`{cleanupLimit}` 传的是**硬上限 50**（WorkBuddy 传 `OB=50`），
>   所以显示为 `（25/50）` 而不是 `（25/25）`。
> - **触发条件**：是 git 仓库、计数已知、Worktree 开关已打开、且有已解析的基线分支（选中的分支或当前分支；
>   空仓库没有分支时不提醒），且 `25 <= count < 50`。
> - **呈现**：warning toast（`duration: 6e3`，6 秒自动消失）。
> - **频率**：**每个仓库每个草稿只提醒一次**。WorkBuddy 用组件内 ref 按 cwd 记忆、cwd 变化时重置；
>   OpenBuddy 同语义——同一草稿里关掉开关再打开不重复提醒，关闭重开草稿或切换分组后重新提醒。
> - **刷新时机**：草稿打开时探测一次；**每次打开分支选择器再刷新一次**（对应 WorkBuddy
>   `nt && isGit → refreshWorktreeCount()`）。若开关已开时刷新到 25，立即提醒。
> - **硬上限 50**：WorkBuddy 在 `count >= 50` 且开关打开时会自动弹「清理 Worktree」对话框。清理向导按 §6.8
>   明确不做，因此 OpenBuddy 保留原有处理：达到上限时禁用开关并提示上限文案（§6.4）。

### 6.6 删除 Worktree 任务（三层确认，必须区分）

Worktree 任务的删除**不能**和普通任务共用一套文案，否则用户会误以为只是删记录，实际丢了未提交代码。

| 层级 | 场景 | 标题 | 内容 | 主按钮 |
| --- | --- | --- | --- | --- |
| 普通任务 | 无 worktree | `删除任务？` | `删除后，该任务及其全部消息记录将被移除。` | `确认删除` |
| **Worktree 任务** | 有 `sourceCwd` | `确认删除任务？` | `确认删除后，该任务将从列表中彻底移除，并清理关联的任务详情与执行记录。` | `确认` |
| Worktree 任务 + 勾选清理 | 额外复选框 | — | 复选框：`同时删除 Worktree 分支和文件`（**默认不勾选**） | — |
| 有未提交改动 | 勾选清理且 dirty | 额外红字警告：`删除 Worktree 会丢失未提交改动` | 明细：`Uncommitted +{stagedAdditions} -{stagedDeletions}，Unstaged +{unstagedAdditions} -{unstagedDeletions}，可取消删除后回到对话中处理。` | — |
| 清理失败 | 记录已删、文件没删掉 | toast | `任务已删除，Worktree 分支和文件删除失败` | — |

**语义要点**

1. **默认不勾选清理** → 只删任务记录，worktree 目录和分支保留在磁盘上。这点非常重要：默认不销毁用户的代码。
2. 勾选清理 → 先删会话，再 `deleteWorktree({ repoCwd: sourceCwd, worktreePath, taskBranch })`，即 `git worktree remove` + 删分支。
3. 顺序是「**先删记录再删文件**」，失败时任务已不可见但文件还在，用 toast 告知。反过来的话任务会残留在列表里指向已删除的目录。
4. 删除成功后清理 `worktree-source-map` 的对应条目。

### 6.7 OpenBuddy 的落地形态（与当前代码的衔接）

当前 OpenBuddy 的 `+` 只做一件事：`setDraft({ projectId, harnessId, model })`。改造后：

```ts
type Draft = {
  projectId: string;
  harnessId: string;
  model: string;
  worktree: {
    enabled: boolean;
    baseBranch: string | null;   // null = 跟随当前分支
  };
};
```

**关键设计取舍：不要一打开开关就去建 worktree。**

WorkBuddy 是在**发送时**才建（因为失败要回退，且不想让用户取消草稿后留下垃圾目录）。OpenBuddy 的草稿本来就不落盘，更应该沿用这个时机：

| 时机 | 动作 |
| --- | --- |
| 点 `+` | 只初始化草稿；并行探测 `isGit(主要文件夹)`，用于决定开关是否可用 |
| 打开 Worktree 芯片 | 懒加载分支列表（`listLocalBranches`），不 fetch 远程 |
| 用户点「拉取更新」 | 才 `fetchBranches` |
| 首次发送 | 若 `worktree.enabled`：显示遮罩 → `POST /api/worktrees` → 成功则用返回的 `worktreePath` 作为创建会话的 `cwd` / 失败则 toast 回退 |
| 取消草稿 | 什么都不用清理（还没建） |

**右侧工作台的影响**：worktree 会话的「查看文件夹 / 查看变更 / 产物」都应以 `session.worktree.worktreePath` 为根，而不是分组的主要文件夹。现有 `workspace.js` 全部以 `project.path` 为根，需要改成「优先取会话的 `cwd`」。

### 6.8 首版不做的部分（明确边界）

WorkBuddy 的 worktree 子系统非常庞大（清理器就带了「未提交/未推送/浅克隆/graft/锁定/残留登记」六类风险判断）。首版只做**创建 + 删除 + 计数上限**，以下明确不做：

| 不做 | 原因 |
| --- | --- |
| 批量清理向导（按天数/全部、强制删除、风险明细） | 涉及大量 git 边界判断，容易误删用户代码 |
| 分支切换 + dirty 三选一（提交/暂存/丢弃） | 不是分组管理必需；且「提交到当前分支」是有副作用的写操作 |
| 新建 worktree 的独立入口（`新建 Worktree`） | 目前只需「随任务创建」这一条路径 |
| 远程分支丢失标记（`remoteMissing`）与虚拟滚动 | 分支数上百时才需要，首版分支少 |

> 但**创建、删除、上限、命名规则、归属映射、失败回退**这六项必须完整对齐——它们才是这个特性的价值所在。

### 6.9 超时语义与测试稳定性

**一个真实缺陷：超时被当成了「不是 git 仓库」。**

`isGitRepo` 用 `git rev-parse --is-inside-work-tree` 探测，超时 6 秒。原来任何失败都返回
`{ isGit: false }`，于是 `createWorktree` 给出「初始化 Git 仓库以启用 Worktree」——
**在一个明明是仓库的目录上，让用户去 `git init`**。

触发条件是机器忙：`node --test tests/*.test.js` 会并发跑全部测试文件，16 核机器满载时，
在刚建好的 fixture 里执行 `rev-parse` 也可能超过 6 秒。这不是测试写错，而是产品把两种
完全不同的情况混成了同一种。

修复分两层：

| 层 | 改动 |
| --- | --- |
| 产品 | `isGitRepo` 区分 `timedOut`；超时给出「Git 响应超时，请稍后重试（仓库可能正忙或位于网络盘）」，而不是让人去 init |
| 超时 | `git()` 支持 `OPENBUDDY_GIT_TIMEOUT_SCALE` 倍数（默认 1，不影响交互路径） |
| 测试 | `tests/_env-setup.js` 在测试进程里设 `=5`，必须**第一个** import |

**关于那个 import 顺序**：ESM 会提升 `import`，所以把
`process.env.X = '5'` 直接写在 import 语句上面是**无效的**——被依赖的模块已经先求值了。
这个坑本身很隐蔽（代码看起来完全正常），所以单独抽成一个模块并在注释里写明原因。

**验证**：修复前连跑 5 轮，后 3 轮稳定复现同一失败；修复后连跑 **5 轮 × 197 项全部通过**。
另加一条测试锁定语义：普通目录 `timedOut === false`（确切的「不是仓库」），
而真实仓库 `isGit === true` 且给出 `repoRoot`（子目录分组要共享同一个父目录）。

---

## 7. API 与事件（REST + SSE）

对齐后需要的接口契约。`*` 为新增或语义变更。

### 7.1 分组

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/state` | 返回 `projects`（含 `folders/pinned/pinOrder/sortOrder/lastActivityAt`）、`sessions`（含 `cwd/worktree/pinned/pinOrder/archivedAt`）、`settings.sidebar` |
| `POST` | `/api/projects` * | body 支持 `folders?: {path, primary?}[]`；仅传 `path` 时等价于单文件夹（向后兼容）。仅第一个文件夹可自动创建 |
| `PATCH` | `/api/projects/:id` * | body 支持 `name`、`folders`、`pinned`、`sortOrder` |
| `DELETE` | `/api/projects/:id` * | body/query `deleteSessions`，**默认 `false`（保留任务）**。`false` 时会话 `projectId → null` 并返回 `detachedSessionIds`；`true` 才连同会话删除 |
| `POST` | `/api/projects/reorder` * | body `{ order: string[] }`；同时把 `groupSortMode` 置为 `manual`（否则拖拽结果会被立即重排回去） |
| `POST` | `/api/projects/:id/pin` * | body `{ pinned: boolean, beforeId?: string \| null }`，`beforeId` 形如 `"group:<id>"` / `"task:<id>"`，用于在混合置顶区精确定位 |
| `GET` | `/api/projects/:id/validate` * | 返回每个关联文件夹是否存在，用于打开编辑器时标记「已失效」 |

> 已实现：`GET /api/state`、`POST /api/projects`、`PATCH /api/projects/:id`、`DELETE /api/projects/:id`、
> `POST /api/projects/reorder`、`POST /api/projects/:id/pin`、`POST /api/sessions/:id/pin`、`POST /api/pinned/reorder`。
> 未实现：`.../validate`（文件夹失效检测随分组编辑器一起做）。

### 7.2 会话

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/sessions` * | `projectId` 允许为 `null`（未归组新建），此时必须提供 `cwd` |
| `PATCH` | `/api/sessions/:id` * | 增加 `projectId`（可设 `null` = 移出分组）、`title`、`pinned` |
| `POST` | `/api/sessions/:id/pin` * | body `{ pinned: boolean, beforeId?: string \| null }` |
| `POST` | `/api/sessions/reorder-pin` * | body `{ order: string[] }`，置顶区混合排序 |
| `GET` | `/api/sessions?scope=recent\|project\|pinned` * | 分页查询，`limit ≤ 100` |

### 7.3 Worktree

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/worktrees/git?cwd=` * | 探测 `{ isGit: boolean }`；用于决定 `+` 场景下开关是否可用 |
| `GET` | `/api/worktrees/branches?cwd=` * | `{ branches: {type:'local'\|'remote', name, ref}[], currentBranch }`；过滤掉 `workbuddy/*` 与已被占用分支 |
| `POST` | `/api/worktrees/branches/fetch?cwd=` * | `git fetch` 后返回同上结构 |
| `GET` | `/api/worktrees/count?cwd=` * | `{ count, repoCount, limit }`：`count` = 该仓库 `git worktree list --porcelain` 已注册 linked worktree 数（非 git/失败回退为全部 OpenBuddy worktree 会话数），用于 25 软提醒与 50 上限；`repoCount` = 该仓库的 OpenBuddy worktree 会话数 |
| `POST` | `/api/worktrees` * | body `{ repoCwd, baseBranch }` → `{ worktreePath, taskBranch, baseBranch }`；失败返回 4xx 并附 `reason` |
| `DELETE` | `/api/worktrees` * | body `{ repoCwd, worktreePath, taskBranch }`；`git worktree remove` + 删分支 |
| `GET` | `/api/worktrees/status?path=` * | `{ hasUncommittedChanges, stagedAdditions, stagedDeletions, unstagedAdditions, unstagedDeletions }`；仅用于删除前警告 |

**`createWorktree` 服务端契约（照抄 WorkBuddy 语义）**

```js
POST /api/worktrees
{ repoCwd: "D:\\Repo\\openbuddy", baseBranch: "main" }

// 200
{ worktreePath: "C:/Users/x/WorkBuddy/Worktrees/openbuddy/main-05fbc2c2",
  taskBranch:   "workbuddy/main-05fbc2c2",
  baseBranch:   "main" }
```

实现要点：

1. `mkdir -p` 目标父目录（失败直接抛，带 `stage: 'prepare-directory'`）。
2. `git worktree add -b <taskBranch> <worktreePath> <baseBranch>`。
3. **失败必须回滚**：`git worktree remove --force` + `rm -rf` 目标目录，避免留下半成品目录（WorkBuddy 明确做了这步）。
4. 校验 `baseBranch` 是否可用（是否为 `workbuddy/*`、是否已被其它 worktree 占用）。
5. 校验 `repoCwd` 必须是绝对路径，且是 git 仓库顶层。

### 7.4 会话（worktree 字段）

`Session` 增加：

```ts
interface SessionWorktree {
  sourceCwd: string;     // 原分组主文件夹（归组依据，不随移动改变）
  worktreePath: string;  // 实际工作目录（内核进程 cwd）
  taskBranch: string;    // workbuddy/xxx
  baseBranch: string;    // 基线分支
}
```

- `session.cwd` 与 `session.worktree.worktreePath` 保持一致。
- 归组判定优先用 `worktree.sourceCwd`，没有则用 `session.cwd`（见 §6.3）。
- 这个字段**必须落服务端**，不能像 WorkBuddy 那样放 localStorage。

### 7.5 设置

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `PATCH` | `/api/settings` * | 支持 `sidebar.groupSortMode`、`sidebar.hideOtherSectionsInRecent`、`sidebar.sectionOrder`、`worktreeRoot`、`worktreeLimit` |

### 7.6 SSE 事件

#### 已实现

| 事件 | payload | 说明 |
| --- | --- | --- |
| `projects:reordered` | `{ projects: [{id, sortOrder}], settings: { defaultHarnessId, sidebar } }` | 手动调序；同时把 `groupSortMode` 置为 `manual` |
| `pinned:changed` | `{ projects: [{id, pinned, pinOrder}], sessions: [...] }` | **置顶区的完整序列**，每次置顶/取消/调序都整体重编号 |
| `settings:updated` | `{ settings: { defaultHarnessId, sidebar } }` | 排序模式、`hideOtherSectionsInRecent` 等 |

> `projects:reordered` 与 `settings:updated` 的 `settings` 必须是**同一个形状**（都含
> `defaultHarnessId` 与 `sidebar`）。早期 `projects:reordered` 发的是裸 `sidebar` 对象，
> 客户端按 `settings.sidebar` 读取，结果**拖拽后排序模式被静默丢弃**，列表继续按活动时间
> 排序，看起来像拖拽没生效。已在回归测试里锁住这个形状。
>
> `pinned:changed` 必须整体下发而不是增量：置顶序号在服务端被重新压成连续整数，客户端
> 靠猜测本地位置一定会算错。

#### 规划中（未实现）

| 事件 | payload |
| --- | --- |
| `projects:folders-changed` | `{ projectId, folders, primaryFolder }` |
| `session:moved` | `{ sessionId, fromProjectId, toProjectId }` |
| `session:worktree-created` | `{ sessionId, worktree }` |

> 上面三个暂未拆出独立事件：移动任务复用 `session:updated`（已带 `projectId`），
> 文件夹变更复用 `project:updated`。拆分的价值只在于让客户端少做一次全量比对，
> 优先级低于 Worktree。
>
> 所有事件都必须**幂等**，与现有 `applyEvent` 的约定一致（重复到达不得产生重复行）。

### 7.7 服务端校验（必须实现，不能只靠前端）

| 规则 | 错误码 | 文案 |
| --- | --- | --- |
| 分组名宽度 > 32 | 400 | `分组名称超出字数上限` |
| 分组重名 | 409 | `已存在同名分组，请换一个` |
| 关联文件夹 > 16 | 400 | `已达到 16 个文件夹上限` |
| 关联文件夹为 0 | 400 | `请至少关联 1 个文件夹` |
| 同一分组内文件夹重复 | 409 | `该文件夹已关联到此分组` |
| 同一路径已有其它分组作为主要文件夹 | 409 | `该文件夹已作为分组「{name}」存在`（保留现有去重语义） |
| 置顶项不存在 / 已删除 | 404 | `操作项不存在` |
| worktree：`repoCwd` 非绝对路径 | 400 | `[WorktreeTask] repoCwd must be an absolute path` |
| worktree：非 git 仓库 | 400 | `初始化 Git 仓库以启用 Worktree` |
| worktree：基线分支为 `workbuddy/*` | 400 | `无法准备 Worktree，请重新选择分支，或关闭 Worktree 后重试。` |
| worktree：基线分支已被其它 worktree 占用 | 400 | 同上 |
| worktree：已达上限 50 | 409 | `已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。` |
| worktree：目标目录已存在 | 409 | 同上（回滚后返回） |

---

## 8. 已确认的关键决策

A、B、C、D 四项已于 2026-12-28 由产品确认，均采用推荐方案，作为实施的**既定前提**（不再讨论）。

| 决策 | 结论 | 影响 |
| --- | --- | --- |
| **A** 分组文件夹 | **A1**：完整实现 `folders[]`（1~16）+ 主要文件夹 | 需要重构分组编辑器、名称/文件夹校验、失效检测、产物落盘优先级 |
| **B** 置顶粒度 | **B1**：任务与分组**都可置顶**，置顶区为混合有序列表 | 需要跨类型拖拽、混合布局、独立 `pinOrder` |
| **C** 分组默认条数 | **N = 5**，超出显示「显示更多」，每次 +5 | 做成常量 `GROUP_PREVIEW_SIZE` 便于调参 |
| **D** 名称校验 | **D1**：宽度 ≤ 32 + 禁非法字符 `\ / : * ? " < >` 与竖线 | 与快速重命名的规则取并集，服务端同规则校验 |

### 决策点 E：Worktree 与多重关联文件夹的交互（新增，已确认）

分组支持 1~16 个关联文件夹后，「在哪个文件夹上建 worktree」成为必须回答的问题。

| 方案 | 说明 | 结论 |
| --- | --- | --- |
| **E1** | 只用**主要文件夹**建 worktree；非 git 仓库或非主文件夹时禁用开关 | ✅ **采纳**。与 WorkBuddy 的 `C`（cwd）取值一致（`r.cwd` 来自 `primaryFolderPath`），语义最简单，用户不用再选一次目录 |
| E2 | 允许多个文件夹各建一个 worktree（一次任务多个工作区） | 不做。WorkBuddy 也是单 worktree 单任务 |
| E3 | 让用户在 worktree 弹层里先选文件夹再选分支 | 不做。多一层选择，收益低 |

**补充约束（对齐 WorkBuddy 实测行为）**

1. 开关可用条件：`isGit(主要文件夹)` 为真。非 git 仓库时开关置灰，tooltip `初始化 Git 仓库以启用 Worktree`。
2. 任务移动分组时**不改写** worktree 路径；`sourceCwd`（原始主文件夹）保持不变，因此任务始终归属原分组（见 §6.3）。
3. 若主要文件夹在所有关联文件夹中被移除，则该分组的 worktree 能力随之失效（沿用失效检测，见 §4.2）。

---

## 9. 实施计划

### 阶段一：结构对齐（P0，必须）

> 状态：**阶段一、二、三、四全部完成**（筛选、批量操作、状态聚合小旗标、悬停卡、分区顺序拖拽、
> 会话数量上限提示）；剩余 §11 明确不复刻的部分。

1. ✅ 数据模型 v2 + 迁移 + 备份 + 幂等。
2. ✅ 三分区布局：置顶 / 最近 / 分组。分区可折叠、显示计数、分区头右键菜单项（排序/折叠全部）。
3. ✅ 会话 `projectId` 可空；`PATCH /api/sessions/:id` 支持 `projectId`（含 `null`）。
4. ✅ 「移动到分组」选择器：顶部「不选择分组」、分组列表（图标+名称+任务数+当前勾选）、底部「保存到新分组」（创建后自动移入）。入口：任务行按钮 + 右键。
5. ✅ 移除分组语义改为**保留任务**（默认），勾选「同时删除对话」走 `deleteSessions: true`。
6. ✅ 分组排序两模式 + `updatedAt` 模式改用 `lastActivityAt` + 手动排序切换引导。
   → 在 `updatedAt` 模式下拖拽分组会被**拒绝**并弹出引导气泡（§3.6）。引导气泡文案复刻
   WorkBuddy，但**未复刻「同一用户只提示一次」的记忆行为**：每次拒绝都提示一次。
   理由见 §3.6 的说明（不做 scope 记忆是刻意的取舍）。
7. ✅ 分组置顶（B1：含任务置顶与混合布局）。
   → 混合置顶列表、置顶/取消置顶、`pinOrder` 精确定位（`beforeId`）、**置顶区内跨类型拖拽调序**均已完成。
8. ✅ 分组完整编辑器：名称（32 宽度单位/去重/非法字符）、关联文件夹增删、设为主要、16 上限、失效徽标。

**验收**：新建分组 → 在分组内建任务 → 移到另一分组 → 移出分组（回到最近）→ 移除分组（任务仍在最近）→ 手动排序并重开应用后顺序保持。

### 阶段二：编辑器与密度（P1）

1. 分组完整编辑器（名称 + 关联文件夹 + 设为主要 + 移除 + 上限 16）。
2. 快速重命名弹窗。
3. 分组/最近分区「显示更多」与默认 N 条。
4. 折叠所有 / 展开所有；分区头右键菜单。
5. 关联文件夹失效检测与「已失效」徽标。
6. ✅ 搜索任务。实现为**弹窗**而非列表内过滤（见下方说明），`Ctrl+K` / `⌘K` 唤起，条目上限 50。
7. ✅ 拖拽（任务 ↔ 分组、分组调序、拖到置顶）。判定逻辑见 `web/src/sidebar-drag.ts`，
   与 React 解耦以便直接单测（`tests/sidebar.drag.test.js`）。

**验收**：给分组关联 2 个文件夹并设主要 → 重开应用后保持 → 删掉其中一个目录 → 打开编辑器看到「已失效」徽标且保存不自动移除。

### 阶段三：Worktree（P0，独立可并行）

Worktree 与三分区结构耦合度低（只依赖「主要文件夹」与「会话 cwd」），可以并行开发。

1. ✅ 服务端 `worktree` 领域（`server/worktree.js`）：`isGit` / `listLocalBranches` / `fetchBranches` /
   `createWorktree`（含失败回滚）/ `deleteWorktree` / `status`。
2. ✅ 命名规则实现（§6.2），在 `tests/worktree.test.js` 中用真 git 仓库固定断言。
3. ✅ 会话 `worktree` 字段落库 + 归组依据为 `sourceCwd`（`store.resolveOwnerCwd`）。
4. ✅ 草稿态 Worktree 芯片：分支选择器、开关、非 git 禁用、上限禁用。
5. ✅ 发送时创建 + 遮罩 + 失败回退。
6. ✅ 删除 Worktree 任务的三层确认 + 未提交改动警告。
7. ✅ 右侧工作台以 worktree 路径为根（`?sessionId=` 选根）。
8. ✅ Worktree 数量软提醒（§6.5）：25 阈值、每仓库每草稿一次、6 秒 warning toast、打开选择器刷新计数；
   计数口径改为 git 已注册 linked worktree 数（v1.3 补齐）。

**验收**：见 §10「Worktree」全部条目。

**实施中确认的两处有意偏离（与 §6.4 / §6.2 的字面描述不同，理由已核对 git 行为）**

| 项 | 文档原写法 | 实际实现 | 原因 |
| --- | --- | --- | --- |
| 分支列表过滤 | 「已被其它 worktree 占用的分支会被过滤掉」 | **不过滤**，仅标记 `occupied`（不展示徽标） | `git worktree add -b <task> <path> <base>` 会**新建**一个分支，基线分支不会被二次检出，因此任何已检出分支（包括仓库自身的 `main`）都始终可用。照抄过滤会把最常用的 `main` 整个从选择器里删掉——实测确认：过滤后 `main` 消失，创建直接失败 |
| worktree 父目录命名 | 「仓库目录名」（未说明子目录场景） | 取 `git rev-parse --show-toplevel` 的**仓库根**目录名 | 分组文件夹可能是仓库子目录（如 `packages/web`）。用子目录名会把同一仓库的多个分组散落到不同父目录下 |

`workbuddy/*` 任务分支仍然严格排除：拿任务分支再建一层 worktree 没有意义，且会让归属判断递归。

**仍明确不做（见 §6.8）**：批量清理向导、分支切换 dirty 三选一、独立「新建 Worktree」入口、远程分支丢失标记与虚拟滚动。

### 阶段四：规模化能力（P2）

1. ✅ 筛选（状态/时间）。见 §3.10；同时引入会话生命周期 `status`（`server/schema.js` 的
   `SESSION_STATUSES`，由 `runs.js` 在 `run:start` / 结算时维护）。
   判定与菜单交互抽到 `web/src/sidebar-filter.ts`，17 个单测覆盖「进行中家族」「今天按本地日界」
   「再次点击取消」等易错点。
2. ✅ 批量操作（全选 / 已选 N 项 / 批量归档 / 批量删除 / 进度条 / 可中止）。见 §3.11。
   判定与执行抽到 `web/src/sidebar-batch.ts`（23 个单测：可选中判定、全选三态、并发上限、
   协作式中止、四档结果文案）。服务端 `POST /api/sessions/batch` 逐条执行并逐条返回结果，
   单条失败不影响整批。**一处对 WorkBuddy 的有意偏离**：`pending` 视为可选（WorkBuddy 把它
   当运行中），否则新建任务永远无法批量删除。
3. ✅ 归档与恢复。`archivedAt` 落库；侧栏顶部「已归档的任务」入口支持搜索 / 恢复 / 永久删除。
   WorkBuddy 靠「设置 · 数据管理」恢复，OpenBuddy 没有设置页，因此必须有独立入口——
   否则批量归档等于把任务藏起来，与删除无法区分。
4. ✅ 状态聚合小旗标（分组头上的运行中/失败汇总）。见 §3.12。
   聚合与判定抽到 `web/src/sidebar-flags.ts`，18 个单测覆盖「固定优先级数组」「运行中并行桶」
   「展开不渲染」「统一徽标分支」等易错点。**两处对 WorkBuddy 的有意偏离/纠正**：
   ① `pending` 在 OpenBuddy 表示「创建后未运行」，映射为无旗标（否则每个新任务的分组都误报「待确认」）；
   ② 首版把 `resolveSectionStatusDisplay` 的第二个参数当成 `expanded`，行为正好相反（折叠不显示、
   展开才显示），浏览器验证时暴露后按真实签名重写。
   → **补上了此前自认未接入的两项**（§3.12.7）：`unread` 在跑完时置位、点开时清除、行内独立圆点；
   `failedSeenIds` 存服务端（有意偏离 WorkBuddy 的 `localStorage`）、上限 500 留最新、打开失败任务即记账。
   顺带修掉 `mergeMeta` 白名单漏掉 `unread` 的真实缺陷，并加逐字段往返测试兜住同类问题。
5. ✅ 悬停卡（更新于 X / 所属分组 / 工作目录）。见 §3.13。
   判定抽到 `web/src/task-hover-card.ts`，10 个单测覆盖「分组与工作目录共用一行」「分组优先」
   「`taskHoverCard.workspace` 是死键」「绝对时间而非相对时间」等易错点。
   浏览器实测：卡片内容 `新会话 / 本地电脑 / Worktree 清理测试组 / 更新于 22:20`，宽度 272px，
   移出即消失，切换行显示各自分组名。
6. ✅ 分区顺序拖拽。见 §3.14。
   判定抽到 `web/src/sidebar-sections-order.ts`，14 个单测覆盖「`pinned` 不在可重排集合」
   「未知键丢弃并补齐缺失」「先摘出再 splice」「中线上/下半段落点」「越界移动是 no-op」。
   浏览器实测（Playwright + 真实鼠标拖拽）：`置顶/最近/分组` → 拖 `分组` 到 `最近` 上半段
   → `置顶/分组/最近`，服务端持久化为 `["pinned","groups","recent"]`；反向拖回同样生效；
   刷新后顺序保持；`置顶` 无拖动手柄。
7. ✅ 会话数量上限提示。见 §3.15。
   **重要发现**：WorkBuddy 5.14.1 只发布了弹窗文案与组件，`openMaxSessionsDialog` 全量 asar
   仅 3 处（定义/解构/传参）且**无任何调用**，也不存在任何上限常量——数值不可复刻。
   因此文案逐字移植、上限值为本项目自有选择（500，可用 `OPENBUDDY_MAX_SESSIONS` 覆盖）。
   接口实测：满额时 `POST /api/sessions` 返回 409 且正文与弹窗文案完全一致；归档 1 条后
   创建成功（201）。UI 实测：409 时出现弹窗而非 toast，标题/正文/按钮逐字一致，仅一个
   「知道了」，关闭后草稿保留在输入框。
8. ⬜ worktree 批量清理向导（§6.8 已明确首版不做）。

**验证环境备注**：进度条与取消的中途态需要「慢批量」才能观察。实测用一个**只给
`POST /api/sessions/batch` 加固定延时**的透明转发代理（不改任何产品代码），把每批请求拖到
4–12 秒，从而稳定截到 `(0/25)`→`(5/25)` 的递增过程与取消后的「剩余 15 项已跳过」toast。
顺带确认：并发上限确实生效——每次取消时 `completed` 都恰好停在上限（归档 5）。

---

## 10. 验收清单（逐条可测）

### 结构
- [x] 空列表时三个分区都显示各自的空态文案，且「拖到此处置顶」不可点击。
  → 实测分区顺序 `置顶 > 最近 > 分组`；置顶区文案 `拖到此处置顶` 且不是 button（无点击语义）；
  最近区 `暂无任务`；**分组区例外**：显示 `还没有分组` + 说明 + 「新建分组」按钮，不是
  `暂无任务`/`点击上方按钮开始新任务`（见下方「§3.2 空态的已知偏离」）。
- [x] 置顶、最近、分组三个分区顺序固定为 `置顶 → 最近 → 分组`（首次启动默认值）。
  → 可自定义后不再是「固定」，见「分区顺序拖拽」一节；`置顶` 恒在首位。
- [x] 分组默认折叠状态为「展开」，折叠后计数仍显示。
  → 实测 `.project-sessions` 默认存在；折叠后计数仍为 `1`。

> **§3.2 空态的已知偏离（诚实记录）**：分组区为空时用的是 OpenBuddy 自己的
> `还没有分组 / 添加一个本地目录… / 新建分组`，而 §3.2 规格写的是 WorkBuddy 的
> `暂无任务` + `点击上方按钮开始新任务`。后者是**会话列表**的空态（`conversation.empty.*`），
> 用在「一个分组都没有」的场景会误导（此时确实没有「上方按钮」可点，主按钮是左侧的
> 「新建分组」）。此处保留偏离，未按规格改。

### 归属
- [x] 未归组任务只出现在「最近」，不出现在任何分组。
- [x] `hideOtherSectionsInRecent = true`（默认）时，归组任务不出现在「最近」。
  → 实测「最近」只有 `未归组任务`。
- [x] 关闭该开关后，归组任务同时出现在分组与「最近」。
  → 实测关闭后「最近」变为 `已归组任务 + 未归组任务`。
- [x] 移出分组的任务立刻出现在「最近」顶部（按 `updatedAt` 排序）。
- [x] 移除分组后，其任务全部进入「最近」，数量与移除前一致。
  → 接口级断言：`detachedSessionIds` 覆盖全部任务，`projectId` 变 `null`，且脱离后仍能跑完一轮。

### 排序
- [x] `updatedAt` 模式下，有任务更新的分组自动上浮。
- [x] 仅改分组名不会让分组上浮（验证用的是 `lastActivityAt` 而非 `updatedAt`）。
- [x] `manual` 模式下拖拽后刷新页面顺序不变。
- [x] 从 `updatedAt` 切到 `manual` 时，初始顺序沿用当前展示顺序（不跳变）。
  → v1.2 补齐。两条入口（排序菜单、拒绝拖拽的引导气泡）都要传 `groupOrder`，服务端
  `store.freezeGroupOrder()` 冻结；实测 fixture 让 `sortOrder` 与活动顺序完全相反时
  切换前后列表不变、持久化 `0/1/2`、刷新后不变；破坏性验证见 §3.6。
- [x] 在 `updatedAt` 模式下尝试拖拽时弹出引导气泡且未真正移动。
- [x] 点「切换为手动排序」后，分组排序菜单显示「手动排序」，此时再拖即生效。


### 拖拽

> 本轮用 Playwright 的 `dragTo` 在真实 Chromium 里跑通了**手势**（此前几轮只能单测判定函数，
> 因为 CDP 的合成鼠标事件不产生 `dragstart`）。10 项全 PASS，脚本见
> `tests/manual/verify-drag-ui.mjs`。

- [x] 任务拖到**另一个分组**的标题行 → 加入该分组（折叠态同样生效）。
  → 实测 `projectId` 由 `null` 变 `prj_beta`。
- [x] 任务拖到**自己所在分组**的标题行 → 无任何变化（不刷新活动时间、列表不跳动）。
  → 实测前后 `lastActivityAt` 完全相等。
- [x] 任务拖到**折叠**的分组行上 → 加入该分组（不需要先展开）。
  → 先断言 `.project-sessions` 已消失，再拖，`projectId` 变 `prj_alpha`。
- [x] 任务拖到「最近」的**某条任务行**上 → 脱离分组，出现在「最近」。
- [x] 任务拖到「置顶」空白处 → 追加到置顶区末尾。
  → 实测 `pinned: true`、`pinOrder: 0`。
- [x] 任务拖到置顶区某条目上 → 插到该条目前/后（线在对应一侧）。
  → 接口层已覆盖（`beforeId` 插入 + 后续序号下移）。
- [x] 分组在手动模式下拖到另一分组的上/下边缘 → 顺序改变，插入线出现在对应一侧。
  → 实测 `组甲>组乙` 拖到 `组甲` 上缘后变为 `组乙>组甲`。
- [x] 分组拖到两个分组之间的**空隙** → 无任何变化（不会误置顶）。
  → 实测两条越界路径（落到别的分组**主体**、落到「最近」分区头）都不改顺序、不增加置顶。
- [x] 拖动过程中源行 `opacity` 变淡，落点显示 2px 高亮线。
  → 实测 `dragstart` 后 `<aside class="sidebar ... is-dragging-active">`。

> 触摸设备仍不可用（原生 HTML5 DnD 不产生触摸事件），见文末 §10 兼容/限制说明。

### 置顶
- [x] 置顶项出现在置顶区，且从原分区移除。
- [x] 置顶区可跨类型拖拽调序（任务与分组混排）。
  → 落点判定 20 个单测覆盖，`store.setPinned(beforeId)` 与 `reorderPinned` 均有接口级断言。
- [x] 取消置顶后回到原分区，位置按该分区排序规则重新计算。
- [x] 取消置顶后剩余置顶项的 `pinOrder` 收紧为连续序号（不留空洞）。
  → 实测取消唯一置顶项后 `pinOrder` 集合为空（原 `[0]`），无残留洞。


### 搜索

> 实测脚本：`tests/manual/verify-search-ui.mjs`（22 项）+ `tests/manual/verify-search-keys.mjs`（8 项），
> 真实 Chromium 驱动。

- [x] 侧栏搜索按钮与 `Ctrl+K` 都能打开弹窗，打开即聚焦输入框。
- [x] 在消息输入框内按 `Ctrl+K` **不**打开搜索（不打断正在写的草稿）。
  → 实测输入框里打「草稿」后按 `Ctrl+K`，弹窗数 0、输入框仍是 `草稿`。
- [x] 打开时显示「最近任务」，按活动时间倒序。
- [x] 搜「迁移」命中标题含该词的任务；命中词高亮。
- [x] 搜「备份 迁移」只命中同时含两词的任务（多词 AND、词序无关）。
- [x] 大小写不敏感：搜 `MIGRATE` 能命中 `Migrate the store`。
  → **v1.2 修复**：原来结果行标题被 `normalize()` 转成小写显示（`migrate the store`），
  现已保留原文大小写；见 §3.9。
- [x] 命中位置靠前的任务排在更近期的任务之前。
- [x] 搜索**不**匹配消息正文（把关键词只写进对话内容里，搜不到）。
  → 实测把「迁移」只写进 `messages[].content` 的任务不出现在结果里。
- [x] 每个结果行显示所属分组名；未归组任务显示斜体「最近」。
- [x] 已归档/临时任务不出现在结果里。
- [x] `↑`/`↓` 循环切换高亮，到底部回顶部。→ 实测 `0→1→2→0`，再 `↑` 回 `2`。
- [x] `Enter` 打开当前高亮任务；若其分组已折叠，会自动展开并滚到可见。
  → **v1.2 修复**：原先只滚不展开（折叠分组的命中打开后行仍不可见）。现在 `App` 每次打开
  命中都会递增 `revealTick`，`Sidebar` 据此展开该任务所属分组——用 tick 而不是监听
  `activeSessionId`，否则「重新打开同一个任务」时 id 没变、不会触发。实测折叠态打开后
  `.project-sessions` 重新出现。
- [x] `Esc` 关闭弹窗且不改变当前会话。
- [x] 无结果时显示「没有匹配的任务」+ 提示只匹配标题。
- [x] 超过 50 条结果时显示「仅显示前 50 个」。→ 实测 63 条 fixture 显示该提示。

### 筛选
- [x] 侧栏顶栏漏斗按钮打开筛选面板；有条件生效时按钮出现小圆点。
- [x] 面板含「筛选状态」6 项与「筛选时间」4 项，顺序与文案与 WorkBuddy 一致。
- [x] 选「进行中」能命中状态为 `running` / `connecting` 的任务（家族匹配，最易错的规则）。
- [x] 选「进行中」也能命中 `planning`；选「规划中」同样命中 `planning`。
- [x] 状态单选：点另一项会替换而非累加。
- [x] 再次点击已选中的状态即取消（回到「全部状态」）。
- [x] 时间单选；再次点击已选中项即取消。
- [x] 「今天」按本地日界（凌晨 0 点），不是 UTC 零点。
- [x] 「最近 7/30 天」是 `now - N 天` 的滑动窗口，不是从今天零点起算。
- [x] 时间筛选按任务最后更新时间（`updatedAt`）判定，与列表排序口径一致。
- [x] 状态与时间为 AND 关系。
- [x] 分组计数随筛选变化（不会是「计数 3 但只显示 1 条」）。
- [x] 筛选导致某个分组无任务时显示「没有匹配的任务」，而非「还没有任务，点击 + 开始」。
- [x] 「最近」分区因筛选变空时显示「没有匹配的任务」。
- [x] 「重置筛选条件」仅在有条件时可用；点击后两个条件都清空、列表恢复。
- [x] 会话状态生命周期：新建即 `pending`，`run:start` 变 `working`，正常收尾 `completed`，异常或手动停止 `failed`。
- [x] 状态落盘，重启后保留。
- [x] 点面板外部或 `Esc` 关闭面板。

### 批量操作
- [x] 侧栏顶部「批量操作」按钮进入批量模式；再点一次退出（`aria-pressed` 同步）。
- [x] 批量模式下任务行变成复选框，行内「移动/置顶/删除」按钮隐藏。
- [x] 点整行任意位置都能选中/取消，键盘 `Space` / `Enter` 同样有效。
- [x] 运行中（`working` / `planning` / `activeRuns`）的任务不可选，悬停提示「该任务正在运行中，请结束后再操作」。
- [x] 未运行过的新任务（`pending`）**可以**被批量删除（与 WorkBuddy 有意偏离，见 §3.11）。
- [x] 分组头出现群组全选；本组无可选任务时不显示。
- [x] 底部批量条显示「全选 (n)」与已选数量，`归档` / `删除` 在未选中时禁用。
- [x] 全选框三态：全部选中为勾选、部分选中为半选、一个都没选为空。
- [x] 列表中存在运行中任务时，全选框不会显示为「已全选」。
- [x] 筛选生效时，全选只影响当前可见的任务。
- [x] 归档确认文案为「确认归档 N 项任务？」，删除为「确认删除 N 项任务？」。
- [x] 执行期间显示「正在处理，请勿关闭页面（completed/total）」与「取消」，两个动作按钮暂时消失。
- [x] 点「取消」后，未开始的任务被跳过并计入「剩余 K 项已跳过」，不报为失败。
  → 实测：20 项全选、点归档后立即取消，进度条停在 `(5/20)`（正好等于归档并发上限），
  toast 为 `已中止批量归档，已归档 5 项，0 项失败，剩余 15 项已跳过`。
- [x] 进度条是**实时递增**而非只显示 0/total：实测截到 `(0/25)`、`(5/25)`、`(5/28)`、`(15/28)`、`(25/28)` 等多帧。
- [x] 取消是**协作式**：取消后已启动的任务仍跑完并计入成功，未启动的才计入跳过。
- [x] 结果 toast 分四档：中止 / 全失败 / 部分失败 / 全部成功。
- [x] 归档后任务从所有分区消失，顶部「已归档的任务」徽标数量 +N。
- [x] 「已归档的任务」可搜索、可恢复（回到原分组）、可永久删除。
- [x] 恢复后任务回到原分组，且不会因为归档而跳到组内最前（`updatedAt` 未被改写）。
- [x] 归档不删除消息体。
- [x] `Esc` 两级：有选择时先清空选择，再按一次退出批量模式。
- [x] 单条任务失败不影响整批（服务端逐条返回结果）。
- [x] 批量删除某个任务不会连带删除同组的其他任务。

### 悬停卡
- [x] 指针在任务行停留 400ms 后出现卡片；移出立即消失。
- [x] 卡片宽度 272px，锚在行的左下方，且不拦截行上的点击。
- [x] 标题最多两行后省略。
- [x] 「本地电脑」行始终存在。
- [x] **分组与工作目录共用一行，且分组优先**（§3.13.2）。
- [x] 分组行是裸名字，没有「所属分组：」前缀（该键为死键）。
- [x] 时间行是绝对时间（当天 `HH:mm`，更早带日期），不是「3 小时前」。
- [x] 无可用时间戳时不渲染空的时间行。
- [x] 滚动或窗口尺寸变化会关闭卡片（避免停在错误位置）。
- [x] 切换任务行时显示各自的标题与分组名（不缓存上一张）。
- [ ] 分支行与「复制分支名」按钮（未复刻，§3.13）。

### 校验
- [x] 16 个汉字名称被拒（宽度 32，允许）；17 个汉字被拒。
  → 实测：17 个汉字触发 `分组名称超出字数上限（最多 32 个半角字符或 16 个汉字）`；
  16 个汉字（宽度 32）无错误提示。单测同时锁定 32/33 个 ASCII 边界。
- [x] 分组重名被拒（含前后空格差异应视为重名）。
  → 实测「搜索组」与 `  搜索组  ` 都提示 `已存在同名分组，请换一个`。
- [x] 关联 17 个文件夹被拒，第 17 次点击「添加文件夹」按钮即为禁用态。
  → 实测加到 16 行后输入框与按钮同时禁用，`title="已达到 16 个文件夹上限"`，计数 `16 / 16`。
- [x] 移除最后 1 个关联文件夹后被拒（至少保留 1 个）。
  → 实测把所有文件夹移除后提交，报 `请至少关联一个文件夹`，分组未创建。

### 危险操作
- [x] 「移除分组」确认按钮为危险色，默认不勾选「同时删除对话」。
  → **v1.2 补齐**：原先弹窗根本没有这个勾选框（文档标了 ✅ 但 UI 缺失，见 §4.6 的说明）。
  实测默认未勾选、确认按钮为 `.btn-danger`。
- [x] 未勾选时任务数不变、消息不丢。
  → 实测发送 `{"deleteSessions":false}`，5 条任务全在，仅被移除分组的任务 `projectId` 变 `null`。
- [x] 勾选时二次确认文案包含将被删除的会话数量。
  → 勾选后正文即时变为 `该分组下有 3 个任务，移除分组后这些任务将被同时删除，确认移除？`，
  实测发送 `{"deleteSessions":true}`，3 条被删、保留组的 2 条不受影响。
- [x] 删除运行中的任务时，先停止内核进程再删除。
  → `DELETE /api/sessions/:id` 在 `store.deleteSession` 之前调用 `runs.stop`（`server/app.js`）。

### Worktree
- [x] 分组主要文件夹是 git 仓库时，点 `+` 后输入框工具栏出现 Worktree 芯片。
- [x] 主要文件夹不是 git 仓库时，开关禁用并提示「初始化 Git 仓库以启用 Worktree」。
- [x] 分支列表过滤掉了 `workbuddy/*`（基线分支即使已被检出也**不过滤**，见 §9 阶段三的两处偏离说明）。
- [x] 打开开关并发送后，出现遮罩「正在创建独立工作区 / 代码和环境一起搬，大项目稍等一下...」，期间发送按钮禁用。
- [x] 目录名符合 `<slug>-<8位hex>`，分支名符合 `workbuddy/<dirName>`。
- [x] 创建成功后会话 cwd 指向 worktree 路径，源目录未被修改（`git status` 干净）。
- [x] **创建失败时任务仍被创建**，使用原目录，toast「Worktree 创建失败，已回退为普通任务。」。
- [x] 失败后磁盘上**没有**残留半成品目录与残留分支。
- [x] worktree 任务仍然显示在**原分组**下，而不是掉进「最近」。
- [x] 清空 localStorage 后重开应用，worktree 任务仍留在原分组（验证归属信息在服务端）。
- [x] 删除 worktree 任务时，标题为「确认删除任务？」，且「同时删除 Worktree 分支和文件」**默认不勾选**。
- [x] 不勾选时，任务消失但 worktree 目录与分支仍在磁盘上。
- [x] 勾选且有未提交改动时，出现红字「删除 Worktree 会丢失未提交改动」及增删行数明细。
- [x] 勾选且删除成功时，worktree 目录与 `workbuddy/*` 分支都被清理。
- [x] 清理失败时 toast「任务已删除，Worktree 分支和文件删除失败」，任务列表已不含该项。
  → 实测：让任务分支被另一个 worktree 占用后走真实 UI 删除，toast 文案一致；
  同时确认任务记录已从列表移除，而分支与 worktree 目录仍在磁盘上（记录先删、清理后失败）。
- [x] `?deleteWorktree=1` 与 `body: {deleteWorktree:true}` 行为一致。
  → 修复前 `=1` 被静默忽略：接口返回 `worktreeDeleted:false` 且 `worktreeError:null`，
  看起来像「清理成功」。已在 `server/app.js` 同时接受 `true` / `1`，并加接口级测试锁定。
- [x] 达到 50 个后，开关禁用并提示上限文案。
- [x] 该仓库已注册 linked worktree 数 ≥ 25 且 < 50 时，打开 Worktree 开关弹出 warning toast，
  文案为 `Worktree 任务工作区即将达到上限（{count}/50），可清理闲置任务，释放空间后再新建。`，6 秒自动消失。
  → 实测 `tests/manual/verify-worktree-warning.mjs`（真实 git 仓库 + 25 个 linked worktree，6/6）：
  文案 `（25/50）` 逐字匹配、约 6 秒自动消失；单测 `tests/worktree.rules.test.js` 锁定阈值/边界/文案。
- [x] 同一草稿里关掉再打开开关不重复提醒；关闭重开草稿或切换分组后重新提醒；< 25 不提醒。
  → 同上（24 个 worktree 的对照组不弹；同草稿切换开关无第二次 toast）。
- [x] 打开分支选择器会刷新计数（从 24 变 25 后重开选择器即触发提醒）。
  → 同上（脚本在草稿打开后手工 `git worktree add` 第 25 个，重开选择器触发提醒）。
- [x] `/api/worktrees/count` 的 `count` 来自 `git worktree list --porcelain`（手工创建的 worktree 也计入），
  非 git 目录回退为会话数。
  → 单测 `tests/worktree.test.js`：`parseLinkedWorktreeCount`、`countWorktrees`（手工 `worktree add` 后计数 +1）。
- [x] 探测超时与「不是 git 仓库」区分开（§6.9）：超时提示重试，普通目录才提示 `git init`。
- [x] `node --test tests/*.test.js` 在 16 核满载下连跑 5 轮全部通过（修复前 5 轮里失败 3 轮）。
- [x] 右侧工作台（文件夹/变更/产物）在 worktree 会话中以 worktree 路径为根。

### 状态聚合小旗标
- [x] 折叠的分组头显示旗标；**展开的分组头一律不显示**（`Hr` 的 `if (!collapsed) return`）。
- [x] 有失败任务的分组显示实心三角，颜色为 `--danger`，tooltip「有任务失败，点击打开」。
- [x] 有运行中任务的分组显示 spinner，颜色为 `--accent`，tooltip「有任务进行中，点击打开」。
- [x] `planning` 归入运行中家族，与 `working` 同样显示 spinner。
- [x] 同时有失败与运行中时，折叠态显示失败三角（默认路径下主导旗标优先，见 §3.12.3）。
- [x] 只有已完成任务的分组不显示任何旗标。
- [x] 旗标没有数字计数（与 `SectionStatusFlagInner` 一致，见 §3.12.4）。
- [x] 点击旗标会展开分组、展开预览并滚动到第一个触发该旗标的任务行。
- [x] 点击旗标不会同时触发分组头的折叠切换。
- [x] `Enter` / `Space` 等价于点击旗标。
- [x] 新建任务（`status: 'pending'`）的分组**不显示**「待确认」（语义差异，见 §3.12.6）。
- [x] 旗标统计基于分组**全部**任务，不受筛选影响（筛选隐藏了失败行也仍显示失败旗标）。

### 未读与「已看过失败」（§3.12.7）
- [x] 新建任务 `unread: false` —— 刚建的任务不算「对你是新的」。
- [x] 一轮结束（完成 / 失败 / 被停止）后 `unread` 置为 `true`，且这是**唯一**的置位点。
- [x] 点击打开任务后 `unread` 变为 `false`，行上的未读圆点消失。
- [x] 未读圆点与左侧状态色点**分离**，二者可同时存在（已完成 + 未读）。
- [x] 标记已读**不修改** `updatedAt`，不会因一次点击而让侧栏重排（接口级断言）。
- [x] 打开一个 `status === 'failed'` 的任务会记入 `failedSeenIds`。
- [x] 一条失败被看过、但同组还有另一条未看过时，分组头**仍显示**失败旗标。
- [x] 同组所有失败都被看过之后，折叠态的分组头不再显示失败旗标。
- [x] `failedSeenIds` 在刷新后保持（存在 state 文件里，不是组件状态）。
- [x] 上限 500，裁剪时保留**最新**的 id（接口级断言：520 条 → 保留后 500 条）。
- [x] `PUT /api/sidebar/failed-seen` 为整集合替换，重复提交幂等；`ids` 非数组返回 400 且不清空已有集合。
- [x] 重复 id、空串、非字符串在写入时被丢弃。
- [x] `mergeMeta` 白名单漏字段这类缺陷由 `tests/events.merge.test.js` 兜住（逐字段往返）。
- [x] 白名单结构性审计（§3.12.8）：`Session` / `SessionMeta` / `store.sessionMeta()` / `mergeMeta`
      四份清单两两一致，差额仅 `id` / `messageCount` / `handle` / `messages` 且有明确理由。
- [x] 审计有效性已做破坏性验证：删掉 `unread` 合并行、以及新增字段不入白名单，均能失败并点名字段。
- [ ] 「后台自动化按 `automationId` 只算最新一条」——OpenBuddy 无后台自动化。
- [ ] `EnableUnifiedBadge` 徽标系统本身（仍走默认路径，见 §3.12.3）。

### 分区顺序拖拽
- [x] `置顶` **没有**拖动手柄；`最近` / `分组` 各有一个（hover / 聚焦 / 拖动中才显形）。
- [x] 拖动时源分区头半透明，目标头上/下缘出现 2px 插入线。
- [x] 拖到目标头上半段 → 插到它前面；下半段 → 插到它后面。
- [x] 拖拽后顺序立即生效，并持久化到服务端 `settings.sidebar.sectionOrder`。
- [x] 刷新页面后顺序保持。
- [x] 服务端只保存可重排的 `recent` / `groups`，`pinned` 每次由 `normalizeSectionOrder` 强制前置
      （持久化的值无法把置顶挪走）。
- [x] 损坏值（未知键、重复键、`null`）被丢弃而不是合并，缺失分区自动补齐，不会有分区消失。
- [x] 拖动 `置顶`、拖到 `置顶` 上、拖到自己身上均为 no-op，不发请求。
- [x] 顺序与当前一致时不发请求（`isSameSectionOrder` 预判）。
- [x] 写入失败时回滚到上一个顺序并 toast。
- [ ] 移动端触摸拖拽（原生 HTML5 DnD 不支持触摸，桌面端已覆盖）。

### 会话数量上限提示
- [x] 达到上限时 `POST /api/sessions` 返回 409，正文为
      `您已达到最大会话数量限制，请先归档或删除一些会话后再创建新会话。`
- [x] 客户端识别该文案后**弹窗**而非 toast；标题、正文、按钮与 `conversation.maxSessions.dialog.*`
      逐字一致。
- [x] 弹窗**只有一个**「知道了」按钮；Esc、✕、按钮三者行为等价。
- [x] 关闭弹窗后已输入的草稿仍保留在输入框。
- [x] 计数**排除已归档**任务；归档一条后即可继续创建（实测 409 → 归档 → 201）。
- [x] 其它 409（worktree 上限、内核不可用）仍走 toast，不会被误判为会话上限。
- [x] 上限值可用 `OPENBUDDY_MAX_SESSIONS` 覆盖（仅接受正整数），用于验证。
- [ ] 「上限值本身」无法与 WorkBuddy 对齐：该版本不存在任何上限常量，弹窗也没有调用点（见 §3.15）。

### 兼容
- [x] v1 数据升级后，分组顺序与升级前视觉一致，且没有任务掉进「最近」。
  → 实测（`tests/manual/verify-search-ui.mjs`）：v1 fixture 两个分组升级后 `sortOrder` 复现原
  `createdAt` 倒序（`A,B`），两条任务保留；其中指向不存在分组的任务 `projectId` 归 `null`
  而不是消失。另生成 `openbuddy.json.v1-backup-<时间戳>`。
- [x] 升级失败时保留 `openbuddy.json.v1-backup-*` 并以 v1 只读运行。
  → 实测（拦截备份写入使其抛错）：`store.readOnly === true`，原文件字节完全未变。
- [x] 右侧工作台（文件夹/变更/产物）在分组有多个文件夹时，仍以「主要文件夹」为根。
  → 实测 `GET /api/projects/:id/tree` 列出的是主要文件夹内容，不含次要文件夹。

### §10 小结：仍未勾选的 5 条

全部为「明确不复刻」或「无法对齐」，**不是实现缺口**：

| 条目 | 原因 |
| --- | --- |
| 悬停卡的分支行 / 复制分支名 | §3.13 未复刻 |
| 后台自动化 `automationId` 去重 | OpenBuddy 无后台自动化 |
| `EnableUnifiedBadge` 徽标系统 | 走默认路径，见 §3.12.3 |
| 移动端触摸拖拽 | 原生 HTML5 DnD 不支持触摸 |
| 「会话上限值本身」 | WorkBuddy 该版本无上限常量（§3.15） |

---

## 11. 明确不复刻的部分

避免范围蔓延，以下 WorkBuddy 能力**不在本次对齐范围**：

| 能力 | 原因 |
| --- | --- |
| 云端分组（`transport: cloud`） | OpenBuddy 是本地单机工具，无服务端 |
| 资料库文件夹（`space_library_folders`） | 依赖云端资料库 |
| 团队成员、项目（团队协作） | 与本地工作台定位冲突 |
| 定时任务挂载到分组 | 无定时任务子系统 |
| 助理 / Buddy 分组 | 无多助理概念 |
| Claw 分组合并逻辑 | 无对应产品形态 |
| 归档任务 | ~~优先级最低，可后续独立迭代~~ **已实现（阶段四第 3 项）**，此行为残留，不再是缺口 |
| 搜索的「分组 / 资料库 / URL」结果类型 | 本次搜索只匹配任务标题。分组名已在侧栏可见，资料库与 URL 依赖云端；做多类型分栏会引入 WorkBuddy 那套 `descriptors` 抽象，收益不抵复杂度 |
| 搜索消息正文 | 见 §3.9：正文按会话存储、体量大，逐键全扫会卡，且命中的标题无法说明原因 |
| Worktree 批量清理向导、分支切换 dirty 三选一、独立「新建 Worktree」入口 | 见 §6.8，涉及大量 git 风险判断，首版只做创建/删除/上限 |

---

## 附录 A：WorkBuddy 原始 DDL（证据留存）

```sql
CREATE TABLE spaces (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    name TEXT NOT NULL,
    primary_folder_path TEXT,
    create_folder_path TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    transport TEXT NOT NULL DEFAULT 'local',
    conversation_origin TEXT,
    deleted_at INTEGER NOT NULL DEFAULT -1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    source_kind TEXT,
    last_activity_at INTEGER,
    primary_library_node_id TEXT
);

CREATE TABLE space_folders (
    space_id TEXT NOT NULL,
    path TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'local',
    display_name TEXT,
    PRIMARY KEY (space_id, path)
);

CREATE TABLE space_library_folders (
    space_id TEXT NOT NULL,
    library_space_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'folder',
    sort_order INTEGER NOT NULL DEFAULT 0,
    name TEXT,
    PRIMARY KEY (space_id, node_id)
);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    cwd TEXT NOT NULL,
    user_id TEXT NOT NULL,
    title TEXT,
    custom_title TEXT,
    status TEXT NOT NULL DEFAULT 'Pending',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_activity_at INTEGER,
    deleted_at INTEGER,
    is_playground INTEGER NOT NULL DEFAULT 0,
    ...
    project_id TEXT
);

CREATE TABLE workspaces (          -- 历史「工作目录」表，仅记录最后打开时间
    path TEXT PRIMARY KEY,
    last_opened_at INTEGER NOT NULL
);
```

**表结构读出的三个关键事实**

1. `spaces` 用 `deleted_at = -1` 表示未删除、软删用时间戳 → 分组是**软删除**，这支撑了「移除分组但保留任务」。
2. `spaces.sort_order` **可为 NULL** → 对应 `manual` 排序里「null 排后面」的规则，说明排序是历史渐进演进的。
3. `sessions` 只用 `cwd` + `project_id`，**没有分组外键约束** → 任务与分组是弱关联，允许 `project_id` 为空，这正是「最近」分区存在的前提。

## 附录 B：文案清单（可直接落 i18n）

| 键 | 中文 |
| --- | --- |
| `sidebar.section.pinned` | 置顶 |
| `sidebar.section.recent` | 最近 |
| `sidebar.section.groups` | 分组 |
| `sidebar.section.newGroup` | 新建分组 |
| `sidebar.section.collapseAll` | 折叠所有分组 |
| `sidebar.section.expandAll` | 展开所有分组 |
| `sidebar.section.pinnedEmptyHint` | 拖到此处置顶 |
| `sidebar.section.noTask` | 暂无任务 |
| `sidebar.section.noTaskHint` | 点击上方按钮开始新任务 |
| `sidebar.section.showMore` | 显示更多 |
| `sidebar.section.morePinned` | 更多置顶 |
| `sidebar.section.lessPinned` | 收起置顶 |
| `sidebar.section.searchPlaceholder` | 搜索任务 |
| `sidebar.section.searchCount` | 搜索到 {count} 个任务 |
| `sidebar.groupSort.title` | 分组排序 |
| `sidebar.groupSort.byUpdatedAt` | 更新时间排序 |
| `sidebar.groupSort.byUpdatedAtTip` | 按组内任务最新更新时间自动排序，不支持拖拽调序 |
| `sidebar.groupSort.manual` | 手动排序 |
| `sidebar.groupSort.manualTip` | 保持自定义顺序，可拖拽调序 |
| `sidebar.groupSort.guideTitle` | 想拖动分组调整顺序？ |
| `sidebar.groupSort.guideDesc` | 当前按更新时间排序。切换为"手动排序"后，即可拖动分组调整顺序。 |
| `sidebar.recent.hideOther` | 隐藏其他分区的任务 |
| `sidebar.recent.hideOtherTip` | 开启后，已加入分组的任务和置顶任务不再出现在「最近」中 |
| `group.menu.newTask` | 新建任务 |
| `group.menu.edit` | 编辑分组 |
| `group.menu.rename` | 重命名 |
| `group.menu.openFolder` | 打开文件夹 |
| `group.menu.copyPath` | 复制路径 |
| `group.menu.pin` | 置顶 |
| `group.menu.unpin` | 取消置顶 |
| `group.menu.remove` | 移除分组 |
| `group.editor.createTitle` | 新建分组 |
| `group.editor.editTitle` | 编辑分组 |
| `group.editor.desc` | 分组可用于整理你的任务列表，还可关联文件夹，让 OpenBuddy 参考已有资料，并将生成的产物文件保存到该文件夹 |
| `group.editor.nameLabel` | 分组名称 |
| `group.editor.namePlaceholder` | 输入分组名称 |
| `group.editor.nameDuplicate` | 已存在同名分组，请换一个 |
| `group.editor.nameTooLong` | 分组名称超出字数上限 |
| `group.editor.foldersLabel` | 关联本地文件夹 |
| `group.editor.foldersHint` | OpenBuddy 可参考文件夹内已有资料，并将生成的产物文件优先保存到该文件夹内 |
| `group.editor.addFolder` | 添加文件夹 |
| `group.editor.setPrimary` | 设为主要 |
| `group.editor.setPrimaryHint` | 优先参考此文件夹，优先将生成的产物文件保存到此文件夹内 |
| `group.editor.removeFolder` | 移除 |
| `group.editor.primaryBadge` | 主要 |
| `group.editor.limitReached` | 已达到 {max} 个文件夹上限 |
| `group.editor.invalidBadge` | 已失效 |
| `group.editor.invalidHint` | 该关联文件夹已不存在（可能被删除、移动，或所在磁盘未挂载）；保存不会自动移除，可手动移除或重新选择 |
| `group.editor.createFailed` | 创建分组失败，请重试 |
| `group.editor.updateFailed` | 保存分组失败，请重试 |
| `group.rename.title` | 重命名分组 |
| `group.rename.subtitle` | 仅修改显示名称，不会改变实际文件夹路径 |
| `group.rename.empty` | 分组名称不能为空 |
| `group.rename.illegalChars` | 名称不能包含 `\ / : * ? " < >` 与竖线 |
| `group.rename.tooLong` | 名称不能超过 255 个字符 |
| `group.rename.reservedName` | 该名称为系统保留名，请换一个 |
| `group.rename.duplicate` | 同级分组不能重名 |
| `group.rename.success` | 分组已重命名 |
| `group.rename.failed` | 重命名失败 |
| `group.keep.success` | 分组已保存 |
| `group.keep.successNamed` | 已保存到分组「{name}」 |
| `group.keep.failed` | 保存到分组失败，请重试 |
| `group.remove.title` | 移除分组 |
| `group.remove.confirm` | 确认移除 |
| `group.remove.content` | 确认后将从列表中移除该分组，请确认是否移除？ |
| `group.remove.contentWithTasks` | 该分组下有 {count} 个任务。移除分组后这些任务将保留，可在「最近」中继续查看。 |
| `group.remove.deleteConversations` | 同时删除该分组下的所有对话 |
| `group.remove.success` | 移除成功 |
| `group.remove.failed` | 移除失败，请重试 |
| `group.move.title` | 分组 |
| `group.move.none` | 不选择分组 |
| `group.move.createNew` | 保存到新分组 |
| `group.move.empty` | 暂无分组 |
| `group.move.success` | 移动成功 |
| `group.move.added` | 已添加至分组 |
| `group.move.failed` | 移动失败，请重试 |
| `group.move.notSupported` | 当前环境不支持分组功能 |
| `group.sort.failed` | 排序失败，请重试 |
| `group.pin.failed` | 操作失败，请重试 |
| `group.folderNotExist` | 文件夹不存在，可能已被重命名或删除 |

### 附录 B.2 Worktree 文案

| 键 | 中文 |
| --- | --- |
| `worktree.useForThisTask` | 本次使用 Worktree |
| `worktree.enableHint` | 启用后，OpenBuddy 会基于所选分支为任务创建独立工作区，避免直接修改原工作目录中的文件。 |
| `worktree.enableInfo` | 了解 Worktree 模式 |
| `worktree.localBranches` | 本地分支 |
| `worktree.remoteBranches` | 远程分支 |
| `worktree.noBranches` | 未找到分支 |
| `worktree.searchBranch` | 搜索分支 |
| `worktree.fetchRefresh` | 拉取更新 |
| `worktree.fetchSucceeded` | 分支列表已更新 |
| `worktree.fetchFailed` | 拉取分支失败，请重试。 |
| `worktree.remoteMissingHint` | 远程分支已丢失 |
| `worktree.initGitHint` | 初始化 Git 仓库以启用 Worktree |
| `worktree.creating.title` | 正在创建独立工作区 |
| `worktree.creating.description` | 代码和环境一起搬，大项目稍等一下... |
| `worktree.createFailed` | 无法准备 Worktree，请重新选择分支，或关闭 Worktree 后重试。 |
| `worktree.createFailedFallback` | Worktree 创建失败，已回退为普通任务。 |
| `worktree.countWarning` | Worktree 任务工作区即将达到上限（{count}/{cleanupLimit}），可清理闲置任务，释放空间后再新建。 |
| `worktree.limit.sendDisabledTooltip` | 已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。 |
| `worktree.copyBranch` | 复制 Worktree 分支名 |
| `worktree.delete.title` | 确认删除任务？ |
| `worktree.delete.content` | 确认删除后，该任务将从列表中彻底移除，并清理关联的任务详情与执行记录。 |
| `worktree.delete.confirm` | 确认 |
| `worktree.delete.deleteFiles` | 同时删除 Worktree 分支和文件 |
| `worktree.delete.dirtyWarningTitle` | 删除 Worktree 会丢失未提交改动 |
| `worktree.delete.dirtyWarningSummary` | Uncommitted +{stagedAdditions} -{stagedDeletions}，Unstaged +{unstagedAdditions} -{unstagedDeletions}，可取消删除后回到对话中处理。 |
| `worktree.delete.toastFailed` | 任务已删除，Worktree 分支和文件删除失败 |
| `worktree.moreActions` | Worktree 操作 |
