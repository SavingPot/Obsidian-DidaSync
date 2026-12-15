import { App, Menu, Notice, Platform } from "obsidian";
import DidaSyncPlugin from "../main";
import { DatePickerModal } from "../modals/DatePickerModal";
import { TaskScheduleValue } from "../taskSchedule";
import { resolveTaskIndex } from "../taskIndex";
import { formatRelativeDayLabel } from "../relativeDate";
import { DidaTask, INBOX_PROJECT_NAME } from "../types";
import { isTaskDateLayerTarget, setIconElement, setTextWithIcon, showToggleMenu } from "../utils";

/**
 * 任务详情浮层（外壳）。
 *
 * 侧边栏列表和时间线日历都用同一个浮层：挂在 document.body 上、跟随锚点行定位，
 * 点外部 / Esc / 滚动越界时关闭，关闭前先 flush 正在编辑的内容。
 * 面板内容由 `TaskDetailsPanel` 渲染，两边共用。
 */
export class TaskDetailsPopup {
    readonly el: HTMLElement;
    private anchor: HTMLElement;
    private readonly onDismiss: (() => void) | null;
    private cleanup: (() => void) | null = null;
    private flush: (() => void) | null = null;
    private closed = false;

    constructor(anchor: HTMLElement, options: { extraClass?: string; onDismiss?: () => void } = {}) {
        this.anchor = anchor;
        this.onDismiss = options.onDismiss || null;

        const doc = anchor.ownerDocument || document;
        const cls = options.extraClass
            ? `dida-task-details dida-task-details-popup ${options.extraClass}`
            : "dida-task-details dida-task-details-popup";
        const popup = doc.body.createDiv(cls);

        const anchorRect = anchor.getBoundingClientRect();
        const viewportWidth = Math.max(200, window.innerWidth - 16);
        const width = Math.min(Math.max(anchorRect.width, 280), 460, viewportWidth);
        popup.style.width = `${Math.round(width)}px`;
        // 长检查项 / 长介绍不把浮层撑到近满屏：最多约屏幕 2/3 高，超出在浮层内滚动。
        popup.style.maxHeight = `${Math.max(240, Math.round(window.innerHeight * 2 / 3))}px`;
        this.el = popup;

        const win = doc.defaultView || window;
        const onPointerDown = (event: PointerEvent) => {
            if (this.closed) return;
            const target = event.target as Node | null;
            if (!target) return;
            const currentAnchor = this.anchor;
            if (popup.contains(target) || currentAnchor === target || currentAnchor.contains(target)) return;
            const targetEl = target instanceof Element ? target : target.parentElement;
            // 日期选择器的整层（isTaskDateLayerTarget，与日期选择器自身的关闭逻辑共用）、
            // Obsidian 菜单、弹窗、时间线窗口里的点击不应关闭详情面板；
            // 宿主视图顶栏（同步 / 视图切换按钮）也不算「点外部」：否则点同步会先关掉浮层，
            // 看起来就像同步把详情关了（真正该做的是刷新后保留）。
            if (isTaskDateLayerTarget(targetEl) || targetEl?.closest(".menu, .modal-container, .dida-timeline-custom-window, .dida-task-header")) return;
            this.close();
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape" || event.key === "Esc") {
                // Esc 只关详情浮层：不要让外层的时间线窗口/其他键盘处理跟着一起关。
                event.stopPropagation();
                this.close();
            }
        };
        const onReflow = (event: Event) => {
            if (event.type === "scroll") {
                const target = event.target as Node | null;
                if (target && popup.contains(target)) return;
            }
            this.reposition();
        };

        doc.addEventListener("pointerdown", onPointerDown, true);
        doc.addEventListener("keydown", onKeyDown, true);
        win.addEventListener("resize", onReflow);
        doc.addEventListener("scroll", onReflow, true);
        this.cleanup = () => {
            doc.removeEventListener("pointerdown", onPointerDown, true);
            doc.removeEventListener("keydown", onKeyDown, true);
            win.removeEventListener("resize", onReflow);
            doc.removeEventListener("scroll", onReflow, true);
        };

