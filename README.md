<h1 align="center">DidaFocus</h1>

<p align="center"><b>让滴答清单 / TickTick 的任务，自然进入 Obsidian。</b></p>

<p align="center">
在手机上快速记录，在 Obsidian 中安排、书写和回顾。DidaFocus 将行动系统与笔记系统连接为一个连续的工作流。
</p>


<p align="center">
<a href="https://github.com/SavingPot/Obsidian-DidaFocus/stargazers"><img src="https://img.shields.io/github/stars/SavingPot/Obsidian-DidaFocus?style=flat-square&color=6c5ce7" alt="GitHub Stars"></a>
<a href="https://github.com/SavingPot/Obsidian-DidaFocus/releases/latest"><img src="https://img.shields.io/github/v/release/SavingPot/Obsidian-DidaFocus?style=flat-square&color=00b894" alt="Latest Release"></a>
<a href="https://github.com/SavingPot/Obsidian-DidaFocus/blob/main/LICENSE"><img src="https://img.shields.io/github/license/SavingPot/Obsidian-DidaFocus?style=flat-square&color=636e72" alt="License"></a>
</p>

<p align="center"><a href="./README_EN.md">English</a> | <b>简体中文</b></p>

## 从收集，到完成，再到回顾

| 记录行动 | 安排执行 | 沉淀回顾 |
| :-- | :-- | :-- |
| 在滴答清单 / TickTick 中快速记录任务和笔记。 | 在 Obsidian 侧边栏、时间块和日历中组织任务。 | 将任务写入日记、周记或复盘笔记。 |

| 任务侧边栏 | 时间块视图 |
| :--: | :--: |
| ![任务侧边栏中的项目和展开的子任务](./assets/readme/zh/task-sidebar.png) | ![同一组任务在当天的时间块](./assets/readme/zh/time-block.png) |
| 按项目整理任务和子任务。 | 把任务安排到当天的时间轴上。 |

## 选择你的工作方式

### 同步任务

在 Obsidian 中查看、创建、完成和整理滴答任务。支持项目、子任务、拖拽、日期、提醒与重复规则的双向同步。

### 在笔记里行动

把 Markdown 的 `- [ ]` 关联到滴答任务；或按日、周、月、年把任务写进你的笔记模板。也可以直接在正文插入 `didafocus` 代码块，把可交互的任务列表嵌进笔记，不用打开侧边栏。

要创建子任务，请先在“同步”设置中开启“根据缩进创建子任务”，再同步或关联父任务，缩进其下方的 checkbox 并执行创建滴答任务。

![任务写入笔记的设置](./assets/readme/zh/note-settings.png)

### 按月安排，按年回顾

周历、月历和年历都只显示或统计顶层任务。在周历或月历点开父任务，再点子任务计数即可展开。月历日期格放不下当天所有顶层任务时，点击「+N」查看完整列表。在年历勾选「显示已完成」，将鼠标悬停在高亮日期上，即可查看当天的待办和完成数量。

![十二月的待办和已完成任务](./assets/readme/zh/month.png)

![标出有任务日期的年历](./assets/readme/zh/year.png)

### 把闪念带回 Vault

将滴答 NOTE 一条一文件同步为 Markdown，继续在 Obsidian 中扩写、整理和回顾。

## 功能一览

| 功能 | 何时使用 | 入口 |
| --- | --- | --- |
| 双向任务同步 | 在两个应用中处理同一组任务 | DidaFocus 侧边栏 / 命令“手动双向同步” |
| 原生任务同步 | 希望在笔记中直接管理待办 | 设置 -> 同步 -> 启用原生任务同步 |
| 任务写入笔记 | 写日记、周记、计划与复盘 | 命令“同步任务到笔记” |
| 笔记内嵌任务块 | 想在正文里直接查看和勾选任务，不打开侧边栏 | 命令“插入笔记内嵌任务块” |
| 滴答笔记同步 | 保存手机闪念或滴答 NOTE | 设置 -> 同步 -> 启用滴答笔记同步 |
| 时间块、日历、番茄钟 | 安排一天、回顾进度、专注执行 | 任务侧边栏顶部入口；番茄钟为独立窗口，关窗后计时继续 |
| 四象限 | 按优先级区分重要 / 紧急任务，可按日期筛选 | 侧边栏顶部入口、功能区图标或命令“显示四象限视图” |
| MCP / AI | 让兼容 MCP 的 AI 协助管理任务 | 设置 -> MCP（桌面端） |

> **两种笔记功能的区别**：任务写入笔记是按时间范围生成任务汇总；滴答笔记同步是把 NOTE 保存为单独的 Markdown 文件。两者可以同时使用。

> **标签颜色说明**：滴答开放 API（`GET /open/v1/tag`）会返回标签颜色，DidaFocus 同步时按标签名缓存并优先使用真实颜色；没有颜色（旧缓存或本地新建标签）时按标签名在本地稳定生成，仅用于界面区分，不会写回滴答账号。

