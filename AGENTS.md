# AGENTS.md — DidaSync

## 0. 适用范围与优先级

- 只约束本仓库的开发与验证。
- 优先级：用户明确指令 > 本文件 > 代码注释 / 其他文档。
- 目标：用**最少探索、最少试错**完成改动。先读本文件，再动代码。

## 1. 项目一句话

- Obsidian ↔ Dida365/TickTick 的任务同步插件（MIT 许可）。
- 插件 id `didasync`；产物是 esbuild 打包的 `main.js`。

## 2. 构建 / 测试 / 部署

- 构建：`npm run build`（esbuild → `main.js`）；监听：`npm run dev`。
- 测试：`npm test`（跑全部）；单个如 `npm run test:i18n`。测试无框架，直接 tsc/esbuild + node。**无 lint 脚本**。
- 类型基线：`npx tsc --noEmit` 在本仓库**本来就有约 89 条错误**（`tsconfig` 中 `noImplicitAny:false`、`strictNullChecks:false`）。**不要清零**，只要求"不新增"（以实测为准）。
- 部署（**改完 JS/CSS 必做**）：vault 路径读仓库根的 `.didasync-dev-config`（TOML，键 `vault-path = "<绝对路径>"`；已 gitignore，不要提交）。插件目录按 `manifest.json` 里的 `"id": "didasync"` 找——vault 里的文件夹名可能是 `dida-sync`，**不要写死目录名**：

  ```bash
  VAULT="$(sed -n 's/^[[:space:]]*vault-path[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' .didasync-dev-config | head -n 1 | sed 's:/*$::')"
  PLUGIN_DIR="$(dirname "$(grep -l '"id": "didasync"' "$VAULT"/.obsidian/plugins/*/manifest.json | head -n 1)")"
  cp main.js styles.css manifest.json "$PLUGIN_DIR/"
  ```

  复制后在回复里写明部署路径，并让用户在 Obsidian 里 **Reload app without saving**（或禁用/启用插件）后自测。
- **部署失败必须明说**：如果 `.didasync-dev-config` 不存在、缺少 `vault-path` 或值为空，或按 `"id": "didasync"` 找不到插件目录，**不要跳过、也不要当作成功**；在回复里明确写「**部署失败：<原因>**」，并说明用户需要补什么（例如在 `.didasync-dev-config` 里写 `vault-path = "<vault 绝对路径>"`），再做后续操作。
- 发布：打 tag → `.github/workflows/release.yml` 自动构建并上传 `main.js/manifest.json/styles.css`；版本用 `npm run version`（`version-bump.mjs`）。

## 3. 模块地图（先看这里，别全仓搜）

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 入口：onload、命令、视图注册、事件广播、设置装配。**约 3.7K 行，慎改** |
| `src/views/TaskView.ts` | 侧边栏任务视图（列表/时间块/日历）。**约 5.3K 行，核心大文件** |
| `src/views/DidaTimeBlockView.ts` | 时间段视图，**继承 TaskView**（viewMode=timeblock） |
| `src/views/TaskActionMenu.ts` | `- [ ]` 行内菜单（同步到滴答/关联/日期/优先级/重复） |
| `src/views/TaskDetailsPanel.ts` | 任务详情浮层：`TaskDetailsPopup`（外壳/定位/关闭）+ `TaskDetailsPanel`（内容），列表与时间线日历共用 |
| `src/views/TaskComposerMenu.ts` | 创建任务输入框（简略样式）右侧箭头菜单：优先级旗帜行 + 清单子菜单 + 标签编辑 |
| `src/views/TaskMenuBase.ts` | 浮层菜单骨架（定位 / 二级菜单 / 关闭与键盘）+ `addProjectMenuItems`（清单项：自带图标 + 当前项勾选禁用），右键菜单与创建任务菜单共用 |
| `src/views/TaskTagMenu.ts` | 标签选择浮层（复用右键菜单样式）：搜索/新建 + 已选 chip + 已有标签勾选列表 |
| `src/modals/QuadrantViewModal.ts` | 四象限独立窗口：按优先级分四区展示，拖动任务修改优先级 |
| `src/modals/*` | 各类弹窗（AddTask、DatePicker、Repeat、**TimelineViewModal**、TaskNoteSync…） |
| `src/sync/*` | 同步引擎：`UnifiedSyncEngine` 编排；`TaskSyncService` 与滴答 API 往返；Conflict/Outbox/Reconciler |
| `src/managers/SyncManager.ts` | 核心同步门面 |
| `src/managers/NativeTaskSyncManager.ts` | markdown `- [ ]` 行 ↔ 滴答（**仅带链接的行**） |
| `src/managers/NoteSyncManager.ts` | 滴答**笔记** ↔ Obsidian 笔记（默认关） |
| `src/managers/TaskNoteSyncManager.ts` | 把任务写进笔记的 didasync 块（**手动/快照**） |
| `src/managers/RepeatTaskManager.ts`、`src/core/RRuleParser.ts` | 重复规则 |
| `src/managers/McpServerManager.ts` | MCP 服务（**桌面专用**） |
| `src/api/DidaApiClient.ts` | Dida/TickTick HTTP API |
| `src/taskLineFormat.ts` | `- [ ]` 行解析/生成（emoji 元数据 + `[🔗Dida](obsidian://…)` 链接） |
| `src/tagColor.ts` | 标签颜色：优先用 `GET /open/v1/tag` 同步的真实颜色（`tagCatalog`），缺失时按名称稳定哈希兜底；`colorUtils.ts` 共用十六进制校验/色相换算 |
| `src/taskDateFilter.ts` | 「按日期筛选」唯一实现（不限/今天/明天/三天内/一周内/已过期 + 标签文案），任务列表与四象限共用 |
| `src/dateUtils.ts` `src/taskTree.ts` `taskIndex.ts` `taskNoteBlock.ts` `taskNoteContext.ts` `taskNotePath.ts` `taskSchedule*.ts` `timeGrid.ts` `calendar*.ts` `completedTaskCache.ts` | 纯函数工具（有单测；`dateUtils` 零依赖：`startOfDay` / `addDays` / `nextMonday`） |
| `src/i18n.ts` | en + zh 文案字典（**必须成对**） |
| `src/eventOut.ts` | 对外广播的完成/取消事件契约 |
| `src/editor/NativeTaskActionExtension.ts` | 编辑器里 `- [ ]` 行尾的按钮 |
| `src/platform/DesktopOAuthCallbackServer.ts` | 桌面 OAuth 回调服务器 |
| `src/settings/views/*` | 设置页分区 |
| `src/skills/dida-skill-doc.ts`、`skills/dida.md` | MCP 的 skill 文档 |
| `styles.css` | **约 6.5K 行、同一选择器多处重复定义**；新规则**追加到末尾** |

## 4. 已知坑（改前必读，避免试错长尾）

1. **i18n 必须成对**：`messages.en` 与 `messages.zh` 的 key 必须完全一致（`tests/i18n.test.ts` 断言）。只加一种语言必挂测试。
2. **移动端不得急切加载桌面模块**：`http`/`electron` 只能在非移动端**动态 import**（见 `main.ts` 里 `McpServerManager` 的 `await import`）。`tests/mobileCompatibility.test.ts` 会在模拟移动端下断言未加载这些模块。新增桌面功能照此模式。
3. **CSS 重复定义**：同名选择器多条，**最后一条生效**；新样式追加末尾，别改中间。
4. **别碰 token / `data.json`**：插件的 `data.json` 存 OAuth token、`mcpToken`、任务缓存。禁止读取后外泄、提交或打印；示例一律用假值。
5. **四个同步面别搞混**（最易错）：
   - 任务同步：滴答 ↔ `data.json`（`SyncManager` / `sync/*`）
   - 原生任务同步：markdown `- [ ]` 行 ↔ 滴答（`NativeTaskSyncManager`，**仅带 Dida 链接的行**）
   - 笔记同步：滴答笔记 ↔ Obsidian 笔记（`NoteSyncManager`，默认关）
   - 任务写入笔记块：把某范围任务写进 `> [!todo]` didasync 块（`TaskNoteSyncManager`，**手动/快照**）
6. **链接即契约**：`[🔗Dida](obsidian://dida-task?didaId=…)` 是行与滴答任务的绑定键，去链接=断开同步。解析/生成只走 `taskLineFormat.ts`，别自写正则。
7. **别重造抽象**：vault 读写走 Obsidian API；同步走现有 service；不要绕过它们直接改文件或自建 HTTP。
8. **端口/服务**：MCP 绑 `127.0.0.1:${mcpPort||35829}`（桌面专用）；OAuth 回调端口 `serverPort`（默认 `8080`）。不要改默认端口。
9. **对外事件契约**：广播用 `eventOut.ts` 的 `dida-sync:task-completed` / `dida-sync:task-uncompleted`（payload `version: 1`）；下游依赖其结构，改结构视为 breaking，需升 `version`。
10. **日期按时区**：按本地时区（如 `+08:00`）比较"今天"，不要用 UTC 直接判。
11. **不要用浏览器原生 tooltip**：给元素加 `title` 弹出的是系统 tooltip（慢、无主题样式、样式和 Obsidian 不一致）。要 tooltip 就 `import { setTooltip } from "obsidian"` 后 `setTooltip(el, text)`；它内部会写 `aria-label`，所以纯无障碍标记单独用 `aria-label` 也可以。**新代码禁止 `setAttribute("title", …)`**。
12. **自定义图标按钮会吃 Obsidian 全局按钮样式**：Obsidian 的 `button:not(.clickable-icon)` 优先级是 (0,1,1)，**高于任何单类选择器 (0,1,0)**，所以单个类名写的 `border: none / background: transparent` 会被它盖掉（表现为按钮有边框），它的大内边距还会把 flex 里的 `svg` 挤到几像素（表现为图标极小）。正确做法（见 `styles.css` 的 `.dida-task-context-icon-btn`）：
    - 用复合选择器提权，如 `.dida-task-context-menu .dida-task-context-quick-row .dida-task-context-icon-btn`；
    - 显式 `padding: 0; border: none; background: transparent; box-shadow: none;`，并给 `min-width/min-height` 防塌陷；
    - `svg`/`.svg-icon` 同时给 `width/height` 和 `flex: 0 0 auto`，否则会被 flex 压缩。