        this.reposition();
    }

    isAnchoredTo(anchor: HTMLElement): boolean {
        return this.anchor === anchor;
    }

    getAnchorElement(): HTMLElement {
        return this.anchor;
    }

    /**
     * 列表重建后把同一浮层原位挂到新行上（不重建内容）。
     * 编辑中用它保住焦点/光标/未保存草稿；锚点行被替换时必须重新定位。
     */
    retarget(anchor: HTMLElement) {
        if (this.closed || this.anchor === anchor) return;
        this.anchor = anchor;
        this.reposition();
    }

    /** 浮层里有正在输入的控件（标题/描述/检查项等）：重建时应只重定位，不重建内容。 */
    isEditing(): boolean {
        if (this.closed) return false;
        const active = this.el.ownerDocument.activeElement as HTMLElement | null;
        if (!active || !this.el.contains(active)) return false;
        const tag = active.tagName;
        return tag === "INPUT" || tag === "TEXTAREA" || active.isContentEditable;
    }

    /** 关闭前执行的落盘动作（自动保存正在编辑的标题/描述）。 */
    setFlushHandler(flush: (() => void) | null) {
        this.flush = flush;
    }

    reposition() {
        if (this.closed) return;
        const popup = this.el;
        const anchor = this.anchor;
        if (!anchor.isConnected) {
            this.close();
            return;
        }

        const margin = 8;
        const anchorRect = anchor.getBoundingClientRect();
        const popupRect = popup.getBoundingClientRect();
        if (anchorRect.bottom < 0 || anchorRect.top > window.innerHeight) {
            this.close();
            return;
        }

        const maxLeft = Math.max(margin, window.innerWidth - popupRect.width - margin);
        const left = Math.min(Math.max(margin, anchorRect.left), maxLeft);
        let top = anchorRect.bottom + 6;
        if (top + popupRect.height > window.innerHeight - margin) {
            const above = anchorRect.top - popupRect.height - 6;
            top = above >= margin ? above : Math.max(margin, window.innerHeight - popupRect.height - margin);
        }

        popup.style.left = `${Math.round(left)}px`;
        popup.style.top = `${Math.round(top)}px`;
    }

    close() {
        if (this.closed) return;
        this.closed = true;
        const flush = this.flush;
        this.flush = null;
        if (flush) {
            try { flush(); } catch (e) { }
        }
        if (this.cleanup) {
            this.cleanup();
            this.cleanup = null;
        }
        this.el.remove();
        this.onDismiss?.();
    }
}

export type TaskDetailsPanelOptions = {
    app: App;
    plugin: DidaSyncPlugin;
    task: DidaTask;
    /** 浮层里放内容的容器（通常是 TaskDetailsPopup.el）。 */
    container: HTMLElement;
    tab?: string;
    /** 标题/描述自动增高后重新定位浮层。 */
    onLayout?: () => void;
    /** 标题落盘后同步宿主里那一行的标题文本。 */
    onTitleSaved?: (title: string) => void;
    /** 检查项改动落盘后通知宿主刷新。 */
    onCheckItemsChanged?: () => void;
    /** 任务被移动到别的清单后通知宿主刷新。 */
    onProjectChanged?: () => void;
    /** 切换优先级：由宿主负责落盘与刷新。 */
    onPriorityChange?: (task: DidaTask, priority: number) => void | Promise<void>;
    /** 切换日期/时间：由宿主负责落盘与刷新。 */
    onScheduleChange: (
        index: number,
        value: TaskScheduleValue
    ) => void | Promise<void>;
    /** 请求关闭浮层（如解绑 markdown 链接后）。 */
    onRequestClose?: () => void;
    /** 手机端右下角「⋯」入口：打开任务右键菜单（宿主负责）。 */
    onMoreActions?: (event: MouseEvent) => void;
    /** 面板里的原生菜单（优先级 / 清单）开闭通知：宿主据此在菜单打开期间暂缓列表重建。 */
    onMenuOpen?: () => void;
    onMenuClose?: () => void;
};