> **收集箱颜色说明**：滴答开放 API 不提供收集箱颜色（清单接口的收集箱数据没有 `color` 字段，`POST /open/v1/preference` 也只返回时区），所以 **收集箱颜色无法自动同步，只能手动设置**。设置方法：`设置 -> DidaFocus -> 界面 -> 启用收集箱颜色显示`，开启后「收集箱颜色」默认使用 `#7BCAD3`，也可以改成与滴答里一致的颜色；颜色只保存在本地，不会写回滴答账号。关闭开关则不显示颜色标记，点重置按钮恢复默认色。

## 3 步开始

1. [安装并启用插件](#安装)。
2. 打开 `设置 -> DidaFocus -> OAuth`，完成 Dida365 或 TickTick 授权。
3. 点击功能区 DidaFocus 图标，或运行 **打开滴答清单**，然后执行一次 **手动双向同步**。

日常使用建议在 `设置 -> 同步` 开启自动同步。

## 使用指南

完整操作与边界说明请阅读 [DidaFocus 使用指南](./docs/USER_GUIDE_ZH.md)：

- [同步并组织任务](./docs/USER_GUIDE_ZH.md#同步并组织任务)
- [在 Markdown 中管理待办](./docs/USER_GUIDE_ZH.md#在-markdown-中管理待办)
- [将任务写入笔记](./docs/USER_GUIDE_ZH.md#将任务写入笔记)
- [同步滴答笔记](./docs/USER_GUIDE_ZH.md#同步滴答笔记)
- [安排、回顾与专注](./docs/USER_GUIDE_ZH.md#安排回顾与专注)
- [MCP / AI](./docs/USER_GUIDE_ZH.md#mcp--ai桌面端)

插件内也提供 **设置 -> DidaFocus -> 指南**：按使用场景说明功能，并可直接跳转到相应设置。

## 安装

### 官方插件市场

1. 打开 Obsidian 的 `设置 -> 第三方插件`。
2. 点击 `浏览`，搜索 `DidaFocus`。
3. 安装并启用插件。

![Obsidian 第三方插件市场中的 DidaFocus](./assets/readme/zh/market.png)

### 手动安装

1. 从 [Releases](https://github.com/SavingPot/Obsidian-DidaFocus/releases) 下载最新的 `main.js`、`manifest.json` 和 `styles.css`。
2. 放入 `<vault>/.obsidian/plugins/didafocus/`。
3. 在 Obsidian 设置中启用插件。

## 授权与隐私

- DidaFocus 通过官方 OAuth 2.0 连接 Dida365 或 TickTick，不保存用户名或密码。
- OAuth token、MCP token 与插件设置均保存在本地 Obsidian 插件数据中。
- MCP 服务仅监听本机 `127.0.0.1`；请勿公开 token。
- 插件不上传遥测数据，也不包含广告。

### 不要把 `data.json` 同步到其他设备

`.obsidian/plugins/didafocus/data.json` 是**本机状态**，不是用来同步的文件。它保存 OAuth / MCP token（凭据）、本地任务缓存和待同步队列，而且 Obsidian 打开期间插件会不断重写它。用 Syncthing、Dropbox 等工具实时同步它会带来实际问题：

- 两台设备同时写入会不断产生冲突文件（`data.sync-conflict-*.json`）、让任务缓存过期，还可能丢掉或重放待同步操作——例如在滴答服务器上出现重复任务。
- 队列和每台设备各自的界面状态（折叠、排序等）都是设备本地的，跨设备合并没有意义。
- token 是每台设备各自的授权，分别授权更安全。

把 `data.json` 排除在同步范围之外：

- **Syncthing**：把 `<vault>/.obsidian/plugins/didafocus/data.json` 加进忽略规则（`.stignore`），或用其他方式排除这个文件。
- 其他同步工具：如果支持按路径选择，排除同一个文件（或整个 `.obsidian/plugins/didafocus/` 目录）。

排除它不会丢东西：每台设备下次同步时会从服务器重建任务缓存，并用自己的 token 重新连接。

授权失败、移动端手动授权或同步异常，请查看[使用指南中的常见问题](./docs/USER_GUIDE_ZH.md#常见问题)。

## 支持

欢迎提交 [Issue](https://github.com/SavingPot/Obsidian-DidaFocus/issues) 或 Pull Request。

## 特别鸣谢

本项目最初是 [CYZice/Obsidian-DidaSync](https://github.com/CYZice/Obsidian-DidaSync) 的分支。由于原作者后续维护有限，导致开发困难（需要处理各种 git 问题），以及可能存在的意见分歧，现已基于当时的上游 `main` 独立发展为个人项目，后续也有可能合并上游的部分修改。感谢原作者与贡献者打下的基础。

## 许可证

[GPL-3.0-only 许可证](LICENSE)