13. **自定义浮层的 z-index 写大了会把 Obsidian tooltip 盖住**：Obsidian tooltip 是 `.tooltip { z-index: var(--layer-tooltip) }`，`--layer-tooltip = 70`（`--layer-menu = 65`）。症状是按钮有 `aria-label`/`setTooltip`、鼠标悬停毫无反应（其实 tooltip 已经渲染，只是被浮层挡住）。所以 body 级自定义浮层（右键菜单、详情浮层等）**不要写死 900/930/9999**，用层变量：菜单 `var(--layer-menu, 65)`，子菜单 `calc(var(--layer-menu, 65) + 1)`；确实要更高的浮层也保持在 `--layer-tooltip` 以下（日期 / 时间选择浮层是例外，见第 16 条）。**已知例外**：任务右键 / 标签 / 创建菜单要压过任务详情浮层（900），在 `styles.css` 末尾覆盖为 950 / 951，并配 `body:has(.dida-task-context-menu) .tooltip { z-index: 10050; }`，否则菜单里的 tooltip 会被菜单本身盖住。**反向问题**：详情浮层（900）里打开的原生 Obsidian Menu（`.menu`，`--layer-menu` = 65）会被浮层盖住（症状：详情底栏的优先级 / 清单菜单出现在卡片下面）；浮层存在时用 `body:has(.dida-task-details-popup) .menu { z-index: 901; }` 提权。
14. **任务详情面板现在只有一份实现**：`src/views/TaskDetailsPanel.ts` 里的 `TaskDetailsPanel`（标题/检查项/描述/底栏内容）+ `TaskDetailsPopup`（body 级浮层外壳），`TaskView`（列表/时间块）和 `TimelineViewModal`（时间线日历）共用。宿主差异只通过 options 回调注入（`onTitleSaved` / `onProjectChanged` / `onPriorityChange` / `onScheduleChange` / `onRequestClose`），**不要再各自手写一份面板**。唯一例外是 `TaskView.toggleCompletedTaskDetails` 的只读信息浮层，它复用 `TaskDetailsPopup` 外壳但内容不同。`renderTaskList` / `renderTimelineView` 重绘前会关闭浮层（锚点行会被替换）。
15. **侧边栏里的视图底色不是白**：Obsidian 主区域（`.workspace-split.mod-root .view-content`）是 `--background-primary`（白），停靠到侧边栏后（`.workspace-split.mod-sidedock` 里的 `.workspace-tabs .workspace-leaf`）是 `--background-secondary`（浅灰）。症状：把任务视图拖到侧边栏，吸顶标题栏和创建任务输入框条周围（含输入框下方约 6px 的遮挡阴影）仍是白色方块。原因：这些吸顶元素写死了 `background: var(--background-primary)`。正确做法：在 `.dida-task-view` 上定义 `--dida-task-surface`（默认 `var(--background-secondary)`，`.workspace-split.mod-root` 后代覆盖为 `var(--background-primary)`），`.dida-task-header` 与 `.dida-task-list > .dida-task-filter-bar` 的 `background` / `box-shadow` 都用这个变量；输入框、筛选标签等小控件保留自己的白底。**已核对** Obsidian 1.15 只有 `mod-sidedock`，没有 `mod-left-split` / `mod-right-split`，别按它们写选择器。
16. **日期 / 时间选择浮层会盖住 tooltip**：`.dida-calendar-popup` / `.dida-schedule-calendar-popover` / `.dida-schedule-time-popover` 是 body 级浮层、z-index 1000/1001（必须压过模态框，不能降），而 Obsidian tooltip 只有 `--layer-tooltip = 70`。症状：按钮已经 `setTooltip`/写了 `aria-label`，悬停却毫无反应（tooltip 已渲染，被浮层白底整个盖住）。正确做法：浮层打开期间把 tooltip 提上去——`body:has(.dida-schedule-popup-layer) .tooltip, body:has(.dida-schedule-calendar-popover) .tooltip, body:has(.dida-schedule-time-popover) .tooltip { z-index: 10050; }`（见 `styles.css` 末尾）。新增高于 70 的 body 级浮层时，同样要给它配一条 `body:has(...) .tooltip` 提权。
17. **法定工作日 / 法定节假日重复必须同时发 `repeatFrom: "2"`**：滴答把这两条规则存成 `RRULE:...;TT_SKIP=...`（App 的选项生成器、web 客户端与 OpenAPI 的 `repeatFrom` 字段均已核对）。但客户端只有在任务 `repeatFrom === "2"`（从到期日期重复）时才把它识别为预设（Android `Repeat.isOfficialWorkDayRepeat` / `isOfficialRestDayRepeat`，web `RepeatUtils.isOfficialWorkDayRepeat`）；缺省时滴答里文案退化成「每天」、重复菜单勾在「自定义」。`TaskSyncService` 的 create/update 载荷在 `repeatFlag` 含 `TT_SKIP=` 时（`utils.isStatutoryRepeatFlag`）必须带 `repeatFrom: "2"`。艾宾浩斯 `ERULE:NAME=FORGETTINGCURVE` 不受此限制。
18. **Obsidian 全局 `input[type=text]` 样式会压过插件类名**：基础态 `input[type=text] { background: var(--background-modifier-form-field); … }` 优先级 (0,1,1)，悬停态 `@media(hover:hover) input[type=text]:where(:not(:disabled)):hover { background-color: var(--background-modifier-form-field-hover); … }` 优先级 (0,2,1)，都比单类 (0,1,0) / 两个类 (0,2,0) 高。症状：嵌在灰色圆角行里的标签搜索框（`.dida-task-tag-menu .dida-tag-menu-input`，本应 `background: transparent`）一悬停就变成白色表单底。正确做法：插件规则带上同样的伪类提权，如 `.dida-task-tag-menu .dida-tag-menu-input:hover { background-color: transparent; }`（(0,3,1)）；要覆盖基础态则至少用两层类名。改输入框底色/边框前先查 Obsidian `resources/` 里 `obsidian.asar` 内的 `app.css`（`npx @electron/asar extract-file obsidian.asar app.css`）。
19. **滴答把「单点时间」存成 `startDate == dueDate`**：本地只写 `dueDate` 的任务，同步回来后两个字段都存在且相等。症状：列表时间行显示 `15:15～15:15`；打开时间选择器被当成时间段，结束时刻自动补成 `start + 60` 分钟（显示 `15:15～16:15`），点「确定」把假区间写回。正确做法：判定单点时间用**时间戳相等**（`startDate.getTime() === dueDate.getTime()`；不要比 `HH:mm` 字符串，跨天同刻不是单点）：列表只显示一个时刻；`createTaskScheduleState` 遇到相等时间戳按「单一日期 + 时刻」回填（`mode: "date"`、`isAllDay: false`、`endMinutes` 取该时刻），只有真正的时间段（end > start）才走 range 并强制结束晚于开始。`taskScheduleSync.ts` 的 `hasTaskTimeRange` / `areSameTaskDateTime` 已是同口径；`tests/taskSchedule.test.ts` 有单点时间回填用例。
20. **任务列表「展开/收起子任务」的按钮在筛选态会看起来失灵**：`renderTaskListContent` 在 `hasActiveTaskFilter()`（日期筛选或搜索）为真时把 `forceExpandedTaskKeys` 设为全部 `renderableTaskKeys`，渲染门（`renderTaskTreeItem`）无条件强制展开匹配任务的子任务，因此手动收起无效。正确做法：强制展开只对**没有显式收起状态**（`childTaskCollapsedStates` 无该 key 或非 `true`）的任务生效；`toggleTaskChildrenCollapsed` 取反时按「当前可见状态」（筛选态下无显式状态的匹配项视为已展开）计算，并 `renderTaskList({ preserveSearch: true, preserveScroll: true })`。漏掉 `preserveScroll` 会让列表重建后滚动位置归零（视角跳回顶部）。行内的计数按钮还要 `onmousedown` 阻止冒泡 + `click` `preventDefault`（行是 `draggable`），与时间段视图的 `renderTimeBlockChildToggle` 保持一致。
21. **远端完成只广播、不写「已完成」缓存**：`TaskSyncService` 检测到滴答端完成（状态由未完成变为 `2`，或对账补判）时只调 `notifyRemoteTaskCompleted`（广播给 mover 等外部插件），不会写 `settings.completedTasks`；而「已完成」视图只读该缓存，且 `completedTaskCacheSegments` 标记该月区间已覆盖后不会重新拉取，所以手机上完成的任务在 DidaSync 已完成里缺失。正确做法：`notifyRemoteTaskCompleted` 里先 `upsertCompletedTaskCache(task)`（早于 24h 静默判断）再广播；对称地 `emitTaskUncompletedEvent` 里 `removeCompletedTaskCache(task)`，避免远端取消完成后残留脏数据。**但缓存维护绝不能挡住广播**：`TaskSyncService` 的两个调用点都 `try {} catch (e) {}` 吞异常，缓存写入一抛（如 `completedTasks` 里混入 null 脏条目），广播就被跳过，mover 静默失效——症状是「已完成视图修复后 mover 反而收不到完成」。所以两处缓存调用都包 `try/catch` + `console.warn`，且 `upsert/removeCompletedTaskCache` 先经 `sanitizeCompletedTaskCacheEntries` 清掉非对象条目（顺带修复脏缓存）。回归用例见 `tests/remoteCompletionCache.test.ts`（`npm run test:remote-completion-cache`）。
22. **任务列表多选（仅列表视图）的入口分工**：桌面端 `Ctrl/Cmd+点击` 切换选中、`Shift+点击` 按 `lastRenderedTaskRowKeys`（渲染顺序）做范围选、`Esc` 退出；手机端行**不可拖动**（`draggable` 与 `_enableTaskDragToMarkdown` 都受 `Platform.isMobile` 门控），**长按（contextmenu）= 进入多选**，原来的右键菜单改由**任务详情浮层右下角**的「⋯」按钮（`.dida-task-detail-more-btn`，仅手机渲染，`TaskDetailsPanel` 的 `onMoreActions` 回调由宿主 TaskView 接到 `openTaskContextMenu`；任务行右侧不再有 ⋯）打开。注意三点：① 长按后浏览器可能补发合成 click，会把刚选中的行又取消——用 `suppressSelectionClickUntil`（400ms）吞掉；② 选中键统一用 `getDidaTaskTreeKey`，`renderTaskList` 的 finally 里 `pruneTaskSelection` 会把不在本次渲染行里的键清掉，从而切到完成页 / 时间块 / 笔记视图时自动退出多选；③ 批量完成要跳过「已达标」的任务（`(current.status === 2) === completeTarget`），否则父任务级联完成子任务后，子任务会被反向切换回去。底部 UI 仿滴答原版：多选期间用 `.dida-task-selection-header`（返回箭头 + 「选中 N 项」，`prepend` 到滚动容器并隐藏常规标题栏）＋ `.dida-task-selection-bar`（`position: sticky; bottom: 0`，左侧「全选」，右侧日期 / 移动 / 删除 / ⋮ 四个图标；完成与优先级放在 ⋮ 的 Obsidian Menu 里，`setChecked` 显示共同优先级）。两条都是滚动容器（`.view-content`）的直系子元素，别改成 body 级 fixed 浮层。多选期间行首 `.dida-task-select-marker` 替代完成勾选框（`is-task-selectable` 隐藏原 checkbox，`is-task-selected` 显示蓝勾），顶部栏右侧「取消」按钮退出多选。手机端行右键菜单（`TaskContextMenu`）走 `is-mobile-sheet`：顶部对齐 `.dida-task-filter-bar`（新建任务条）覆盖它、全宽、maxHeight 到屏底；二级菜单走 `TaskMenuBase.openSubmenu` 里的 `is-mobile-sheet-submenu` 分支，同宽叠在触发项下方（否则侧向展开会被屏幕夹到主面板上）。二级菜单的开关：`pointerenter` 只在 `pointerType === "mouse"` 时开门（触摸点按会先 pointerenter 再 click，悬停也开门就永远折不上，见「移动到 / 开始专注只能开不能关」）；触摸的 `click` 按 `submenuEl.dataset.kind === kind` 做折叠开关，鼠标 click 维持「打开」不闪烁。手机端打开面板时同时 `enableMobileBackdrop()`：body 级黑色遮罩 `.dida-task-menu-backdrop`（z-index 949，低于菜单 950/951、高于详情浮层 900），遮罩点按关闭，走通用接口 `attachBackdropDismiss`（`src/utils.ts`，与日期/时间选择遮罩共用）：`touchstart` 里 `preventDefault` 后立即关闭，preventDefault 用来吞掉合成 click，否则菜单被移除后点击会穿透到底下的任务行 / 输入框；系统侧滑返回由 Obsidian 移动端接管、插件不拦截（该诉求已删除，别再尝试）；`bindGlobalEvents` 的 outside pointerdown 要跳过遮罩（`backdropEl.contains(target) → return`），把关闭交给遮罩自己。**不要用 `history.pushState` + `popstate` 拦 Android 返回 / 侧滑返回**：Obsidian 移动端自己接管返回手势，popstate 收不到；而且每次主动关闭都 `history.back()` 会触发应用级返回，造成「操作菜单后视图乱跳」。遮罩清理只在 `TaskMenuBase.teardown()`（`close()` 所有路径都经过它），别在子类另写；遮罩存在时要配 `body:has(.dida-task-menu-backdrop) .tooltip { z-index: 10050; }`，否则菜单内 tooltip 被遮罩盖住（同第 16 条）。
23. **同步等背景刷新不许关掉打开着的详情浮层 / 右键菜单（应该刷新而不是关闭）**：`renderTaskListContent` 开头**不关详情浮层**（`renderTaskList` 已先 `parkTaskDetailsForRender`；只有没 park 成功时才 `closeTaskDetailsPopup()`），只关创建菜单，**不要**再调 `closeTaskContextMenu()`——右键菜单是 body 级浮层、动作按 id 解析，重建不影响它；但它的锚点行会被重建，动作里用锚点前必须经 `TaskView.findTaskRowElement` 重新定位（`TaskContextMenu.resolveTaskItem()`，用于「自定义日期」弹窗与「添加子任务」）。详情浮层在重建前由 `parkTaskDetailsForRender()` 记下 `{task, tab, completedInfo, viewMode, taskStatusFilter}`，`renderTaskList` 的 finally 里 `restoreTaskDetailsAfterRender()` 把**同一个浮层**挂到新行上：**编辑中**（`TaskDetailsPopup.isEditing()`：浮层内有聚焦的 `INPUT`/`TEXTAREA`/contenteditable）只 `popup.retarget(anchor)` 重定位，不重建内容、不 flush（焦点/光标/草稿保留，落盘仍走失焦 / 回车 / 关闭；远端同字段修改在落盘时被本地覆盖，last-write-wins）；**空闲态**先用数据签名（`buildTaskDetailsSignature` / `buildCompletedTaskDetailsSignature`）比对，没变只重定位、**完全不重绘 DOM**；变了才在**同一个浮层元素里原位重绘**（`popup.el.empty()` + `mountTaskDetailsPanel` / `mountCompletedTaskDetailsContent`，重绘前后保存/恢复 `popup.el.scrollTop`）；**不要先关后开**——`.dida-task-details-popup` 有 120ms 入场动画（`animation: dida-task-details-popup-in`），每次重建元素都会重放动画，同步刷新一次就闪一下（这就是「详情连闪三下」的可见根因）；行不在 / 换了视图或状态页 / 用户已关掉浮层则关闭（关闭会 flush）。详情面板回调不要长期持有锚点行（编辑中浮层会挂到重建后的新行）：`onTitleSaved` / `onMoreActions` 都经 `findTaskRowElement(currentTask)` 重新定位。实现依靠 `TaskView.taskDetailsTask`（打开时记录）与行上的 `data-task-key` / `data-task-id`（完成行、日历 chip 也补了 `data-task-id`）。**`taskDetailsTask` 必须在 `openTaskDetailsPopup()` 之后赋值**：该函数开头的 `closeTaskDetailsPopup()` 会把它置空，顺序反了 park 永远拿到 `popup=true task=false` 直接跳过（症状：任何同步刷新都把打开着的详情关掉）；另外 `openTaskDetailsPopup` 的 `onDismiss` 可能在其构造函数里 reposition 自关时先于赋值执行，不能直接捕获 `popup` 变量（TDZ ReferenceError），用 `dismissed` 标记兜底。**`taskDetailsTask` 必须在 `openTaskDetailsPopup()` 之后赋值**：该函数开头的 `closeTaskDetailsPopup()` 会把它置空，顺序反了 park 永远拿到 `popup=true task=false` 直接跳过（症状：任何同步刷新都把打开着的详情关掉）；另外 `openTaskDetailsPopup` 的 `onDismiss` 可能在其构造函数里 reposition 自关时先于赋值执行，不能直接捕获 `popup` 变量（TDZ ReferenceError），用 `dismissed` 标记兜底。**二级菜单打开期间刷新必须排队**：详情里的优先级 / 清单原生菜单（`TaskDetailsPanel.showPanelMenu` → `onMenuOpen/onMenuClose`）、行右键菜单（`TaskContextMenu.onMenuClosed`）以及多选底部栏的 ⋮ / 移动菜单（`utils.showToggleMenu` 的 onVisibilityChange）都会 `begin/endSecondaryOverlay()`；`renderTaskList` 顶部在 `secondaryOverlayCount > 0` 时只把 options 记进 `pendingTaskListRender` 直接返回，最后一个菜单关闭后 `flushPendingTaskListRender` 用 `setTimeout(0)` 合并刷新一次（若期间已有新渲染就跳过）。不排队的话，同步刷新会重建详情浮层而原生菜单还挂在旧锚点/旧状态上（症状：详情已同步、优先级菜单没同步）。**程序化滚动会误杀菜单**：重建时 `scrollTop` 归位触发的 scroll 事件在渲染结束后才派发，`TaskMenuBase` 的 scroll 关闭要先问 `shouldIgnoreScrollEvent()`，`TaskContextMenu` 覆写为 `view.shouldIgnoreOverlayScroll()`（渲染中或 `overlayReflowGraceUntil` 250ms 宽限内忽略）；若直接删掉该判断，同步一次菜单就没了。**任务被远端删除 / 放弃后菜单必须闭合**：重建后 `closeOrphanedTaskContextMenu()` 检查菜单任务的 `findTaskRowElement` 是否存在，没有行（被删除 / 放弃 / 筛掉）就 `closeTaskContextMenu()`；详情浮层走同一判据（无行则不恢复）。**点顶栏不算点外部**：`TaskDetailsPopup` 的外点关闭排除选择器含 `.dida-task-header`——否则点顶栏的同步 / 视图切换按钮时，pointerdown 会先于 click 把详情浮层关掉，看起来就像「同步关闭了详情」。**日期选择器的整层也不算点外部**：排除列表还含 `.dida-calendar-overlay`（黑色遮罩）、`.dida-schedule-calendar-popover` / `.dida-schedule-time-popover`（选择器内部的日历/时刻浮层）、`.dida-compact-repeat-overlay`——否则在详情里打开日期选择后点遮罩，pointerdown 会先把详情浮层关掉（症状：点一次遮罩，日期窗口和详情窗口一起关）。
24. **原生 Menu 在下方放不下时向上翻转会盖住触发按钮**：`Menu.showAtPosition({x, y})` 内部在 `y + 菜单高 > 视口高` 时把菜单翻到上方，并让菜单底边停在 `y + 2`（top = `y - 菜单高 + 2`）；我们原来传 `y = anchorRect.bottom + 4`，翻转后菜单从按钮下沿往上整个盖住按钮（症状：详情底栏「清单 / 优先级」、多选底栏菜单打开后压住原按钮）。修复在 `utils.showToggleMenu`：`showAtPosition` 返回后（桌面端同步挂载）读 `menu.dom`（公开 d.ts 没有，用 `unknown` 断言）的 `getBoundingClientRect()`，若与锚点垂直相交就把 top 上移到「菜单底边 = 按钮顶边 - 4」；上方也放不下完整菜单（top < 8）时改为按钮左侧展开（`left = 按钮左边 - 菜单宽 - 4`），保证不遮按钮。移动端菜单是 sheet（`mod-sheet`），跳过修正。`menu.dom` 是内部属性，Obsidian 升级后若改名需对照 app.js 重新核对。
25. **同步刷新重建列表会销毁创建 / 搜索输入框，焦点与组字要自己保住**：`renderTaskList` 会 `container.empty()` 重绘创建任务条和搜索栏，浏览器把焦点丢回 body——同步一次就打断打字；搜索框还会吞掉防抖窗口里已输入但 `searchQuery` 尚未更新的文字。正确做法：重建前 `captureTaskListInputFocus()` 记录输入框种类（`dida-search-input` / `dida-task-search-input`）、选区和搜索框实时文本，finally 里 `restoreTaskListInputFocus()`——只有 activeElement 落到 body（用户没点别处）才 focus 新输入框并恢复选区；搜索框只写回实时文本，**不要**改 `searchQuery`（让防抖自己更新，否则防抖会因相等而跳过渲染、搜索永不生效）。输入法组字期间（`isComposingTaskListInput()`：`isComposing` 且组字输入框仍在 DOM 里）`renderTaskList` 只排队 `pendingTaskListRender`，`compositionend` 后 `flushPendingTaskListRender()` 合并刷新，避免组字缓冲被销毁；组字标志残留由「输入框仍在 DOM 里」兜底，避免永久排队。`pendingSearchFocus` 旧特例已删除，统一走这套。
26. **吸底底栏的 sticky 被钳在滚动容器内容盒，底部内边距那条缝会透出滚动内容**：任务详情底栏（`.dida-task-detail-footer`）要常驻时用 `position: sticky; bottom: 0`，而浮层 `.dida-task-details-popup` 自己就是滚动容器（`padding: 12px 14px 10px`）。但 sticky 的位置被限制在滚动容器的**内容盒**内（Chromium / Firefox 都一样，比 scrollport 少一圈 `padding-bottom`），吸附后底栏下方还留 10px 内边距带，滚动中的检查项 / 任务行从缝里透出来（症状：底栏下方露出一条任务行，像「元素漏出来了」）。已实测：给底栏加 `padding-bottom: 10px; margin-bottom: -10px` **无效**（sticky 按边框盒钳在内容盒内，负 margin 只改布局流，不放宽钳制），`bottom: -10px` 同样不行。正确做法：底栏 `::after` 用 `background: inherit` 向下补满那条内边距带（`top: 100%; height = 浮层 padding-bottom`，见 `styles.css` 末尾 `.dida-task-details.dida-task-details-popup .dida-task-detail-footer::after`）；调整浮层 `padding-bottom`（基础样式 10px，`dida-completed-task-details` 也是 10px）时必须同步伪元素高度。想彻底摆脱该缝只能把底栏移出滚动区（浮层改 flex 列 + 内层滚动包裹），会牵动 `popup.el.scrollTop` 的保存/恢复和三处挂载点，改动大。
27. **原生复选框的勾在 2px 边框下整体右下偏 1px（「勾歪了」）**：Obsidian 原生 `input[type=checkbox]:checked:after` 用 `top: -1px; inset-inline-start: -1px; width/height: var(--checkbox-size)` 定位勾盒，默认 1px 边框下正好回到 (0,0)；插件把 `.dida-task-item` / `.dida-timeline-task-item` 的圆形复选框改成 `border-width: 2px !important` 后，`:after` 盒从 (1,1) 起、勾整体右下偏 1px（乘 `scale(0.8)` 后约 0.8px，已完成行截图实测勾质心偏 (+0.77, +1.39)px）。修复：勾盒按**内盒居中**重新定位 `top / inset-inline-start: calc((100% - var(--checkbox-size)) / 2)`（对任意边框宽度都还原原生几何；**勿写死 `-2px`**，换回 1px 边框会反向偏）；只对加了 2px 边框的这两个选择器生效——详情检查项等 1px 边框的复选框原生就是居中的，别一起覆盖。验证：`getComputedStyle(el, '::after')` 的 top/left/尺寸，或 DPR6 截图量「蓝圆 bbox 中心 vs 白勾质心」。
28. **时间段视图只认非零区间，单点时间任务会整条消失**：日视图成员判定 `taskBelongsToTimeGridDate` → `getTimeGridTaskSegment` 要求 `to > from`，而滴答把「只有时间点」存成 `startDate == dueDate`（坑 #19），区间长度 0 → segment 为 null → 任务在时间段视图与日条计数里都不出现（症状：设 14:00 的任务在任何日期都看不到）。修复在 `getTimeGridTaskRange`：`start >= due`（含缺失 / 非法 start、倒置区间）一律按「到期前一个最小块（15 分钟）」处理；`isPointTimeGridTask`（按时间戳相等，别比 HH:mm）单独判定单点任务，渲染层据此显示单个时刻而非「13:45 - 14:00」（`TaskView.renderTimeTaskBlock` 用 segment.end 作时间行；`TimelineViewModal` 单点任务取 `segment.end`）。别在渲染层绕过这两个函数自写区间判断。
29. **时间段视图拖动 / 缩放块时滚轮「失效」、拖完视角跳回顶部**：三件事同源。① 浏览器在 mousedown 拖拽期间**允许**滚轮滚动容器（Chromium 实测 scrollTop 正常变化），但拖动公式只算 `ev.clientY - startY`，滚动后内容坐标变了块却不跟光标 → 块「粘」在滚动前的内容位置，用户感知为滚轮没用 / 拖错位置。修复：拖动 / 缩放开始时记 `scrollHost.scrollTop`（`this.taskListScrollHost || this.containerEl.children[1]`），位移里并入 `scrollTop - startScrollTop`，并监听 scrollHost 的 `scroll` 事件用最后一次 clientY 重算（被动 wheel 场景下块才能继续跟手）；`onUp` 里移除临时 scroll 监听。② 拖完 / 缩放完 `renderTaskList()` 未传 `preserveScroll: true` → scrollTop 归 0、视角跳回顶部；所有以重建列表收尾的时间块拖拽流（块拖动、handle 缩放、全天任务拖入网格的 `handleTaskTimeRescheduling`）都必须 `renderTaskList({ preserveScroll: true })`。③ **原生 HTML5 拖放（draggable + dragstart/dragover/drop）期间浏览器根本不派发滚轮滚动**（Chromium 实测），所以未安排（全天）任务拖入时间表原来是原生拖放 → 拖拽中滚轮无效。改为与时间块相同的 mousedown/mousemove 自绘拖拽（`renderAllDayBlocks`：位移阈值 5px 起拖、跟手预览改为任务块克隆 `.dida-time-block-drag-clone`（同色同宽高；`transition: none !important` 否则 `.dida-time-block-item` 的 `transition: all` 会让 left/top 滞后；子任务内联 marginLeft 用 `margin: 0 !important` 复位）、网格 `.is-task-drop-active` 高亮、落点时间用单独的小提示条 `.dida-time-block-drag-time` 跟随手指、松手按光标位置算落点；交互控件 input/button/日期 span/contenteditable 不启动拖拽；松手后 `suppressDragClickUntil` 吞合成 click，否则会误开日期选择器或进入标题编辑）。幽灵是 `position: fixed` 跟着光标，滚动只影响落点计算（松手时现取 `grid.getBoundingClientRect()`），scroll 事件里重算幽灵上的时间提示。回归验证可用 Playwright：拖拽中 `page.mouse.wheel`，幽灵时间提示与松手落点都应随滚动更新（落点分钟 = 滚动前落点 + scrollTop 折算的分钟）。**新做拖拽交互时不要用原生 HTML5 拖放**，除非确定拖拽过程中不需要滚轮。
30. **sticky 元素「默认状态没吸在目标位置、一滚动才吸附」**：`position: sticky` 未滚动时停在**文档流原位**，只有滚到 top 约束位置后才吸附。若用 `margin-top`（或容器 `padding-top`）把 sticky 元素垫离容器上缘，默认状态它就在垫出来的位置、和吸附位置差一段，一滚动跳变过去（症状：详情浮层顶部检查项进度条默认离浮层上缘 12px，滚轮一滚才贴上最上面）。正确做法：**让文档流原位 = 吸附位置**——容器 `padding-top: 0`，sticky 元素自身 `margin-top: 0`，间距全部放到元素 `margin-bottom` / 后续元素的 `margin-top`（`.dida-task-detail-progress` 用 `margin: 0 -14px 8px`，条隐藏时 `.is-empty + .dida-task-detail-header { margin-top: 12px }` 补回）。反面教材：把 `top` 约束值调大去对齐原位会留下「吸附后条与上缘之间透出滚动内容」的缝（同坑 #16/#26 的漏缝问题）。注意 sticky 的 `top` 偏移与钳制都按滚动容器**内容盒**计算（容器 padding 会叠加进来），验证时实测 `getBoundingClientRect()` 而不是只看 CSS。参考实现：创建任务输入框（`.dida-task-filter-bar`）早已按此修过——`margin-top: 0` + JS 实测标题栏高度写入 `--dida-task-header-height`（扣掉容器 16px 内边距和标题栏 -16px 负外边距），钳制位置正好等于标题栏下缘；它默认态剩下的 2px 是标题栏自身 `margin-bottom: 2px`，一滚动即贴合，属可接受残差。
31. **自绘拖拽必须用「鼠标 + 触摸」双通道，触摸要长按才起拖**：日视图三处拖拽（全天块拖入网格、时间块平移、缩放把手）原来只监听 `mousedown + document mousemove/mouseup`——触摸屏在手指抬起前**不派发任何 mousemove**，所以手机上完全拖不动、也改不了长度（症状：按住任务块滑动只是滚动了列表）。统一走 `TaskView.attachBlockDrag`（`src/views/TaskView.ts`）：鼠标 mousedown 即拖（5px 阈值，行为同旧实现）；触摸在元素上 `touchstart` 记起点，**长按 280ms 才进入拖拽**，之后 `touchmove` 里 `preventDefault` 阻止页面滚动；长按生效前位移超过 10px 视为页面滚动、放弃本次手势（不要给任务块整体加 `touch-action: none`，那样手指划在块上再也滚不动列表）。松手后浏览器会补发合成 click，用 capture 阶段一次性 click 监听 + 400ms 超时吞掉（`suppressNextClickAfterDrag`），否则轻点全天块打开日期选择器会失灵；轻点本身**不要**在 touchstart 里 preventDefault（部分环境会连 click 一起吞掉）。缩放把手例外：热区只有 8px 高且只盖在块的上下边缘，触摸直接拖（`longPressMs: 0`），靠 `.dida-time-block-resize-handle { touch-action: none; }` 阻止滚动；块的拖动 `allow` 必须排除 `.dida-time-block-resize-handle`（否则把手按下会同时启动块拖动）。`pointercancel` 语义用 `touchcancel` 承接：只清理视觉状态、**不持久化**。文档级监听只在手势进行中挂、up/cancel 时移除——旧缩放把手的 document mousemove/mouseup 是渲染时注册、永不清理，每次重绘都累积一份，别再照抄。**触摸长按达标时要立即给反馈**：`navigator.vibrate(8)` + 元素加 `.is-block-drag-armed` 描边（手机等不到反馈会继续按住，直到系统长按约 500ms 开始选字/弹菜单并震动，反而把触摸序列抢走，症状是「震一下后要再等一会才能拖 / 长按太久拖不动」）。同时手势期间（`touchTracking`）吞掉 `contextmenu`，激活后还要在 **window 捕获阶段**拦截（Obsidian 核心监听在捕获阶段，元素 bubble 挡不住）；块样式 `user-select: none`。**标题不能一刀切排除在拖拽外**——手机上图块大部分面积是标题文字，`allow` 要按事件类型区分（鼠标排除标题以保留光标/选词；触摸仅在标题聚焦编辑时排除），标题 `user-select` 默认 `none`、`:focus` 才 `text`。这些缺一条，Android 系统长按就会抢走手势（症状：偶尔拖不起来 / 震动两次）。手机端时间块标题改为「默认 `contenteditable=false`，点一下才切成可编辑并 focus」（`renderTimeTaskBlock`，失焦恢复 false）：contenteditable 会让 WebView 无视 `user-select: none` 优先系统选字；再叠加手势期间的 `selectstart` preventDefault 与激活时清选区兜底。