function priorityLabel(plugin: DidaSyncPlugin, priority: number): string {
    if (priority === 5) return plugin.t("taskView.priorityHigh");
    if (priority === 3) return plugin.t("taskView.priorityMedium");
    if (priority === 1) return plugin.t("taskView.priorityLow");
    return plugin.t("taskView.priorityNone");
}

function priorityClassName(priority: number): string {
    if (priority === 5) return "high";
    if (priority === 3) return "medium";
    if (priority === 1) return "low";
    return "none";
}

function buildPriorityMenuTitle(label: string, kind: string): DocumentFragment {
    const fragment = document.createDocumentFragment();
    const iconEl = document.createElement("span");
    iconEl.className = `dida-priority-menu-icon dida-priority-menu-icon-${kind}`;
    setIconElement(iconEl, "flag");
    fragment.appendChild(iconEl);
    fragment.appendChild(document.createTextNode(label));
    return fragment;
}

function applyPriorityButtonState(plugin: DidaSyncPlugin, button: HTMLElement, priority: number) {
    button.classList.remove("dida-priority-high", "dida-priority-medium", "dida-priority-low");
    if (priority === 5) button.classList.add("dida-priority-high");
    else if (priority === 3) button.classList.add("dida-priority-medium");
    else if (priority === 1) button.classList.add("dida-priority-low");
    button.setAttribute("aria-label", priorityLabel(plugin, priority));
}

/**
 * 任务详情面板内容：标题 / 检查项 / 描述 / 底部（清单 · 优先级 · 日期 · markdown 链接）。
 *
 * 侧边栏（TaskView）和时间线日历（TimelineViewModal）共用这一份实现，
 * 改动只写一次，两个入口自动一致。宿主差异通过 options 回调注入。
 */
export class TaskDetailsPanel {
    private readonly options: TaskDetailsPanelOptions;
    private readonly task: DidaTask;
    private titleInput: HTMLTextAreaElement | null = null;
    private contentTextarea: HTMLTextAreaElement | null = null;
    private contentField = "content";
    private savedTitle = "";
    private savedContent = "";
    private flushDetails: () => Promise<void> = async () => { };

    constructor(options: TaskDetailsPanelOptions) {
        this.options = options;
        this.task = options.task;
        this.render();
    }

    /** 立即落盘正在编辑的标题/描述（浮层关闭前调用）。 */
    flush() {
        void this.flushDetails();
    }

    private get plugin(): DidaSyncPlugin {
        return this.options.plugin;
    }

    private resolveLiveIndex(): number {
        return resolveTaskIndex(this.plugin.settings.tasks, this.task, (this.task as any).originalIndex);
    }

    private relayout() {
        this.options.onLayout?.();
    }

