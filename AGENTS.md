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
- 类型检查：`npx tsc --noEmit`（src）与 `npx tsc -p tsconfig.tests.json --noEmit`（tests）必须均为 **0 错误**（`tsconfig` 保持 `noImplicitAny:false`、`strictNullChecks:false`）。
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
32. **原地交互触发的列表重建不传 `preserveScroll` 会把视角拉回顶部**：`TaskView.renderTaskList` 仅在 `options.preserveScroll === true` 时保存/恢复滚动宿主 `taskListScrollTop`，否则 scrollTop 归 0。平台无关（电脑端同样会跳顶，只是列表短或滚动不明显时不易发现）；任务详情里改优先级就是典型路径——`TaskDetailsPanel.onPriorityChange` → `TaskView.setTaskPriority` 原先结尾调用 `renderTaskList()` 未带参数，手机端一测就暴露。凡是由**原地操作**（详情改优先级/清单、标签、归档恢复/清除、笔记记录操作、全天块/时间块 checkbox 与标题编辑、草稿创建、项目排序、新建任务、改日期、复制任务、日历显示已完成切换等）或右键菜单动作触发的刷新，都必须 `renderTaskList({ preserveSearch: true, preserveScroll: true })`（只重绘内容时至少 `preserveScroll: true`）；只有初始化、切换视图/状态页、日期或筛选导航等预期回顶的操作才用裸 `renderTaskList()`。弹窗重绘同理：`TimelineViewModal.renderTimelineView` / `QuadrantViewModal.render` 已支持 `{ preserveScroll: true }`（同步 + rAF / 多滚动区），交互型刷新要传入，导航型切换不传。注意 `secondaryOverlayCount > 0` 时渲染会排队到 `pendingTaskListRender`，原 options 必须保留并在合并刷新时传下去。
33. **同一任务在列表里会渲染多行，详情浮层重建必须按分组找回原锚点行**：默认开启的「所有」虚拟清单（`showAllTaskLists !== false`）和真实清单分组会把同一个任务各渲染一份 `.dida-task-item`（`data-task-key` / `data-task-id` 相同）。`findTaskRowElement` 原来只取第一个匹配行，结果从真实清单分组打开详情、改优先级触发重建后，浮层被错误重挂到上方「所有」组那一行（表现：详情闪跳；再点原行时浮层 `onPointerDown` 判定点在锚点外先关闭，随后行 `click` 又打开新详情，看起来像「点任务没关闭而是重新打开」）。修复：各分组容器写 `data-task-row-scope`（`allTaskListsKey` / `project:<id>` / `date:<key>`），`renderTaskTreeItem` 复制到行上；`parkTaskDetailsForRender` 记录浮层旧锚点的 scope，`restoreTaskDetailsAfterRender` 调 `findTaskRowElement(task, preferredScope)` 优先取同 scope 的新行。另外详情开合判断不要只比锚点元素：`toggleTaskDetails` / `toggleCompletedTaskDetails` 先确认浮层是否正对应同一任务（`isSameTaskForDetails`，按 `id` / `didaId` / 列表索引），是则关闭，避免重复行或重建后锚点轻微变化时被当成「打开另一个」。
34. **本地修改后界面绝不等 `saveSettings` / 原生写回 / 远端同步才刷新（统一时序规则）**：症状屡发——详情改标题/检查项/优先级/日期、勾选完成、改标签/清单/重复、拖块、批量操作、恢复归档/已完成、新建任务、项目重命名/删除等，点击后要等同步（甚至等远端 API 返回）界面才变。根因有两层：① 宿主/面板/菜单的 click、blur、change 回调先 `await plugin.saveSettings()`、`await plugin.updateTaskInDidaList(...)`、`await updateNativeTask*`、`await moveTaskToProject/reparentTask`、`await plugin.addTask/toggleTask/deleteTask` 等再调用 render/patch；② `renderTaskList`/弹窗 render 会重建 DOM，在详情浮层内编辑时还会丢焦点/闪动。**正确顺序永远是：同步改内存字段 → 立刻原地刷新/重绘所有已渲染表示 → 再 `await` 本地保存、原生 markdown 写回或后台远端同步**。实现要点：
    - 利用 `async` 函数在首个 `await` 前同步执行：先拿 `const pending = plugin.saveTaskDetails(...) / plugin.addTask(...) / plugin.toggleTask(...) / taskView.updateTaskSchedule(...)`，此时内存已改，立即 patch/render，再 `await pending`（或后台 `void pending.catch(...)`）；`TaskDetailsPanel.flushDetails` 必须在 `await pending` 前调用 `onTitleSaved`，`persistCheckItems` 必须在 `await saveSettings` 前调用 `onCheckItemsChanged`，`openPriorityMenu` / 日期选择 / 清单切换等按钮状态与宿主显示也先更新。
    - 同一任务可能同时出现在列表、日视图带时间块/全天块、周月日历 chip/长条、时间线、象限、详情浮层：标题/计数/状态/优先级/日期变化要全部原地 patch（`TaskView.refreshRenderedTaskTitle` / `refreshTaskCheckItemsProgress`，时间线 `refreshTimelineTaskCheckItems` 等），不要只改锚点那一行，也不要为了刷新在编辑中的详情里整表重建（会丢焦点、闪动）；用 `resolveTaskIndex` / `resolveLiveIndex` 或 `taskDetailsTask` 取实时任务。
    - 批量操作（批量完成/优先级/移动清单/删除/标签/放弃）必须在循环里同步启动每个任务的 mutate + save promise 收集进数组，再 `await Promise.all` / `Promise.allSettled` 并逐条 Notice 失败，禁止 `for ... await` 让后面的任务等前一个远端同步。
    - 新建任务（创建输入框、`showAddTaskModal`、时间线/象限新建）先同步 `addTask` 并立即清输入/重绘、关窗，保存与远端创建后台 catch（需要远端 id 才能 `reparentTask` 的「添加子任务」等依赖场景除外）；恢复已完成/已放弃/已删除、项目重命名/删除/创建及回滚、折叠状态、标签、笔记同步设置等同样先 refresh 再 await save/remote；远端失败仍走现有 outbox/重试/回滚语义，回滚路径也要先刷新。
    - 回归验证：用 jsdom 脚本把 `saveSettings` mock 成**永不 resolve 的 pending Promise**，触发标题 blur/Enter、检查项勾选、优先级/日期/状态切换，断言 DOM 在 promise 未决时已更新；新写任何交互刷新都按此检查。