## 5. 改完必做验证

- [ ] `npm run build` 通过
- [ ] `npm test` 全绿
- [ ] `npx tsc --noEmit` 错误数 **不大于** 基线（记录改前/改后数字）
- [ ] 改了 JS/CSS：按 §2 部署到 `.didasync-dev-config` 指向的 vault（回复里给出部署路径），Reload 后自测；**部署失败（无配置/找不到目录）必须在回复里明确写出「部署失败：原因」**
- [ ] 改了 i18n
- [ ] 改了对外事件或行格式：说明兼容性影响与 `version` 处理

**汇报格式（必须遵守）**：验证与部署**不要单独写成大段**。回复末尾用**一到两句**带过即可，例如：

1. 已通过 build / test，`tsc` = 90
2. 已部署 `main.js <md5>` 至 Obsidian Vault，请 reload 后查看

不要为验证/部署另起章节、贴命令输出或列长清单；改动说明本身才需要展开。

## 6. 分支 / 提交 / 合并 / PR

### 6.1 开工先建分支

- **动代码前先建分支**，不要在 `main` 上直接改。命名 `<type>/<kebab-slug>`：`type` 取 `feat` `fix` `docs` `chore` `refactor` `test`；slug 用英文小写 + 连字符（如 `feat/task-context-menu`）。
- 从**最新 `main`** 切：`git switch main && git pull --ff-only && git switch -c feat/xxx`。
- 纯查询、部署、只读操作不用建分支。
- **一个分支只做一件事**；互不相关的改动分属不同分支。
- 开发中冒出来的 bug：
  - **与本功能相关**（本分支改出来的、或该功能暴露的）→ **就在当前分支修**，不要另开 `fix/`。
  - **与本功能无关**的独立 bug → 从 `main` 另开 `fix/xxx`，别混进当前特性分支。