    private render() {
        const { container, plugin } = this.options;
        const currentTask = this.task;
        currentTask.content = typeof currentTask.content === "string" ? currentTask.content : (currentTask.content || "");
        currentTask.desc = typeof currentTask.desc === "string" ? currentTask.desc : (currentTask.desc || "");
        currentTask.items = currentTask.items || [];

        // ---- 检查项进度条（吸附在浮层顶部；只统计检查项，不含子任务） ----
        const progressBar = container.createDiv("dida-task-detail-progress");
        const progressFill = progressBar.createDiv("dida-task-detail-progress-fill");
        const updateCheckProgress = () => {
            const items = currentTask.items || [];
            progressBar.toggleClass("is-empty", items.length === 0);
            if (items.length === 0) return;
            const done = items.filter(item => item && item.status === 1).length;
            progressFill.setCssStyles({ width: `${(done / items.length) * 100}%` });
            progressBar.setAttribute("aria-label", plugin.t("taskView.checkItemsProgress", { done, total: items.length }));
        };

        // ---- 标题 ----
        const titleRow = container.createDiv("dida-task-detail-header");
        const titleInput = titleRow.createEl("textarea", { cls: "dida-task-detail-title-input" });
        this.titleInput = titleInput;
        titleInput.value = currentTask.title || "";
        titleInput.placeholder = plugin.t("taskView.detailTitlePlaceholder");
        titleInput.spellcheck = false;
        titleInput.rows = 1;
        const autoGrowTitle = () => {
            titleInput.setCssStyles({ height: "auto" });
            titleInput.setCssStyles({ height: `${Math.max(24, titleInput.scrollHeight)}px` });
            this.relayout();
        };
        titleInput.addEventListener("input", autoGrowTitle);
        // 必须在挂载时同步撑开：延后到 setTimeout 会先按单行高度绘制一帧再跳成多行，
        // 同步刷新重绘时看起来就是文字闪一下。
        autoGrowTitle();

        // ---- 检查项 ----
        const checkSection = container.createDiv("dida-task-detail-check-items");
        const checkList = checkSection.createDiv("dida-check-items-list");
        const addCheckItemBtn = checkSection.createEl("button", { cls: "dida-task-detail-add-check" });
        setIconElement(addCheckItemBtn, "plus");
        addCheckItemBtn.createSpan({ text: plugin.t("timeline.addCheckItem") });

        const persistCheckItems = async (immediate: boolean) => {
            const index = this.resolveLiveIndex();
            if (index === -1) return;
            const task = plugin.settings.tasks[index];
            task.items = currentTask.items;
            if (task.items && task.items.length > 0) {
                if (task.content && !task.desc) task.desc = task.content;
                else if (task.desc && !task.content) task.content = task.desc;
            }
            task.updatedAt = new Date().toISOString();
            this.options.onCheckItemsChanged?.();
            await plugin.saveSettings();
            if (plugin.settings.accessToken && task.didaId) {
                if (immediate) {
                    try { await plugin.updateTaskInDidaList(task); } catch (e) { }
                } else {
                    setTimeout(() => {
                        void plugin.updateTaskInDidaList(task).catch(() => { });
                    }, 0);
                }
            }
        };

        const renderCheckItems = () => {
            checkList.empty();
            checkSection.toggleClass("is-empty", !(currentTask.items && currentTask.items.length > 0));
            updateCheckProgress();
            if (!currentTask.items || currentTask.items.length === 0) return;

            currentTask.items.forEach((item: any, idx: number) => {
                const itemDiv = checkList.createDiv("dida-check-item dida-task-detail-check-item");
                const cb = itemDiv.createEl("input", { type: "checkbox" });
                cb.checked = item.status === 1;
                const input = itemDiv.createEl("input", {
                    type: "text",
                    value: item.title,
                    cls: item.status === 1 ? "dida-task-completed dida-task-detail-check-input" : "dida-task-detail-check-input",
                    placeholder: plugin.t("timeline.checkItemPlaceholder")
                });

                cb.onchange = () => {
                    item.status = cb.checked ? 1 : 0;
                    if (cb.checked) {
                        item.completedTime = new Date().toISOString();
                        input.classList.add("dida-task-completed");
                    } else {
                        item.completedTime = null;
                        input.classList.remove("dida-task-completed");
                    }
                    updateCheckProgress();
                    void persistCheckItems(false);
                };

                input.onchange = () => {
                    item.title = input.value;
                    void persistCheckItems(false);
                };

                input.onkeydown = (e) => {
                    if (e.key !== "Enter" || e.isComposing) return;
                    e.preventDefault();
                    item.title = input.value;
                    const nextItem = {
                        id: Date.now().toString(),
                        title: "",
                        status: 0,
                        sortOrder: idx + 1
                    };
                    currentTask.items.splice(idx + 1, 0, nextItem);
                    currentTask.items.forEach((entry: any, order: number) => {
                        if (entry && typeof entry === "object") entry.sortOrder = order;
                    });
                    void persistCheckItems(false);
                    renderCheckItems();
                    const checkInputs = Array.from(checkList.querySelectorAll("input[type=\"text\"]")) as HTMLInputElement[];
                    checkInputs[idx + 1]?.focus();
                };

                const delBtn = itemDiv.createEl("button", { cls: "dida-task-delete dida-task-detail-check-delete" });
                setIconElement(delBtn, "x");
                delBtn.onclick = (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    currentTask.items.splice(idx, 1);
                    void persistCheckItems(true);
                    renderCheckItems();
                };
            });
        };
        renderCheckItems();

        addCheckItemBtn.onclick = () => {
            if (!currentTask.items) currentTask.items = [];
            currentTask.items.push({
                id: Date.now().toString(),
                title: "",
                status: 0,
                sortOrder: currentTask.items.length
            });
            void persistCheckItems(false);
            renderCheckItems();
            const checkInputs = Array.from(checkList.querySelectorAll("input[type=\"text\"]")) as HTMLInputElement[];
            const lastInput = checkInputs[checkInputs.length - 1];
            if (lastInput) lastInput.focus();
        };

        // ---- 描述 ----
        const contentRow = container.createDiv("dida-task-detail-content");
        let contentValue = currentTask.content || "";
        if (currentTask.kind === "CHECKLIST") {
            this.contentField = "desc";
            contentValue = currentTask.desc || "";
        }
        const contentTextarea = contentRow.createEl("textarea", { cls: "dida-task-detail-textarea" });
        this.contentTextarea = contentTextarea;
        contentTextarea.placeholder = plugin.t("timeline.contentPlaceholder");
        contentTextarea.value = contentValue;
        const autoGrowTextarea = () => {
            contentTextarea.setCssStyles({ height: "auto" });
            contentTextarea.setCssStyles({ height: `${Math.max(64, contentTextarea.scrollHeight)}px` });
            this.relayout();
        };
        contentTextarea.addEventListener("input", autoGrowTextarea);
        // 同标题：同步撑开，避免重建后先绘制塌缩状态导致文字闪。
        autoGrowTextarea();

        // ---- 底部：清单 / 优先级 / 日期 ----
        const footer = container.createDiv("dida-task-detail-footer");
        const projectSpan = footer.createEl("span", { cls: "dida-task-detail-project dida-clickable-project" });
        setTextWithIcon(projectSpan, plugin.getProjectDisplayName(currentTask.projectName || INBOX_PROJECT_NAME), "folder");
        projectSpan.setAttribute("aria-label", plugin.t("taskView.switchProject"));
        projectSpan.onclick = (event) => {
            event.stopPropagation();
            this.openProjectSwitchMenu(projectSpan);
        };

        const priorityBtn = footer.createEl("button", { cls: "dida-task-detail-priority-btn" });
        setIconElement(priorityBtn, "flag");
        applyPriorityButtonState(plugin, priorityBtn, currentTask.priority || 0);
        priorityBtn.onclick = (event) => {
            event.stopPropagation();
            this.openPriorityMenu(priorityBtn);
        };

        const dateChip = footer.createEl("span", { cls: "dida-task-detail-date dida-clickable-date" });
        dateChip.setAttribute("aria-label", plugin.t("timeline.setDueDate"));
        const renderDateChip = () => {
            dateChip.empty();
            dateChip.removeClass("overdue", "today", "is-empty");
            const dueValue = currentTask.dueDate || currentTask.startDate;
            const dueDate = dueValue ? new Date(dueValue) : null;
            if (!dueDate || Number.isNaN(dueDate.getTime())) {
                dateChip.textContent = plugin.t("taskView.setDate");
                dateChip.addClass("is-empty");
                return;
            }
            const timeLabel = `${String(dueDate.getHours()).padStart(2, "0")}:${String(dueDate.getMinutes()).padStart(2, "0")}`;
            const dayLabel = formatRelativeDayLabel(dueValue, {
                language: plugin.getUiLanguage(),
                translate: (key, params) => plugin.t(key, params),
                style: plugin.settings.relativeDateStyle === "days" ? "days" : "weekday"
            });
            const startDate = currentTask.startDate ? new Date(currentTask.startDate) : null;
            const isCrossDay = !!startDate
                && !Number.isNaN(startDate.getTime())
                && startDate.toDateString() !== dueDate.toDateString();
            dateChip.textContent = isCrossDay
                ? `${startDate!.getMonth() + 1}/${startDate!.getDate()}–${dueDate.getMonth() + 1}/${dueDate.getDate()}`
                : currentTask.isAllDay
                    ? (plugin.settings.hideAllDayTimeRange ? dayLabel : `${dayLabel} · ${plugin.t("schedule.allDay")}`)
                    : `${dayLabel} ${timeLabel}`;
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);
            const compareDay = new Date(dueDate);
            compareDay.setHours(0, 0, 0, 0);
            if (currentTask.status !== 2 && compareDay.getTime() < todayStart.getTime()) {
                dateChip.addClass("overdue");
            } else if (compareDay.getTime() === todayStart.getTime()) {
                dateChip.addClass("today");
            }
        };
        renderDateChip();