## 5. 改完必做验证

- [ ] `npm run build` 通过
- [ ] `npm test` 全绿
- [ ] `npx tsc --noEmit` 与 `npx tsc -p tsconfig.tests.json --noEmit` 均为 **0 错误**
- [ ] 改了 JS/CSS：按 §2 部署到 `.didasync-dev-config` 指向的 vault（回复里给出部署路径），Reload 后自测；**部署失败（无配置/找不到目录）必须在回复里明确写出「部署失败：原因」**
- [ ] 改了 i18n
- [ ] 改了对外事件或行格式：说明兼容性影响与 `version` 处理

**汇报格式（必须遵守）**：验证与部署**不要单独写成大段**。回复末尾用**一到两句**带过即可，例如：

1. 已通过 build / test，`tsc` 无报错（src / tests）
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
- 修改涉及多个独立逻辑点（如多个独立 bug、功能与文档调整）时，尽量拆成多个原子 commit，每个 commit 只做一件事、可单独理解与回滚，不要把互不相关的改动混在同一个 commit 里。
- 提交前跑完 §5 验证；只暂存本次相关文件，不夹带无关改动。
- 未经明确同意，不要 commit / push / 打 tag / 建 Release；用户说「合并」或「提 PR」即视为授权对应的 commit/push。

### 6.3 用户说「合并」（没提 PR）时

1. **合并前先检查 `git status`**：确认工作区没有未提交的无关改动或未跟踪的临时/敏感文件（如 `.didasync-dev-config`、`data.json`）。
2. 在当前分支 commit 全部相关改动。
3. `git switch main && git pull --ff-only`。
4. `git merge --no-ff <branch>`（保留特性边界；冲突就地解决并在回复里说明）。
5. **合并后重跑 §5 验证**（build / test / tsc）。
6. **合并完直接推送**：`git push origin main`，不要再询问用户。
7. `git branch -d <branch>`；若分支 push 过，再 `git push origin --delete <branch>`。

### 6.4 用户要 PR 时

1. 分支内 commit 完成并推送：`git push -u origin <branch>`。
2. **先查重**：`gh pr list --state all`；同类改动已有 **open** PR → 在其分支追加提交，不要重复开。
3. 建 PR：`gh pr create --base main --head <branch> --title "type(scope): summary" --body "..."`；body 至少写：动机 / 改动点 / 验证结果（build、test、tsc 0 错误）/ 兼容性影响（i18n、行格式、`eventOut` 契约）。大段说明用文件传 `--body-file`，别在 shell 里拼长字符串。
4. **PR 不自动合并**：等用户 review 或明确说「合并 PR」；没授权不要 `gh pr merge`。
5. 用户同意合并后：`gh pr merge <n> --merge --delete-branch`（用户指定 squash/rebase 时照办），再本地 `git switch main && git pull --ff-only && git branch -d <branch>`。
6. 合进 `main` 后该分支不再继续开发；要接着改就新开分支。

### 6.5 仓库与拆分

- **本仓库已独立**：不再向原上游 `CYZice/Obsidian-DidaSync` 发起 PR，也不维护 `upstream` 远程。PR 默认开在**本仓库**（base = `main`，head = 你的分支）。
- **改动要拆分**：多个互不相关的改动拆成多个独立 PR（如 bug 修复、文档、时间线界面、日历界面各自一个）；有依赖的才合并进同一个 PR，或在 PR 里注明依赖顺序。

## 7. AI 如何自主维护本文件

- **何时更新**：新增/移动模块 → 补 §3；发现可复现的坑 → 补 §4；构建/测试/端口/契约变化 → 改 §1/§2/§4；用户纠正过你的假设 → 补 §4。
- **怎么写**：**先验证再写**（跑过命令或看过代码路径），不猜测；一条一义、可执行；写清"症状 → 正确做法"，不写泛泛道理。
- **修改需先征得用户同意**：未经用户明确同意，不得修改 `AGENTS.md`。
- **边界**：只增改**有证据**的条目；不整篇重写；改动小而聚焦；不确定就**问用户**，不编造。
- **纪律**：保持精简（本文件是省 token 用的，不是百科）；合并/删除重复或过时条目。**不要在本文件里维护变更记录**：历史看 `git log`，大段记录归档到仓库根 `CHANGELOG.md`，有长期价值的经验写进 §4。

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