### 6.2 提交

- 提交信息 `type(scope): summary`（feat/fix/docs/chore…）。
- 提交前跑完 §5 验证；只暂存本次相关文件，不夹带无关改动。
- 未经明确同意，不要 commit / push / 打 tag / 建 Release；用户说「合并」或「提 PR」即视为授权对应的 commit/push。

### 6.3 用户说「合并」（没提 PR）时

1. 在当前分支 commit 全部相关改动。
2. `git switch main && git pull --ff-only`。
3. `git merge --no-ff <branch>`（保留特性边界；冲突就地解决并在回复里说明）。
4. **合并后重跑 §5 验证**（build / test / tsc）。
5. **合并完直接推送**：`git push origin main`，不要再询问用户。
6. `git branch -d <branch>`；若分支 push 过，再 `git push origin --delete <branch>`。

### 6.4 用户要 PR 时

1. 分支内 commit 完成并推送：`git push -u origin <branch>`。
2. **先查重**：`gh pr list --state all`；同类改动已有 **open** PR → 在其分支追加提交，不要重复开。
3. 建 PR：`gh pr create --base main --head <branch> --title "type(scope): summary" --body "..."`；body 至少写：动机 / 改动点 / 验证结果（build、test、tsc 数字）/ 兼容性影响（i18n、行格式、`eventOut` 契约）。大段说明用文件传 `--body-file`，别在 shell 里拼长字符串。
4. **PR 不自动合并**：等用户 review 或明确说「合并 PR」；没授权不要 `gh pr merge`。
5. 用户同意合并后：`gh pr merge <n> --merge --delete-branch`（用户指定 squash/rebase 时照办），再本地 `git switch main && git pull --ff-only && git branch -d <branch>`。
6. 合进 `main` 后该分支不再继续开发；要接着改就新开分支。

### 6.5 仓库与拆分

- **本仓库已独立**：不再向原上游 `CYZice/Obsidian-DidaSync` 发起 PR，也不维护 `upstream` 远程。PR 默认开在**本仓库**（base = `main`，head = 你的分支）。
- **改动要拆分**：多个互不相关的改动拆成多个独立 PR（如 bug 修复、文档、时间线界面、日历界面各自一个）；有依赖的才合并进同一个 PR，或在 PR 里注明依赖顺序。

## 7. AI 如何自主维护本文件

- **何时更新**：新增/移动模块 → 补 §3；发现可复现的坑 → 补 §4；构建/测试/端口/契约变化 → 改 §1/§2/§4；用户纠正过你的假设 → 补 §4。
- **怎么写**：**先验证再写**（跑过命令或看过代码路径），不猜测；一条一义、可执行；写清"症状 → 正确做法"，不写泛泛道理。
- **边界**：只增改**有证据**的条目；不整篇重写；改动小而聚焦；不确定就**问用户**，不编造。
- **纪律**：保持精简（本文件是省 token 用的，不是百科）；合并/删除重复或过时条目；每次更新在"变更记录"追加一行。

## 8. 逆向资料（apk-res/，不入库）

- **使用顺序**：先查网络资料——TickTick（国际版）优先 Stack Overflow / 官方开发者文档 / GitHub issues；滴答清单（国内版）优先 CSDN / 知乎。博客与文档都解释不了的客户端行为（重复规则、字段语义、显示判定等），再分析官方 APK / web bundle / OpenAPI。
- **三类官方资料（都实践过，结论见 §4 第 17 条）**：
  1. **Android APK**：jadx 反编译 Java、apktool 出 smali；大方法反编译失败（`Method not decompiled`）时用 androguard 看指令流。重复规则关键位置：`com.ticktick.task.data.repeat.*`（`Repeat` / `DayRepeat` / `TaskRepeatAdapterModel`）、`defpackage.l7a`（规则解析/序列化）、`defpackage.wd8`（规则判定）、`com.ticktick.task.activity.RepeatSetDialogFragment`（重复菜单）。
  2. **官方 web bundle**：从 `https://ticktick.com/webapp` 抓取含 `TT_SKIP` / `FORGETTINGCURVE` 的 JS chunk，与 App 逻辑互证（如 `RepeatUtils.isOfficialWorkDayRepeat`）。
  3. **OpenAPI**：`developer.ticktick.com` 的任务字段模型（`repeatFlag`、`repeatFrom` 等）；第三方 SDK（dida365-cli、ticktick-sdk）的模型定义可交叉验证。