        // 手机端：详情右下角「⋯」入口，打开与任务行一致的右键菜单全部功能。
        if (Platform.isMobile && this.options.onMoreActions) {
            const moreBtn = footer.createEl("button", { cls: "dida-task-detail-more-btn" });
            setIconElement(moreBtn, "more-horizontal");
            moreBtn.setAttribute("aria-label", plugin.t("taskView.moreActions"));
            moreBtn.onclick = (event) => {
                event.stopPropagation();
                event.preventDefault();
                this.options.onMoreActions?.(event);
            };
        }

        // ---- markdown 链接（只有绑定了滴答任务的行才有） ----
        if (currentTask.didaId) {
            void plugin.findFilesWithDidaId(currentTask.didaId).then(files => {
                if (files.length === 0) return;
                const linkText = files.length === 1 ? "🔗 " + files[0].basename : "🔗 " + plugin.t("taskView.linkedFiles", { count: files.length });
                const jumpBtn = footer.createEl("button", { text: linkText, cls: "dida-task-jump-btn dida-task-detail-link-btn" });
                jumpBtn.onclick = async () => {
                    await plugin.jumpToDidaIdInFile(currentTask.didaId!, jumpBtn);
                };

                const unlinkBtn = footer.createEl("button", {
                    cls: "dida-task-delete-link-btn",
                    attr: { "aria-label": plugin.t("taskView.unlinkMarkdown") }
                });
                setIconElement(unlinkBtn, "x");
                unlinkBtn.onclick = async (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    if (confirm(plugin.t("taskView.confirmRemoveAllLinks"))) {
                        await plugin.deleteDidaIdFromMarkdown(currentTask.didaId!);
                        this.options.onRequestClose?.();
                    }
                };
            });
        }

        // ---- 自动保存 ----
        this.savedTitle = currentTask.title;
        this.savedContent = contentValue;
        const flushDetails = async () => {
            const nextTitle = (titleInput.value || "").trim();
            const nextContent = contentTextarea.value;
            if (!nextTitle) {
                titleInput.value = this.savedTitle;
                return;
            }
            if (nextTitle === this.savedTitle && nextContent === this.savedContent) return;
            this.savedTitle = nextTitle;
            this.savedContent = nextContent;
            const index = this.resolveLiveIndex();
            if (index === -1) return;
            const task = plugin.settings.tasks[index];
            // 有检查项时滴答会同时用到 content / desc，保持两边同步（与列表详情原有行为一致）
            if (task.items && task.items.length > 0) {
                task.content = nextContent;
                task.desc = nextContent;
            }
            // saveTaskDetails 会在首个 await 前同步写入 task 字段；先通知宿主原地刷新标题，
            // 再等本地保存/远端同步，避免界面等同步完成才更新。
            const pending = plugin.saveTaskDetails(index, nextTitle, nextContent, this.contentField);
            this.options.onTitleSaved?.(nextTitle);
            await pending;
        };
        this.flushDetails = flushDetails;

        titleInput.addEventListener("blur", () => { void flushDetails(); });
        contentTextarea.addEventListener("blur", () => { void flushDetails(); });
        titleInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                void flushDetails();
                titleInput.blur();
            }
        });
        contentTextarea.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void flushDetails();
                contentTextarea.blur();
            }
        });

        dateChip.onclick = (e) => {
            e.stopPropagation();
            void flushDetails();
            const index = this.resolveLiveIndex();
            if (index === -1) return;
            new DatePickerModal(this.options.app, currentTask.startDate || currentTask.dueDate || null, async (value) => {
                const pending = this.options.onScheduleChange(index, value);
                renderDateChip();
                this.relayout();
                await pending;
            }, dateChip, plugin, index, { popupClass: "dida-sidebar-date-popup" }).open();
        };

        if (this.options.tab === "check-items-tab" && currentTask.items && currentTask.items.length > 0) {
            window.setTimeout(() => checkSection.scrollIntoView({ block: "nearest" }), 60);
        }
        // 打开详情时是否自动全选标题由设置控制（默认关）；
        // 移动端聚焦会立刻呼出虚拟键盘，所以始终跳过。
        if (plugin.settings.autoSelectTaskTitleOnOpen === true && !Platform.isMobile) {
            window.setTimeout(() => {
                titleInput.focus();
                titleInput.select();
            }, 100);
        }
    }

    /** 原生菜单开关时通知宿主（TaskView 在菜单打开期间暂停列表重建，关闭后合并刷新）。 */
    private showPanelMenu(anchor: HTMLElement, build: (menu: Menu) => void) {
        showToggleMenu(anchor, build, (open) => {
            if (open) this.options.onMenuOpen?.();
            else this.options.onMenuClose?.();
        });
    }

    private openPriorityMenu(anchor: HTMLElement) {
        const plugin = this.plugin;
        const current = this.task.priority || 0;
        this.showPanelMenu(anchor, menu => {
            ([
                { value: 5, label: plugin.t("taskView.priorityMenuHigh") },
                { value: 3, label: plugin.t("taskView.priorityMenuMedium") },
                { value: 1, label: plugin.t("taskView.priorityMenuLow") },
                { value: 0, label: plugin.t("taskView.priorityNone") }
            ] as Array<{ value: number; label: string }>).forEach(option => {
                menu.addItem(item => {
                    item.setTitle(buildPriorityMenuTitle(option.label, priorityClassName(option.value)))
                        .setChecked(current === option.value)
                        .onClick(async () => {
                            applyPriorityButtonState(plugin, anchor, option.value);
                            const pending = this.options.onPriorityChange?.(this.task, option.value);
                            await pending;
                        });
                });
            });
        });
    }

    private openProjectSwitchMenu(anchor: HTMLElement) {
        const plugin = this.plugin;
        const seen = new Set<string>();
        const currentProjectId = this.task.projectId || "";
        const entries = [
            { id: "inbox", name: plugin.getProjectDisplayName(INBOX_PROJECT_NAME) },
            ...plugin.getProjectCatalog()
                .filter(project => !project.isArchived && !!project.id)
                .map(project => ({ id: project.id, name: plugin.getProjectDisplayName(project.name) }))
        ];
        this.showPanelMenu(anchor, menu => {
            entries.forEach(entry => {
                if (seen.has(entry.id)) return;
                seen.add(entry.id);
                const isCurrent = entry.id === currentProjectId || (entry.id === "inbox" && currentProjectId.includes("inbox"));
                menu.addItem(item => item
                    .setTitle(entry.name)
                    .setChecked(isCurrent)
                    .onClick(async () => {
                        if (isCurrent) return;
                        try {
                            const pending = plugin.moveTaskToProject(this.task, entry.id);
                            this.options.onProjectChanged?.();
                            await pending;
                            new Notice(plugin.t("taskView.taskMovedTo", { name: entry.name }));
                        } catch (error: any) {
                            new Notice(error?.message || plugin.t("taskView.subtaskSetFailed"));
                        }
                    })
                );
            });
        });
    }
}