- **apk-res/**：放解包/反编译产物的本地目录，**已在 `.gitignore` 屏蔽，不要提交**（体积大、有版权）。
- **制作流程（必须先征得用户同意，不要自动创建）**：
  ```bash
  mkdir -p apk-res && cd apk-res
  # 1) 下载官方 APK（APKPure 等），确认包名 com.ticktick.task。实测 8.3.2.0：42MB、3 个 dex、约 2.1 万类
  # 2) 全量 smali + 资源：实测约 1–2 分钟，340MB、21,570 个 smali
  java -jar apktool.jar d -f -o tt-smali tt.apk        # apktool 2.11.1 实测
  # 3) 全量 Java：实测约 10 分钟，129MB、18,624 个 Java 文件；默认堆为 70% 内存，建议 -Xmx4g
  JAVA_OPTS='-Xmx4g' jadx -d tt-java --no-res tt.apk   # jadx 1.5.1 实测
  ```
  注意：jadx 少量类失败时退出码为 1（本次 136/11,392 类），只要 `tt-java/sources/` 下目标类存在即视为成功，不要当整次失败重跑。
  日常排查不必全量，按需单类提取更快：`jadx --single-class 'defpackage.l7a' --single-class 'defpackage.wd8' tt.apk -d apk-res/single`。

## 9. 功能一致性（用户要求与既有功能一致时）

- 触发条件：用户要求新增功能「和某处已有功能一致 / 一样 / 参考它的做法」，被参照的实现代码超过 10 行。
- 处理：
  1. 先评估能否/是否值得抽成通用接口（多个调用方共享同一 DOM 行为、同一事件流程、同一布局算法时优先抽取，例：遮罩点按关闭 `attachBackdropDismiss`、浮层外部关闭 `bindFloatingDismiss`、日期层豁免 `isTaskDateLayerTarget`、原生菜单开合 `showToggleMenu`、清单菜单项 `addProjectMenuItems`、日期工具 `dateUtils.ts`）。
  2. 适合 → 抽取通用接口并在调用方复用，**不要 copy**。
  3. 不适合（生命周期 / 定位 / 宿主耦合太强）→ 在 `code-docs/` 下写一份简要说明（涉及文件、关键路径、为什么不能复用、需要对齐的行为点），并在文中注明：**该文档可能过时，使用前先检查对应代码**。
- 完成后必须在回复里说明采用哪种方式：复用了已有接口 / 抽象出了接口 / copy 了一份 / 完全额外写了一份。

## 10. 变更记录

- 2026-12-13：重写 §6 为分支 / 提交 / 合并 / PR 工作流（开工先建分支、相关 bug 同分支修、合并与 PR 的可执行步骤），并新增本节。
- 2026-12-13：§5 增加汇报格式要求：验证与部署在回复末尾一两句带过，不单独成段。
- 2026-12-13：§4 新增两条坑：禁止 `title` 原生 tooltip，改用 `setTooltip`/`aria-label`；自定义图标按钮需用复合选择器压过 `button:not(.clickable-icon)` 并防止 `svg` 被 flex 压扁。
- 2026-12-13：§4 新增坑 13：自定义浮层写死大 z-index 会盖住 Obsidian tooltip（`--layer-tooltip = 70`），应改用 `--layer-menu` 等层变量。
- 2026-12-13：§4 新增坑 14：任务详情面板存在两份实现（`TaskView` / `TimelineViewModal`），改详情行为需两边同步。
- 2026-12-13：重构任务详情：新增 `src/views/TaskDetailsPanel.ts`，`TaskView` 与 `TimelineViewModal` 共用同一份面板，且两边统一为 body 级浮层（时间线不再是行内展开）；§4 第 14 条随之改写。
- 2026-12-13：创建任务输入框支持电脑端/移动端分别选择「简略 / 详细」；简略样式新增 `src/views/TaskComposerMenu.ts`（向下箭头打开优先级 / 分类 / 标签菜单）。
- 2026-12-13：标签编辑改为 `src/views/TaskTagMenu.ts` 浮层（与右键菜单同风格：搜索/新建 + 已选 chip + 已有标签勾选），替换原 `TagEditorModal` 居中弹窗；详细输入框新增标签按钮。
- 2026-12-13：标签颜色按名称本地生成（`src/tagColor.ts`，官方开放 API 只返回标签名），标签浮层与任务列表行内均显示彩色标签；README 中英文补充说明颜色来源。
- 2026-12-13：新增四象限独立窗口 `src/modals/QuadrantViewModal.ts`：按优先级分四区展示，拖动任务到其他象限修改优先级；补充功能区图标、命令与侧边栏入口。
- 2026-12-13：新增 `src/taskDateFilter.ts`，把任务列表的按日期筛选抽成纯函数（`taskMatchesDateFilter` / `getTaskDateFilterTabOptions`），四象限复用同一套逻辑与标签；补 `tests/taskDateFilter.test.ts`。
- 2026-12-13：新增 `src/views/TaskMenuBase.ts`，右键菜单与创建任务菜单共用同一套浮层骨架和 `addProjectMenuItems`（每行用清单自己的图标、当前清单勾选并禁用），修掉创建任务分类菜单用通用文件夹图标、当前项出现两个勾的问题；详细输入框的清单按钮也改用同一清单菜单。
- 2026-12-13：修复标题栏按钮悬停忽大忽小（`scale` 与 `transform` 同时过渡），标题栏图标按钮改为只用 `scale` 做悬停；新增 `--dida-task-surface`，让吸顶标题栏 / 创建任务输入框在侧边栏跟随 `--background-secondary`，不再露白底。
- 2026-12-13：§2 把「本地安装」换成必须执行的部署流程（vault 路径读仓库根 `.didasync-dev-config` 第一行，插件目录按 `manifest.json` 的 `id: didasync` 查找，别写死文件夹名）；§5 同步要求改完 JS/CSS 必须部署到 vault 并在回复里给出路径。
- 2026-12-13：§2/§5 明确要求：部署时若缺少 `.didasync-dev-config`（或第一行为空、按 id 找不到插件目录），必须在回复里写出「部署失败：原因」，不得静默跳过。
- 2026-12-13：`.didasync-dev-config` 改为 TOML（`vault-path = "<绝对路径>"`），§2 部署命令改为解析该键，失败判定改为「缺少 `vault-path` 或值为空」。
- 2026-12-13：日期 / 时间浮层（z-index 1000/1001）会盖住 Obsidian tooltip（70），新增 `body:has(...) .tooltip { z-index: 10050 }` 提权；§4 新增第 16 条记录该坑。
- 2026-12-13：§4 新增第 17 条：法定工作日 / 法定节假日（TT_SKIP 规则）必须随任务发 `repeatFrom: "2"`，否则滴答显示成「每天 + 自定义」；新增 `utils.isStatutoryRepeatFlag` 并在 `TaskSyncService` create/update 载荷中补该字段。
- 2026-12-13：新增 §8「逆向资料（apk-res/，不入库）」：先查网络资料（TickTick→Stack Overflow，滴答清单→CSDN），再分析 Android APK / 官方 web bundle / OpenAPI；写明 apk-res/ 制作步骤与实测耗时，且制作前必须经用户同意；原「变更记录」顺延为 §9；`.gitignore` 新增 `apk-res/`。
- 2026-12-13：经用户同意后本地生成 `apk-res/`（`tt.apk` + `tt-smali` 340MB + `tt-java` 129MB，共约 0.5GB，均被 gitignore 屏蔽），§8 制作步骤改为实测数据，并注明 jadx 部分类失败时退出码 1 属正常。
- 2026-12-13：§4 新增第 18 条：Obsidian 全局 `input[type=text]` / `:hover` 样式优先级会压过插件类名，标签搜索框悬停变白；需带 `:hover` 提权并保持背景透明，附从 `obsidian.asar` 提取 `app.css` 的排查命令。
- 2026-12-14：§4 新增第 19 条：滴答把单点时间回成 `startDate == dueDate`，列表须按时间戳相等只显示一个时刻，选择器按「单一日期 + 时刻」回填，避免被补成 +1 小时假区间。
- 2026-12-14：§4 新增第 20 条：筛选态会强制展开匹配的子任务，手动收起需显式状态优先；展开/收起按钮重渲染必须带 `preserveScroll: true`，否则视角跳回顶部；行内计数按钮补 `onmousedown` 阻止冒泡与 `preventDefault`。
- 2026-12-14：§4 新增第 21 条：远端完成只广播事件不写 `completedTasks` 缓存，已完成视图因区间覆盖不会重拉而缺条目；`notifyRemoteTaskCompleted` 补 upsert，`emitTaskUncompletedEvent` 对称补 remove。
- 2026-12-14：第 21 条补充第二个坑：缓存写入若抛异常（脏条目）会挡住完成广播、mover 静默失效；两处缓存维护包 try/catch，写前清理非对象条目，并新增 `tests/remoteCompletionCache.test.ts` 回归。
- 2026-12-14：§4 新增第 22 条：任务列表多选（桌面 Ctrl/Cmd+点击、Shift 范围选、Esc 退出；手机长按=进入多选、行内「⋯」承载右键菜单、行不再可拖动），记录合成 click 吞掉、顶部清选与批量完成跳过已达标任务三个坑。
- 2026-12-14：第 22 条补充：手机端右键菜单改为覆盖新建任务输入条的全宽面板（`is-mobile-sheet`，二级菜单同宽叠放）；多选模式行首用蓝勾标记替代完成勾选框，顶部栏加「取消」按钮。
- 2026-12-14：移除任务行右侧「⋯」，右键菜单入口改到手机端任务详情浮层右下角（`TaskDetailsPanel.onMoreActions` → `openTaskContextMenu`）。
- 2026-12-14：第 22 条补充：手机端右键面板加黑色遮罩（`.dida-task-menu-backdrop`，z-index 949），遮罩上触摸（点按/侧滑）`touchstart` preventDefault 后关闭，防点击穿透；**popstate 拦返回方案不可用**（Obsidian 移动端接管返回手势，且关闭时 history.back() 会触发应用级返回导致视图乱跳），已移除，写进第 22 条。
- 2026-12-14：二级菜单（移动到 / 开始专注）手机上只能开不能折：触摸点按先触发 pointerenter 再触发 click，悬停开门后 click 的 openSubmenu 同 kind 直接 return。修复：悬停开门限 `pointerType === "mouse"`，触摸 click 按 `submenuEl.dataset.kind` 做开关。
- 2026-12-14：§4 新增第 23 条：同步等背景刷新改为「刷新而不是关闭」——右键菜单不再随 `renderTaskListContent` 关闭（动作前经 `findTaskRowElement` 重定位锚点行），详情浮层经 `parkTaskDetailsForRender` / `restoreTaskDetailsAfterRender` 在新行上重开；滚动补偿触发的 scroll 用 `shouldIgnoreScrollEvent` + 250ms 宽限忽略。
- 2026-12-14：删除「侧滑返回关闭右键菜单」诉求（系统返回手势由 Obsidian 接管，插件无法拦截；popstate 方案已废）；遮罩点按关闭抽成通用接口 `attachBackdropDismiss`（`src/utils.ts`），右键菜单遮罩与日期/时间选择遮罩（`.dida-calendar-overlay`）共用，遮罩颜色统一为 `--dida-popup-backdrop-color`（rgba 0,0,0,0.4）。
- 2026-12-14：刷新保留浮层补充「任务被远端删除/放弃」的处理：`closeOrphanedTaskContextMenu()` 在重建后按 `findTaskRowElement` 判存，无行则关闭菜单；详情浮层同一判据不恢复。
- 2026-12-14：§9 新增「功能一致性」规则（与既有功能一致的诉求且参照实现 >10 行时：优先抽通用接口，不适合则在 `code-docs/` 留简要说明并提示可能过时；完成后向用户说明复用/抽取/copy/新写），原 §9 变更记录顺延为 §10。
- 2026-12-14：详情浮层（z 900）内的原生 Menu（优先级 / 清单切换）被浮层盖住：追加 `body:has(.dida-task-details-popup) .menu { z-index: 901; }`（写进第 13 条）。
- 2026-12-14：「同步时任务详情仍被关闭」第一轮修复（保留，但不是根因）：点顶栏同步按钮的 pointerdown 先被详情浮层当成点外部关掉；`TaskDetailsPopup` 外点排除加入 `.dida-task-header`。
- 2026-12-14：「同步关闭任务详情」真正根因：`toggleTaskDetails` / `toggleCompletedTaskDetails` 先写 `taskDetailsTask` 再调 `openTaskDetailsPopup`，后者开头的 `closeTaskDetailsPopup()` 又把它置空，`parkTaskDetailsForRender` 拿到 `popup=true task=false` 永远跳过 → 每次同步刷新必关。修复：先建浮层再记任务；`openTaskDetailsPopup` 的 `onDismiss` 改用 `dismissed` 标记（构造函数内 reposition 自关时回调先于 `popup` 赋值，旧写法会 TDZ ReferenceError）。已用 jsdom 复现验证：单次刷新 restore、连发刷新、点开后再连发刷新均保留浮层。
- 2026-12-14：修复「详情里打开日期选择后点黑色遮罩，日期窗口和详情窗口一起关」：`TaskDetailsPopup` 外点关闭排除列表补 `.dida-calendar-overlay` / `.dida-schedule-calendar-popover` / `.dida-schedule-time-popover` / `.dida-compact-repeat-overlay`，点遮罩只关日期选择器。
- 2026-12-14：二级菜单打开期间暂停列表重建：新增 `beginSecondaryOverlay` / `endSecondaryOverlay` 计数 + `pendingTaskListRender` 合并队列（`renderTaskList` 顶部短路，关闭后 `setTimeout(0)` 刷新一次）；详情优先级 / 清单原生菜单（`showPanelMenu` 的 `onMenuOpen/onMenuClose`）与行右键菜单（`TaskContextMenu.onMenuClosed`，带重入保护）接入。修复「同步刷新重建详情、原生菜单没跟着同步」的问题；jsdom 验证排队、合并刷新与浮层恢复。
- 2026-12-14：§6.3 明确「合并完直接推送」：`git push origin main` 不再询问用户。
- 2026-12-14：按 §9 抽共享接口：`src/dateUtils.ts`（`startOfDay` / `addDays` / `nextMonday`，替换 taskSchedule / taskDateFilter / ScheduleCalendar / TaskContextMenu 四处副本）、`bindFloatingDismiss`（TaskMenuBase / TaskTagMenu 共用外部点按、滚动、缩放关闭）、`isTaskDateLayerTarget`（详情浮层与日期选择器共用日期层豁免）、`showToggleMenu` 移到 `utils.ts` 并接入多选底部栏 ⋮ / 移动菜单（打开期间同步刷新排队，同第 23 条机制）；`getPomodoroDateKey` 改走 `getCalendarDateKey`。
- 2026-12-14：同步刷新不再关闭 / 重建详情浮层（根治「刷新时详情连闪三下」）：`renderTaskListContent` 只在没有 park 快照时才 `closeTaskDetailsPopup`；`restoreTaskDetailsAfterRender` 拿到新行后——编辑中（`TaskDetailsPopup.isEditing()`：浮层内有聚焦的 INPUT/TEXTAREA/contenteditable）只 `retarget(anchor)` 重定位、不重建内容也不 flush（焦点/光标/草稿保留，落盘仍走失焦 / 回车 / 关闭，远端同字段修改 last-write-wins），空闲态用最新数据原位重开（同一调用栈先关后开，无绘制间隔），行不在 / 切视图 / 用户已关闭则关闭；`onTitleSaved` / `onMoreActions` 改经 `findTaskRowElement(currentTask)` 重新定位锚点行（编辑中浮层会挂到重建后的新行）。
- 2026-12-14：详情浮层仍闪的可见根因：`.dida-task-details-popup` 带 120ms 入场动画（`dida-task-details-popup-in`），空闲刷新「先关后开」每次都会重建元素并重放淡入。改为同一浮层元素原位重绘（抽出 `mountTaskDetailsPanel` / `mountCompletedTaskDetailsContent`，重绘前后保存/恢复 `popup.el.scrollTop`），首次打开仍保留动画。
- 2026-12-14：详情「字还会闪」：① 标题/描述 textarea 的自适应高度原来放在 `setTimeout(0)`，每次重绘先按单行高度画一帧再撑开 → 改为挂载时同步 `scrollHeight`；② 同步刷新新增数据签名比对（`taskDetailsSignature`，面板落盘后经 `onTitleSaved` / `onCheckItemsChanged` 同步签名），签名没变就只重定位、完全不碰 DOM。

- 2026-12-14：同步期间任务行 hover 背景闪：每次 `onStateChange`（run 开始、每个 `setPhase`、结束）都 `refreshTaskView()` 全量重建行，`.dida-task-item` 的 `transition: background-color 0.15s ease` 随悬停行重建反复淡入。改为阶段推进只调 `refreshSyncState()`（`TaskView.applySyncButtonState` 原位更新 `is-syncing` / `disabled` / `aria-label`，按钮元素引用保存在 `syncButtonEl`），`isRunning` 结束（及非 unified 的 `SyncRunCoordinator` 结束）才 `refreshTaskView()` 重建一次；数据驱动的刷新（`updatePlacementState`、下载变化等）不变。

- 2026-12-14：日期筛选列表改为按日分组（仿滴答）：筛选激活时不再渲染清单分组（含「所有」），改为按日分组，顺序为「已过期 → 各日期升序（今天/明天带周几，其余 `M月D日 周X`）→ 无日期」，组头显示数量（含可见子任务 `n+m`），点组头折叠、默认全展开，切换筛选时重置折叠状态；分组逻辑在 `src/taskDateGroups.ts`（纯函数 + `tests/taskDateGroups.test.ts`），根任务无日期时用子树里最早的匹配任务日期兜底；样式复用 `.dida-project-header` / `.dida-project-tasks`，新增 `.dida-date-group-header` 隐藏拖拽手柄。

- 2026-12-14：去掉清单组头悬停时的拖拽手柄（grip-vertical 点阵，`.dida-project-header::before` 的 `background-image` 置 none；拖拽排序仍可用，`.drag-over::before` 落点指示线不受影响）。
- 2026-12-14：任务行左侧加清单颜色条：开放 API `/project` 返回的 `color`（如 `#F18181`）此前在目录层被丢弃，现经 `mergeRemoteProjectsIntoCatalog` → `normalizeProjectCatalogEntry` 持久化到 `projectCatalog`（`ProjectCatalogEntry.color`）；新增 `src/projectColor.ts`（`normalizeProjectColor` 校验标准化、`getProjectFallbackColor` 复用标签同色板 `hsl(hue 70% 50%)`）与 `tests/projectColor.test.ts`；`main.getProjectColor(projectId, projectName)` 优先用 API 颜色、缺失（旧缓存 / 本地清单 / 收集箱）时按清单名哈希兜底；任务列表行与已完成行渲染 `.dida-task-project-strip`（绝对定位 3px 圆条，颜色走 `--dida-task-project-color`，`pointer-events: none`），每次同步刷新目录后真实颜色自动替换兜底色。
- 2026-12-14：标签改用滴答真实颜色：开放 API 现已提供 `GET /open/v1/tag`（`OpenTag`：`name` 小写、`label`、`color`、`parent`、`type`），此前「只返回标签名」的说法作废。`TaskSyncService.syncFromDidaList` 每次同步顺带拉取并 `mergeRemoteTagsIntoSettings` 缓存到 `settings.tagCatalog`（`TagCatalogEntry[]`，失败静默保留旧缓存）；`main.getTagHue(tag)` 经 `findTagHueInCatalog`（按 `name`/`label` 小写匹配）把十六进制颜色换算成色相，渲染时 `applyTagHue` 以内联 `--dida-tag-hue` 覆盖哈希色相（任务行 chip、标签浮层已选 chip / 列表图标、四象限 chip 四处），没有颜色的标签仍回落 `getTagColorClass` 哈希色。十六进制校验 / 色相换算抽到 `src/colorUtils.ts`（`normalizeHexColor` / `getHueFromHexColor`），`projectColor.ts` 复用同一实现；`tests/tagColor.test.ts` 补色相与目录匹配用例；README 中英文同步更新说明。
- 2026-12-14：清单颜色条修正：① 连续显示（贴行左缘、`top/bottom: 0`、无圆角，相邻任务行首尾相接；原先 `height: calc(100% - 10px)` + 圆角导致断开）；② 顶层行统一留 8px 左侧槽位（行内 `padding-left` 改为 `calc(depth*18px + var(--dida-task-project-inset, 0px))`，完成列表同样用该变量），复选框不再压住颜色条，子任务缩进已足够不额外内移；③ 收集箱与未自定义颜色的清单不再画条：滴答对这类清单返回默认色 `#F18181`，`isDefaultProjectColor` 视为“没有颜色”，`TaskSyncService` 不再给合成收集箱硬编码颜色，`getProjectColor` 改为返回 `string | null`，并删除项目颜色哈希兜底（`getProjectFallbackColor` / `TAG_COLOR_HUES`）；④ 清单 / 标签颜色请求失败时右上角 Notice 提示一次（`notice.colorFetchFailed`，`TaskSyncService.notifyColorFetchFailed`，每次会话只弹一次）。
- 2026-12-14：右键菜单的「标签」入口打开标签浮层时，浮层上沿与右键菜单上沿对齐（原先总是开在菜单下沿 6px 以下）：`TaskTagMenuOptions` 新增 `verticalAlign?: "below" | "top"`（默认 `below`，创建任务输入框等入口不变），`TaskContextMenu` 打开标签浮层时传 `verticalAlign: "top"`；超屏时仍会整体上移并夹在视口内。
- 2026-12-14：任务详情浮层最大高度改为约屏幕 2/3（原来 `innerHeight - 32px`，长检查项 / 长介绍会把浮层撑到近满屏）：`TaskDetailsPopup` 构造时内联 `max-height` 改为 `max(240, round(innerHeight * 2/3))`，`styles.css` 末尾同步覆盖 `max-height: 66vh`；浮层本身已是滚动容器（`overflow-y: auto`，刷新时保存/恢复 `scrollTop`），超高内容内部滚动，含手机端「⋯」与时间线 / 四象限共用同一实现。
- 2026-12-14：修复原生菜单在下方空间不足时向上翻转、盖住触发按钮（详情底栏「清单 / 优先级」、多选底栏菜单）：`showToggleMenu` 在菜单挂载后量一次位置，与锚点垂直相交则整体上移（菜单底边停在按钮上方 4px），上方也放不下完整菜单时改为按钮左侧展开；移动端 sheet 跳过；新增 §4 第 24 条。
- 2026-12-14：任务详情底栏（清单 / 优先级 / 日期）改为常驻：`.dida-task-detail-footer` 在浮层滚动容器内 `position: sticky; bottom: 0` + 不透明底色，长检查项 / 长介绍滚动时底栏吸附在浮层底部不被滚走（完成任务的只读详情浮层没有该底栏，不受影响）。
- 2026-12-14：修复同步刷新导致创建任务 / 搜索输入框丢焦点：`renderTaskList` 重建前捕获输入框焦点、选区与搜索框实时文本，重建后恢复；输入法组字期间刷新只排队（`pendingTaskListRender`），`compositionend` 后合并执行；删除只覆盖防抖搜索的 `pendingSearchFocus` 特例；新增 §4 第 25 条。
- 2026-12-14：修复任务详情底栏吸底后下方透出滚动内容（sticky 被钳在浮层内容盒内，浮层底部 10px 内边距成「漏缝」）：底栏 `::after` 用 `background: inherit` 向下补满该内边距带；实测 `padding-bottom + 负 margin`、`bottom: -10px` 均无效；新增 §4 第 26 条。
- 2026-12-14：修复时间段视图（日视图）不显示单点时间任务（如设置 14:00 的任务）：滴答把单点时间存成 `startDate == dueDate`，区间长度 0 使 `getTimeGridTaskSegment` 返回 null、任务整条消失。`getTimeGridTaskRange` 对 `start >= due`（含缺失/非法 start、倒置区间）补成「到期前一个最小块（15 分钟）」，并新增 `isPointTimeGridTask`（时间戳相等判定）让 `TaskView.renderTimeTaskBlock` / `TimelineViewModal` 对单点任务显示单个时刻而不是「13:45 - 14:00」；`tests/timeGrid.test.ts` 补单点 / 仅起点 / 倒置区间用例；新增 §4 第 28 条。
- 2026-12-14：修复圆形复选框的勾歪（已完成行等）：插件给 `.dida-task-item` / `.dida-timeline-task-item` 的复选框加了 2px 边框，而 Obsidian 原生 `:checked::after` 的 `-1px` 只补偿 1px 边框，勾盒整体右下偏 1px（scale(0.8) 后实测 +0.77/+1.39px）。`styles.css` 末尾把勾盒按内盒居中重定位（`calc((100% - var(--checkbox-size)) / 2)`），任意边框宽度都还原原生几何；新增 §4 第 27 条。
- 2026-12-14：任务详情新增检查项进度条（按用户设计稿）：详情浮层顶部一条 3px 圆头进度条（轨道 `--background-modifier-border`、填充固定蓝 `#6085f9`，填充宽 = 已勾检查项 / 检查项总数），`position: sticky; top: 0` 吸附在浮层最顶上，无检查项（`items` 为空）时整条隐藏；只统计检查项、不含子任务。`TaskDetailsPanel` 里 `updateCheckProgress` 在初始渲染 / 增删检查项 / 勾选切换时更新（含 `aria-label` 的 `taskView.checkItemsProgress`，中英成对）。sticky 同样会被钳在滚动容器内容盒内（坑 #26），所以浮层顶部内边距改为 0（`padding-top: 0`，完成信息浮层的 `padding: 10px 12px` 特异性更高不受影响），由进度条自身 `margin-top: 12px` 垫起；进度条隐藏时用 `.is-empty + .dida-task-detail-header { margin-top: 12px }` 补回标题间距，否则滚动内容会从条上方露出。
- 2026-12-14：修复日视图（时间段视图）拖动任务改时间后视角跳回顶部、拖动时滚轮改了时间位置却不跟手：拖动 / 缩放位移改为 scroll-aware（并入 `scrollHost.scrollTop` 增量，并监听 scroll 事件用最后一次 clientY 重算），块拖动、handle 缩放、全天任务拖入网格（`handleTaskTimeRescheduling`）三处以 `renderTaskList({ preserveScroll: true })` 收尾；新增 §4 第 29 条。
- 2026-12-14：修复详情浮层检查项进度条「默认没吸在顶部、一滚动才贴上」：sticky 元素未滚动时停在文档流原位，原来的 `margin-top: 12px` 让条默认离浮层上缘 12px。改为 `margin: 0 -14px 8px`（原位 = 吸附位，任何滚动位置都与上缘齐平），无检查项时仍由 `.is-empty + .dida-task-detail-header { margin-top: 12px }` 补间距；Playwright 实测 rest/scrolled 状态条距内上缘均为 0。排查创建任务输入框：早已按同一原则修过（`margin-top: 0` + `--dida-task-header-height`），默认态仅剩标题栏 2px 下边距、滚动即贴合，无需改动；新增 §4 第 30 条。
- 2026-12-14：未安排（全天）任务拖入时间表支持滚轮滚动：原生 HTML5 拖放期间浏览器不派发滚轮，原来的 draggable/dragstart/dragover/drop 链路拖到视口外无法滚动。改为自绘拖拽（mousedown + 5px 位移阈值 + 跟随幽灵 + 网格落点高亮 + 松手按光标算时间），删除全天块的 draggable/dragstart 与时间网格的 dragover/drop；Playwright 验证拖拽中滚轮 300px 后幽灵提示与落点均正确更新；坑 #29 补第 ③ 条。
- 2026-12-14：新增设置「默认日期筛选」（`settings.defaultDateFilter`，取值 `TaskDateFilterTabValue`，默认 `""` 不限）：`TaskView` 构造时按它初始化 `dateFilter`（非法值回退「不限」），设置页放在「显示日期快捷筛选」下方，选项复用 `TASK_DATE_FILTER_TAB_VALUES`、文案复用 `taskView.quickDateFilter.*`；已打开的视图不受影响，重开视图（或 Reload）后生效。
- 2026-12-14：月视图跨天任务改为「一条连续长条」（对齐官方滴答）：原来 `groupTasksByCalendarDate` 把跨天任务按天拆成多个小条、逐格重复标题且被格子/边框隔开。现在 `renderCalendarMonthView` 按周行包一层 `.dida-calendar-month-week`（grid 7 列 + `position: relative`），把跨天未完成任务提出来按 `startCol..endCol` 绝对定位成 `.dida-calendar-month-span-bar`（每周行一条、标题只显示一次、按开始日排序分车道）；跨周/跨月那一端贴边且去掉圆角（`is-continues-before/after`），真实起止端留 2px 间距并保留圆角，相邻周行的段看起来就是同一条；各格子用 `--dida-month-week-bars` 预留车道高度，单日任务仍在格子里按天显示。`getCalendarTasksForRange` 抽出 `collectCalendarRangeTasks` 并多返回 `pendingList` 供月视图拆条；Playwright mock 实测长条列对齐、贴边/圆角、占用高度与单日 chip 起始位置均正确。
- 2026-12-14：时间线窗口里已完成任务整行变淡：原来只有标题划线 + muted，条目的白底/边框/日期等仍是全不透明。`TimelineViewModal` 的 `renderAllDayTasks`（未安排时间的全天任务）与 `renderTimeTasks` 在任务 `status === 2` 时给条目加 `is-completed`，勾选框切换完成时同步 `classList.toggle`；`styles.css` 末尾新增 `.dida-timeline-task-item.is-completed { opacity: 0.6; }`。Playwright 实测未完成 1 / 已完成 0.6（时间任务与全天任务一致）、勾选后即时变淡。
- 2026-12-14：时间段视图（「滴答时间线视图」，`view.timeBlock.displayText`）里已完成任务整块变淡，含未安排时间的全天任务：`TaskView.renderAllDayBlocks`（`.dida-time-block-item.dida-time-block-all-day`）与 `renderTimeTaskBlock`（`.dida-time-block-task`）在 `status === 2` 时给块加 `is-completed`，`styles.css` 末尾新增 `.dida-time-block-item.is-completed, .dida-time-block-task.is-completed { opacity: 0.6; }`。上一版只改到标题为「日历视图」的时间线窗口（`TimelineViewModal`），用户所指的「时间线视图」其实是时间段视图，因此看起来「没变」。
- 2026-12-14：日视图（时间段视图）的「当前时间」指示线由主题强调色（`--interactive-accent`，通常蓝）改为红色（`var(--color-red, #e5534b)`），规则追加在 `styles.css` 末尾覆盖 `.dida-time-block-now-line`。
- 2026-12-14：已完成任务的整块透明度由 0.6 调高到 0.45（更淡）：时间段视图 `.dida-time-block-item.is-completed, .dida-time-block-task.is-completed` 与时间线窗口 `.dida-timeline-task-item.is-completed` 两处同步调整。
- 2026-12-14：已完成任务整块透明度再调到 0.35（时间段视图与时间线窗口两处 `.is-completed` 同步）。
- 2026-12-14：周视图跨天任务改为「一条连续长条」（同月视图、对齐官方滴答）：`renderCalendarWeekView` 不再把跨天未完成任务按天拆成多个 chip，而是与月视图同口径拆出 `multiDayTasks` 按 `startCol..endCol` 画在整行上（周网格加 `dida-calendar-month-week` 类，复用长条层/车道高度/连续端贴边样式），单日任务仍按天显示；长条渲染抽成 `renderCalendarSpanBars`，月/周共用，月视图行为不变。Playwright mock 实测长条跨列对齐、起止端 2px 内缩、两条车道 22px、格子任务区从 30 + 车道高 起排。
- 2026-12-14：月视图 200px 任务区高度上限改为只作用于月视图：周视图格子带 `dida-calendar-week-cell`，追加覆盖 `max-height: none`，任务多时整行自然变高（Playwright 实测周格子 14 条任务长到 ~303px，月格子仍 200px）。
- 2026-12-14：周/月视图格子里的子任务紧跟父任务显示（原来按 tasks 数组原始顺序平铺，子任务会散落在其他父任务之间）：`taskTree.ts` 新增 `orderDidaTaskChildrenUnderParents`（同列表内把子任务排到父任务之后、支持多层与兄弟原序，父任务不在列表时保持原位，成环兜底不丢任务），`renderCalendarGridDay` 渲染前对 pending/completed 分别排序；`tests/taskTree.test.ts` 补用例。
- 2026-12-14：日历（周/月）任务 chip 与跨天长条的文字溢出改为直接截断（`text-overflow: clip`），不再显示省略号，对齐官方滴答；单行与隐藏溢出保持不变。Playwright 实测 chip / span-bar 计算样式 textOverflow 均为 clip。
- 2026-12-14：日历（周/月）任务 chip 外形调整：圆角 5px → 3px（更方）、左内边距 5px → 3px（子任务 8px → 6px，文字更贴左边）、任务列 `margin-left/right: -2px` 让 chip 左右各外扩 2px（宽度 +4px，手机端外扩 1px）；Playwright 实测圆角 3px、左内边距 3px、chip 左缘距格子边 2px。
- 2026-12-14：时间段视图的子任务展开按钮（`.dida-time-block-child-count`）不再「透明」：底色由 `color-mix(#0066cc 12%, transparent)` 改为在 `--background-primary` 上混合（不透明浅蓝，悬停 16%），并去掉折叠态整体 `opacity: 0.72`（折叠由箭头方向表达），否则叠在彩色任务块上发灰像禁用。Playwright 实测计算背景为不透明浅蓝、opacity 1。
- 2026-12-14：子任务展开按钮改为「无底色」：去掉实心/半透明底块（在彩色任务块上都不协调），只保留蓝色图标 + 计数 + 箭头，悬停时才出现 12% 淡蓝底作反馈；`opacity` 保持 1。Playwright 实测常态背景透明、悬停有淡蓝。
- 2026-12-14：回退子任务展开按钮的两次改样（不透明浅蓝、无底色），恢复原样式：`color-mix(#0066cc 12%, transparent)` 半透明淡蓝底 + 折叠态 `opacity: 0.72`，删除此前的三段覆盖规则。
- 2026-12-14：时间段视图（日视图）未安排 / 全天任务行去掉悬停才显示的删除（×）按钮：该按钮默认 `opacity: 0` 仍占 16px + 边距，外加 flex gap 与日期胶囊的 `marginRight: 10px`，导致日期右侧空出一大块（~46px），且悬停时显示也不正常。`renderAllDayBlocks` 不再创建 `.dida-task-delete`（删除任务走右键菜单 / 任务列表），`item.onclick` 同步去掉对 `deleteBtn` 的排除判断；`styles.css` 删除 `.dida-time-block-all-day .dida-task-delete` 的隐藏 / 悬停 / 尺寸三段规则（其余视图的删除按钮不受影响）。
- 2026-12-14：任务列表行右侧去掉删除（×）按钮（此前悬停才显示，且挤占日期与同步图标的间距）：`renderTaskList` 不再创建 `.dida-task-delete`，删除任务统一走右键菜单 / 多选底栏；同步状态云图标与日期胶囊保留，`.dida-task-right-buttons .dida-task-delete` 间距规则仍被笔记同步记录行使用。i18n 的 `taskView.deleteConfirm` / `taskView.notFoundDelete` 暂无引用但保留（键仍需中英成对）。
- 2026-12-14：任务列表行的同步状态图标改为「仅异常时显示」：已绑定滴答且状态正常（有 `didaId`、无 placement 异常）不再渲染绿色云勾，右侧只留日期胶囊；保留三种状态——`syncPlacementPending`（git-branch-plus，移动清单同步中）、`syncPlacementError`（cloud-alert + 错误 aria-label）、`!task.didaId`（cloud-alert + 新增 i18n `taskView.status.unsynced`「尚未同步到滴答 / Not synced to Dida yet」）。笔记同步记录行的云图标不受影响。
- 2026-12-14：任务行左侧清单颜色条在相邻同色行之间连成一条（原来每行各画一段，行与行之间的间距 / 行背景上下留白把色条切断）：`appendTaskProjectColorStrip` 创建色条时与 `previousElementSibling`（同为 `.dida-task-item` 且 `--dida-task-project-color` 相同）互相标记 `is-project-continues-before/after`，`styles.css` 末尾给这两个类 `top: -8px` / `bottom: -8px`，两侧各延伸 8px 可覆盖最多 16px 的行间距；不同颜色、无颜色行、与其它元素相邻时不连接。Playwright mock（4px 行距）实测同色 A/B 色条高度 36 → 44 并跨过间隙连成一条，异色与无颜色行保持断开的单段。
- 2026-12-14：修正上一条的根因：清单颜色条断口不是行间距问题，而是**标签行外边距塌陷**——`.dida-task-item` 是块级行（无 padding-bottom / border），最后一个子元素 `.dida-task-tags-row` 的 `margin-bottom: 4px` 沿行底边塌陷出行外，只有带标签的行会多出 4px 行距，行背景与 `top:0/bottom:0` 的色条在行盒底边被切断；已完成列表（`.dida-completed-inline-list` 是 flex gap 2px，flex item 不收外部 margin 影响）不受影响。回退 `is-project-continues-before/after` 的 ±8px 延伸方案（`TaskView.ts` 的 previousElementSibling 标记与 `styles.css` 末尾两条规则均已删除），改为在 `styles.css` 末尾给 `.dida-task-item` 加 `display: flow-root`：行自建 BFC 把标签行外边距收进行内（行高 54 → 58），行距归零、色条首尾相接，标签下方 4px 呼吸感保留。Playwright mock 实测修复前带标签行后 gap=4px、色条断开 4px；修复后全部 gap=0、色条无缝，已完成列表 2px 设计行距保留。
- 2026-12-14：手机端「创建任务」条下方遮挡阴影色不对（桌面侧栏是灰底、手机侧栏是白底，但 `--dida-task-surface` 默认按桌面侧栏取 `--background-secondary`，手机端视图又不在 `.workspace-split.mod-root` 里，于是吸顶标题栏 / 创建任务条及其 6px 遮挡 `box-shadow` 在手机上都用了灰色）：`styles.css` 末尾追加 `body.is-mobile .dida-task-view { --dida-task-surface: var(--background-primary); }`，手机端无论主区域还是侧栏一律 primary；桌面侧栏（灰）/ 主区域（白）的既有判定不变。Playwright 实测三宿主解析：桌面侧栏 #f0f0f0、桌面主区 #ffffff、手机 #ffffff。
- 2026-12-14：多选任务「设置日期」确认后日期浮层飘到左上角且约 1 秒后才生效：① 飘窗——确认回调里先 `exitTaskSelection()` 移除多选操作条（浮层锚点），随后逐任务 `updateTaskSchedule` 的 `renderTaskList` 触发滚动事件，`ScopedPopup.position()` 对已脱离文档的锚点 `getBoundingClientRect()` 得全 0，被夹到宿主左上角；修法：回调第一行 `picker.close()` 立即关窗，并给 `ScopedPopup.position()` 加保护（触发元素 `!isConnected` 且浮层已定位过时直接返回，保持原地）。② 延迟——原来逐任务 `await updateTaskSchedule`，每个任务各做一次 `saveSettings` + `updateNativeTaskDueDate`（该方法要**扫描全库 markdown 文件**）+ 一次 `renderTaskList`，N 个任务串行约 1 秒；修法：抽出纯内存的 `applyTaskScheduleValue`（单个更新复用，行为不变），多选路径改为全部任务一次 `saveSettings` + 一次 `renderTaskList` + 新增的 `updateNativeTaskDueDatesBatch`（用 didaId 映射一次全库扫描、同文件多行一并更新），远端 `updateTaskInDidaList` 仍按任务 setTimeout 异步发。
- 2026-12-14：多选操作条吸底后下方漏出滚动中的任务行 / 编辑器内容（与坑 #26 同源）：sticky 被钳在 `.view-content` 的内容盒内，其 `padding-bottom: max(--safe-area-inset-bottom, --size-4-8 = 32px)` 成为底栏与滚动底之间的漏缝，底栏自带的 `-16px` 负外边距盖不满。`styles.css` 末尾给 `.dida-task-selection-bar` 追加 `::after`（`position: absolute; top: 100%; height: max(var(--safe-area-inset-bottom, 0px), var(--size-4-8, 32px)); background: inherit; pointer-events: none;`）向下补满整条内边距带，超出滚动容器的部分被自动裁掉；`position: sticky` 本身即定位上下文，无需再加 relative。Playwright mock（复刻 view-content 内边距与底栏）实测：吸底与滚到底两种状态漏缝均为 32px；禁用伪元素时条带内可见任务行（复现），启用后条带为 surface 底色。
- 2026-12-14：多选底栏在任务很少时悬在列表末尾、不贴底（sticky `bottom: 0` 只钳上不推下：元素原位在视口内时 sticky 不产生偏移，短列表下方只剩一大片空白）：多选期间 `TaskView` 本就会给滚动容器挂 `is-task-selecting`，`styles.css` 末尾追加 `.dida-task-view.is-task-selecting > .dida-task-list { min-height: 100%; }`，列表至少撑满滚动视口，底栏自然位置落到折叠线以下，sticky 即把它钳在内容盒底边（底部内边距带仍由紧邻的 `::after` 补满）。Playwright mock（2 行任务 + 选中 N 项头部）实测：修复前底栏悬在列表末尾、距滚动底 123px；修复后底栏贴底（距内容盒底 0、距滚动底 32px 由伪元素补满），长列表吸底行为不变。
- 2026-12-14：多选底栏「特别高」的再修正（上一版 min-height 方案方向对但体感无变化、且不解决贴底高度问题）：sticky 底栏被钳在滚动容器内容盒内，容器 `padding-bottom: max(safe-area, 32px)` 变成底栏下方的空白带，手机端旧规则还给底栏自己叠加一层 `env(safe-area-inset-bottom)` 内边距——按钮行下方一大截全空。改为多选期间（`is-task-selecting`，`TaskView` 已有）容器转纵向 flex：列表 `flex: 1 0 auto` 撑满剩余空间、底栏作为末尾 flex 项自然落在面板底边（短列表也贴底，长列表滚动时仍由 sticky 钳住）；容器 `padding-bottom: --dida-task-selection-bottom-gap = max(safe-area, 6px)`（变量同时供底栏投影使用），底栏 `margin: 0 -16px; padding-bottom: 6px`，可见高度 = 按钮行 + 12px。原先补缝的 `.dida-task-selection-bar::after` 一并删除——绝对定位伪元素会把 scrollHeight 撑大（滚到底时底栏反而悬起 32px），改用等高 `box-shadow` 实心投影补满内边距带（不参与布局、随底栏移动）；手机端给底栏加 env 内边距的旧规则也已删除。Playwright mock 实测：2 行任务时底栏距面板底 6px（按钮行距底 12px）、高 51px；24 行滚到底与滚到中间均为 6px，末行完整停在底栏上方 2px。
- 2026-12-14：多选「取消」按钮从顶部选择栏移到底部操作条「全选」的右侧并改为红色：`renderTaskSelectionBar` 不再在 `.dida-task-selection-header` 里创建取消按钮（顶部只留返回箭头 + 选中计数），改在「全选」之后创建 `.dida-task-selection-cancel`（文案复用 `common.cancel`）；底栏原先靠「全选」的 `margin-right: auto` 把图标组推到最右，现在该 auto 改由取消按钮承担（`styles.css` 末尾追加覆盖：全选 `margin-right: 0`、取消 `margin-right: auto` + `color: var(--text-error)`，悬停用 12% 红底），顶部栏的旧取消按钮样式一并删除。Playwright mock 实测底栏布局为「全选 取消 …… 图标组」，取消为红色。
- 2026-12-14：桌面端多选改为「右键批量菜单」，不再显示底部操作条（手机端不变）：`styles.css` 末尾追加 `body:not(.is-mobile) .dida-task-selection-bar { display: none; }`（顶部选择头部与返回箭头保留）。`TaskContextMenu.openAt` 按 `view.isTaskSelectionActive()` 分支：多选期间渲染 `renderSelectionMenu`（日期图标行 + 优先级旗标行 + 完成/取消完成 + 「移动到」子菜单 + 删除，全部作用于整组选中任务），否则走原单任务菜单（原菜单体抽成 `renderSingleTaskMenu`）。右键点到**未选中**的行时先把该行加入选中集再开菜单（`TaskView` 行 contextmenu 处理器）；`applyQuickDate` / `openCustomDate` / `applyPriority` / `buildMoveSubmenu` 的 `onSelect` 均加多选分支转调 `TaskView.applyScheduleToSelectedTasks` / `setSelectedTasksSchedule` / `applyPriorityToSelectedTasks` / `moveSelectedTasksToProject`（后两个为新增公开方法，批量改优先级复用 `setTaskPriority`、批量移动复用 `moveTaskToProject`）。`isTaskSelectionActive`、`getSelectedTasksInRowOrder` 由私有改为公开。
- 2026-12-14：多选右键菜单补齐「关联主任务 / 放弃 / 标签」三个批量操作（此前只有完成、移动、删除）：`TaskContextMenu.renderSelectionMenu` 按单任务菜单同序插入 `link`（关联主任务）、`circle-x`（放弃）、`tag`（标签）。关联主任务：`TaskParentPickerModal` 构造函数改为接受 `DidaTask | DidaTask[]`（单选路径不变），批量时排除所有选中任务及其后代（`isTaskDescendantOf`），逐个 `reparentTask`、任一失败弹首个错误、全部成功弹 `linkedParent`；打开前先 `exitTaskSelection()`（`TaskView.exitTaskSelection` 由私有改公开）。放弃：`abandonSelectedTasks` 用 `DeleteConfirmModal`（新 i18n `taskView.selectionAbandonConfirm`，中英成对）确认，一次性把整组置 `DIDA_TASK_STATUS_ABANDONED` + `abandoned`、一次保存一次渲染，再逐任务走远端更新（无 token 时 `queueOperation`），结束只弹一条「已放弃 / 已在本地放弃」。标签：`editSelectedTasksTags` 打开 `TaskTagMenu`，初始勾选为**所有选中任务共有的标签**（交集），编辑后整组替换（`tags` 覆写全部选中任务），关闭时一次重绘并逐任务同步远端。
- 2026-12-14：左键打开任务详情 / 右键打开任务菜单时，目标任务底色加深：`TaskView.syncTaskActiveHighlight()` 用 `taskDetailsTask` 与 `taskContextMenu.getTask()` 按 `data-task-key` / `data-task-id` 匹配，给 `.dida-task-item`、`.dida-calendar-task-chip`、`.dida-calendar-month-span-bar` toggle `is-task-active`；调用点：`renderTaskList` finally（重建后恢复）、`openTaskDetailsPopup` 的 `onDismiss`（浮层自关时清 `taskDetailsTask`，此前点外部只清 `taskDetailsPopup`）、`closeTaskDetailsPopup`、`toggleTaskDetails` / `toggleCompletedTaskDetails` 打开后、`openTaskContextMenu` / `closeTaskContextMenu`。`TaskContextMenu` 构造新增可选 `onClosed` 回调并在 `onMenuClosed` 里调用——菜单自关闭（点外部 / Esc / 动作里先 close）时清掉 `TaskView.taskContextMenu` 的陈旧引用并恢复高亮（此前自关后引用一直留着，高亮会挂住）。CSS：行 `color-mix(--text-normal 9%)`（悬停 14%；与多选叠加时用 accent 20% / 26% 避免灰色盖掉蓝色选中态），日历 chip / 跨天长条有内联 `backgroundColor`，用 `background-image: linear-gradient(rgba(0,0,0,.12), …)` 叠层加深（不覆盖颜色、不动文字颜色）。
- 2026-12-14：修复日视图（时间段视图）手机端无法拖动任务 / 改时长：块的拖动与缩放原来全靠 `mousedown + document mousemove/mouseup`（触摸屏不派发中间 mousemove，且缩放把手的 document 监听在渲染时就注册、从不移除）。新增 `TaskView.attachBlockDrag`（§4 第 31 条）统一鼠标 + 触摸手势：鼠标按下即拖（5px 阈值）；触摸**长按 280ms 后进入拖拽**（之后再 touchmove `preventDefault` 阻止页面滚动；长按生效前滑动 >10px 视为滚动并放弃本次手势）；拖动结束用 capture 一次性 click 监听 + 400ms 超时吞掉合成 click（轻点全天块打开日期选择器不受影响）。三处站点接入：① 全天（未安排）块拖入网格（保持 ghost / 落点高亮 / 仅真实拖动才 `handleTaskTimeRescheduling`）② 已安排时间块整块平移（down 时吸附并把高度钉成块高、move 按 stepHeight 吸附并更新时刻文字、up 按 `segment.start` 差整体平移 startDate/dueDate，`renderTaskList({ preserveScroll: true })` 收尾）③ 缩放把手（`longPressMs: 0` 触摸直接拖、pointer 事件不再与块拖动抢——块的 allow 排除 `.dida-time-block-resize-handle`）。全天的删除按钮 / checkbox / 可编辑标题 / 时间标签仍被 allow 排除。CSS 末尾：缩放把手 `touch-action: none`（触摸直接拖需要禁用滚动）、`body.is-mobile` 下把手指示常显（无悬停）、任务块 `-webkit-touch-callout: none` 防长按呼出打断拖拽。桌面鼠标行为与原来一致。
- 2026-12-14：未安排任务拖入时间表的跟手预览由「白底小卡片」改为任务块克隆（用户反馈：长按拖动看起来不是任务本身在动，而是一个白底黑字的小窗口）：`renderAllDayBlocks` 起拖时 `item.cloneNode(true)`（在 `.dragging` 变淡前复制，去掉 `data-task-id`）作为 body 级 fixed 克隆跟随手指，**保持按下点在块内的抓取偏移**；原块留在列表里 `.dragging` 变淡；落点时间改用单独的小提示条 `.dida-time-block-drag-time` 跟随手指、仅在网格上方显示。克隆样式 `.dida-time-block-drag-clone`（`position: fixed` + `transition: none !important`——`.dida-time-block-item` 自带 `transition: all` 会让 left/top 滞后 0.2s；子任务内联 marginLeft 用 `margin: 0 !important` 复位；`pointer-events: none` 含全部子元素）。删除旧的 `.dida-time-block-drag-ghost*` 样式。
- 2026-12-14：设置日期浮层的「清除」改为点一下即生效（原来只清空本地状态，还要再点「确定」才提交）：`TaskScheduleActions` 新增可选 `clearSubmits`，为 `true` 时清除按钮先 `clearTaskSchedule(state)` 再直接用清空后的 `taskScheduleStateToValue(state)` 调 `onSubmit`（与「清除后点确定」提交的值完全一致；提交期间禁用按钮，返回 `false` 时恢复）。`DatePickerModal`（列表 / 详情 / 右键 / 时间线 / 完成页的所有设日期浮层）与 `TaskActionMenu` 的日期菜单传 `clearSubmits: true`；`AddTaskModal` 不传——它的主按钮是「创建任务」，清除只应改表单字段，不能顺手建任务。
- 2026-12-14：日视图拖动 / 缩放时显示上下两条时间辅助线（对齐官方 App 的观感）：左键拖动、触摸长按拖动、把手缩放三种手势在位移过程中都会在时间网格上画出目标区间的起点线与终点线（body 级 fixed、跨越整个网格宽度、`--interactive-accent` 2px、右侧带时刻芯片：起点芯片在线上方、终点芯片在线下方），明确显示松手后时间会被设成多少；超出网格可见范围的那条线单独隐藏。实现：`TaskView.updateTimeDropGuides(grid, startY, endY, startMinutes, endMinutes)` / `hideTimeDropGuides()`（DOM 挂在 body、z-index 899——压过任务块但低于详情浮层 900；标签用 `formatClockMinutes` 环绕 24h）。接入点：① 全天任务拖入网格（`updateGhost`，线位由 `calculateMinutesFromY` 的 15 分钟吸附值反算，分钟相对网格起点 `timeBlockStartHour` 折算，跨到网格末尾时终点线贴底）② 时间块整块平移（`applyBlockMove` 用吸附后的 `blockRect.top/bottom` 贴住块上下边缘）③ 把手缩放（`applyResize` 同法；`updateTimeLabel` 改为同时返回 startMin/endMin 供标签使用）。三条手势的 end/cancel 清理路径都会 `hideTimeDropGuides()`。
- 2026-12-14：修复手机长按拖拽「先震动、还要等一会才能拖，长按太久反而拖不动」：根因是长按达到拖拽阈值（280ms）后没有任何触感/视觉反馈，用户继续按住等系统长按（约 500ms），Android 开始选字/弹菜单并震动，触摸序列被系统接管。修复：`attachBlockDrag` 的 `activateTouch` 立即 `navigator.vibrate(8)` + 给元素加 `.is-block-drag-armed`（描边高亮，`up/cancel` 移除；克隆预览会去掉该 class 防止样式带进 ghost）；手机等系统反馈的时间点因此提前到「真的可以拖」的瞬间。同时阻止系统接管：手势期间（`touchTracking`）吞掉 `contextmenu`（`preventDefault + stopPropagation`，桌面右键不受影响），任务块 / 未安排块样式补 `user-select: none`（contenteditable 标题保留 `user-select: text`，不影响改任务名），`-webkit-touch-callout: none` 保留。CSS 追加在文件末尾。
- 2026-12-14：手机长按拖拽「偶尔触发不了 / 像震了两次」的进一步修复：① 时间块标题（`.dida-time-block-task-title`）原先被 `allow` 一刀切排除，而手机上图块大部分面积就是标题文字——按在标题上长按只会触发系统选字（震动、无拖拽），按在边缘才会走 280ms 拖拽（我们震动）+ 系统长按震动 = 两次。现 `allow` 按事件类型区分：鼠标仍排除标题（保留光标定位/选词），触摸仅在标题处于编辑态（`titleDiv.contains(document.activeElement)`）时排除，其余长按标题即可拖动；标题 `user-select` 改为默认 `none`、`:focus` 才 `text`，未编辑时系统长按选不了字。② 拖拽激活后除元素级 `contextmenu` 拦截外，再挂 **window 捕获阶段**拦截（`preventDefault + stopImmediatePropagation`，reset 时移除、`el.isConnected` 兜底），防止 Obsidian 核心捕获阶段监听在系统长按（约 500ms）时弹菜单/进入选字把手势抢走。
- 2026-12-14：手机长按仍能选中标题（用户实测）。根因：时间块标题是 `contenteditable`，WebView 会优先让系统长按选字、无视 `user-select: none`。修复：手机端标题默认 `contenteditable=false`，点一下（click）才切成可编辑并 `focus()`，失焦恢复 `false`（桌面不受影响）；`attachBlockDrag` 手势期间对元素 `selectstart` preventDefault，激活拖拽时 `window.getSelection()?.removeAllRanges()` 清掉可能已起的选区；CSS 对未聚焦标题与未安排块标题节点显式 `user-select: none !important`。另外把未安排任务拖入时间表的落点从「手指 = 起点」改为「**手指 = 60 分钟区间的中点**」：新增 `dropRangeStartAt(clientY, rect)`（`calculateMinutesFromY` 得到中点后 -30 分钟，clamp 到网格 24h 窗口 `[startHour*60, startHour*60+1380]`，贴顶/贴底时不再居中），ghost 时间提示、上下辅助线、松手落点三处统一走它；桌面鼠标与手机触摸共用同一路径，因此两端行为一致。
- 2026-12-14：修复时间段视图调整任务长度时把手不跟手 / 乱跳：`.dida-time-block-task` 的 `transition: z-index 0s, height 0.2s ease, box-shadow 0.2s ease` 会让缩放期间的高度变化滞后/回弹——拖下把手时只改 height，底边（连同把手）永远落后手指 0.2s；拖上把手时 top 无过渡立即生效而 height 仍在动画中，底边先随 top 瞬跳再缓慢回弹，表现为下把手乱跳。修复：`makeTaskBlockResizable` 的 `startResize` 给块加 `is-time-block-resizing`、`stopResize` 移除，`styles.css` 末尾追加 `.dida-time-block-task.is-time-block-resizing { transition: none; }`（缩放期间 top/height 即时生效，`updateTimeLabel` / `updateResizeGuides` 读到的 rect 即目标几何）。缩放结束后类已移除，其余高度动画（整块拖动、悬停阴影）不受影响。
- 2026-12-14：修复「点过标题的任务之后长按拖不动」：手机端点按块标题进入编辑态（`contentEditable="true"` + `focus()`）后焦点不会自己释放，而拖动 `allow` 在标题聚焦时拒绝手势（本意是编辑时留给选字），于是该任务块长期处于「有 hover 阴影、长按不出蓝框（不了 armed）/ 拖不动」的状态；全天块的 `[contenteditable="true"]` 排除同理。修复：`attachBlockDrag.activateTouch`（长按 280ms 激活拖动）先把块内正在编辑（`isContentEditable` 且聚焦）的元素 `blur()` 提交编辑，再进入拖拽；时间块的 `allow` 对触摸不再排除标题（鼠标仍排除），全天块的 `contenteditable` 排除只对非 touchstart 生效。语义变为：点按标题 = 编辑，长按 = 拖动（编辑中长按即提交并拖走）。
- 2026-12-14：修复「点一下时间块空白处后（hover 阴影还在时）长按拖不动」：触摸 tap 结束后浏览器会**补发一轮合成鼠标事件**（mousedown/mouseup/click，实测 Chromium 移动仿真里 touchend 后 ~1ms 即派发），`attachBlockDrag` 的鼠标分支把它当成一次拖拽——时间块 `down` 起拖、`up` 走落定逻辑（此时 `dragged=false` 也照样 `saveSettings` + `renderTaskList`），异步重建在随后长按激活（280ms）前把块节点换掉：蓝框画在已脱离文档的旧节点上（看不见）、拖动不生效；重建完成后节点稳定、即可拖动，表现为「必须先等阴影褪去」。修复三处：① `attachBlockDrag` 记录 `lastTouchAt`，mousedown 距最近 touchstart <800ms（合成鼠标事件）直接忽略，触摸拖拽只走 touch 分支；② 时间块整块拖动的 `up` 加 `dragged` 门控并且位移为 0 时不保存/重建；③ 缩放把手的 `up` 同样加 `dragged` 门控（纯点击 `stopResize` 不落定）。副作用：桌面端单击时间块 / 把手也不再触发无意义的保存 + 重建。
- 2026-12-14：修复「拖拽落定后（hover 阴影还在时）立刻再长按拖不动」：上一版只拦了合成鼠标事件，但拖拽 `up` 自身仍会 `await saveSettings` 后异步 `renderTaskList`——用户在重建完成前开始下一次长按（touchstart 已跟踪、280ms 未到），重建把手指按着的块节点换掉，激活的拖拽作用在已脱离文档的旧节点上。修复：把触摸手势纳入既有「暂停列表重建」机制（与二级菜单 / 输入法组字同路）——`attachBlockDrag` 的 touchstart `beginBlockGesture()`、`activateTouch` / 拖动中 touchmove `touchBlockGestureAlive()`、`resetTouch` `endBlockGesture()`（成对递减，`resetTouch` 只在 `touchTracking` 时执行）；`renderTaskList` 暂停条件与 `flushPendingTaskListRender` 两处复查加 `hasActiveBlockGesture()`，期间重建只登记 `pendingTaskListRender`，手势结束合并刷新一次（flush 经 `setTimeout(0)`，保证 `up` 的同步几何读取与 settings 修改先完成）；`blockGestureUntil` 4s 截止做防泄漏（touchend/touchcancel 丢失时重建自愈）。
- 2026-12-14：修复「缩放落定后马上再缩放，上一次的结果被拉回」：`finishResize` 与整块拖动的 `up` 原来用渲染时闭包快照（`rangeStart`/`rangeEnd`/`segment`/`start`/`end`）作基准——上一次手势保存后列表重建还在排队（手势暂停重建，见上一条），快照里的日期已过时：先拖上把手把起始 3:00 改成 2:00，再拖下把手，下把手落定写回 `startDate = 过时的 rangeStart`（3:00），松手后起始被拉回。修复：落定基准改为**当前 settings 中的任务区间**（上一条手势已同步写入）——缩放改用新纯函数 `timeGrid.computeTimeGridResizeDates`（被拖端按「网格窗口起点 + DOM 偏移」映射，另一端保留当前值，最小块约束不变；窗口起点 `windowStart` 由 `renderTimeTaskBlock` 传入，`makeTaskBlockResizable` 不再收 `rangeStart/rangeEnd`），整块拖动改用 `getTimeGridTaskRange` + `getTimeGridTaskSegment` 重算当前段落，`deltaMs` 相对当前段落起算；`tests/timeGrid.test.ts` 补用例（快照过时下拖动保留最新一端、最小块夹取）。
- 2026-12-14：时间块标签显示任务真实起止时刻（不再显示网格窗口裁剪后的起点）：日起始设成 05:00 时，任务 04:15~05:50 在当天网格里只能从顶部 05:00 画起，但 `renderTimeTaskBlock` 原来用裁剪后的 `segmentStart/segmentEnd` 生成标签，块上显示 `05:00 - ...`（hover 提示同理），看起来像 04:15 丢了。新增 `timeGrid.getTimeGridTaskClockLabels(task)`（按 `getTimeGridTaskRange` 的真实 start/due 格式化，单点时间仍只显示 end）并替换 `renderTimeTaskBlock` 的标签来源；`tests/timeGrid.test.ts` 补用例（04:15~05:50 标签为 `04:15 - 05:50`、单点时间、跨天任务）。注意此前误判为时间输入框丢值而加的「关闭浮层提交输入」提交（160c6ed）已回退（a37bddf）。
- 2026-12-14：时间块标签跨天时在开始时间前带日期：新增 `relativeDate.formatRelativeDayLabel` 通用相对日期标签（今天/明天/后天/昨天/前天/大前天、本周周几、下周几/上周几，更远回退 `M/D`；`calendarDayDiff` 按本地日历日计算，不受夏令时影响），并让 `TaskDetailsPanel`、`TaskView` 列表行/创建框里原有的重复逻辑改用它；`timeGrid.getTimeGridTaskTimeLabel` 单日输出 `HH:mm - HH:mm`，跨天输出如 `昨天 20:45 - 09:15` / `12/13 20:45 - 09:15`（跨 3 天及以上结束时间也带日期；只有截止时间或倒置区间的合成块不加日期），`renderTimeTaskBlock` 标签与 tooltip 共用；i18n 成对新增 `taskView.dueDayBeforeYesterday` / `dueThreeDaysAgo` / `weekdayLast`；新增 `tests/relativeDate.test.ts`（`npm test` 增 `test:relative-date`），`tests/timeGrid.test.ts` 补跨天标签用例。
- 2026-12-14：时间块拖动 / 缩放预览标签改用真实任务区间：原来 `applyBlockMove` 与 `makeTaskBlockResizable.updateTimeLabel` 用块几何（网格窗口裁剪后）重算 `HH:mm - HH:mm`，跨天任务（如 `昨天 20:45 - 09:00` 画在次日 05:00 起的块）或起始早于日起始时刻的任务（如 `04:15 - 06:15`）一拖就显示成 `05:00 - ...`，松手重建才恢复。新增 `timeGrid.getTimeGridTaskRangeLabel(range, options)`；预览时改用与落定相同的基准——当前 settings 任务区间（`getTimeGridTaskRange`）+ 整块拖动 delta 或 `computeTimeGridResizeDates` 结果生成标签，日期前缀与相对说法和静态标签一致；`tests/timeGrid.test.ts` 补预览用例（跨天下把手/上把手、日起始前任务、整块平移）。
- 2026-12-14：新增「视图 → 日期显示 → 相对日期显示方式」设置项（`settings.relativeDateStyle`，默认 `"weekday"`，可选 `"days"`）：作用于 `relativeDate.formatRelativeDayLabel` 的 `style` 选项，`"days"` 时把原来显示本周/下周/上周周几的分支改为 `N 天后` / `N 天前`（固定近日期今天/明天/后天/昨天/前天/大前天与更远的 `M/D` 回退保持不变）；`TaskView.getRelativeDayLabelOptions` 与 `TaskDetailsPanel` 日期 chip 透传该设置，切换后 `refreshTaskView()` 立即刷新列表/创建框/时间块标签及拖动预览；i18n 成对新增 `settings.views.dateDisplayHeading`、`settings.views.relativeDateStyle.*`、`taskView.dueDaysAgo`、`taskView.dueInDays`；`tests/relativeDate.test.ts` 补 `days` 模式中英文与周日跨周用例。
- 2026-12-14：修复时间块视图里单点时间任务与同一起点的跨日时间段任务重叠在同一列：`TaskView.assignColumnsToTasks` 原先用原始 `startDate/dueDate` 做严格区间相交判断，单点时间（`start == due`，如 22:30）区间长度为 0，和 22:30–01:45 的跨日任务永远判不出碰撞，两者都落到第 0 列（点任务渲染块 `[due-15min, due]` 内容高度向下溢出压住跨日任务）。`timeGrid.ts` 新增 `doTimeGridTasksOverlap(a, b)`：常规任务按有效区间严格相交判断，单点任务额外与「包含该时刻（含边界）」的非单点区间冲突；`assignColumnsToTasks` 改用它并按有效区间起点排序；`tests/timeGrid.test.ts` 补单点/跨日/相邻/同刻用例。
- 2026-12-14：修复跨逻辑日任务（如日起始 05:00、任务 `12/6 21:15 - 今天 08:00` 在当天被裁成 05:00–08:00）拖动时文本正确但块视觉整体平移的问题：`TaskView.applyBlockMove` 原先直接把旧可见段整体平移到 `newTop`，顶部不再贴住网格起点；现改为记录 `dragState.deltaMinutes`，把真实区间整体平移得到 `previewRange`，再用 `getTimeGridTaskSegment` 按当前网格窗口重新裁剪来设置预览块 top/height（辅助线跟随更新后的块几何），落定 `up` 直接使用 `deltaMinutes` 保存平移后的真实区间；拖动期间加 `is-time-block-dragging` 并在 `styles.css` 末尾禁用 `height` 过渡（避免底边滞后）。`tests/timeGrid.test.ts` 补逻辑日 12/7、startHour 5、任务 12/6 21:15→12/7 08:00 平移 +45 分钟后 segment 仍为 05:00–08:45（start=0,end=225）的用例。
- 2026-12-14：修复时间块拖动/缩放时，被逻辑日窗口裁剪的任务（如 12/6 21:15→今天 08:00 在 05:00 起的网格里）在顶部/底部仍画出 05:00 边界辅助线的问题：`TaskView.updateTimeDropGuides` 增加 `boundaryVisibility` 参数，任务真实边界落在当前显示窗口（`getTimeGridRange`）之外时隐藏对应端点线；整块拖动按平移后的 `previewRange` 判断，缩放按 `computeTimeGridResizeDates` 的 `previewRange` 判断。
