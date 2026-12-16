import { App, Editor, EditorPosition, Platform } from "obsidian";
import { RRuleParser } from "../core/RRuleParser";
import { nextMonday, startOfDay } from "../dateUtils";
import DidaFocusPlugin from "../main";
import { DatePickerModal } from "../modals/DatePickerModal";
import { shiftTaskScheduleDates } from "../taskSchedule";
import { parseTaskLine, tasksRepeatToRRule } from "../taskLineFormat";
import { TaskMenuBase } from "./TaskMenuBase";

type QuickDateKind = "today" | "tomorrow" | "dayAfterTomorrow" | "nextWeek" | "clear";

export class TaskActionMenu extends TaskMenuBase {
    app: App;
    plugin: DidaFocusPlugin;
    editor: Editor | null;
    cursor: EditorPosition | null;
    onAction: (action: string, data?: any) => void;
    menuElement: HTMLElement | null;
    isOpen: boolean;
    initialTaskInfo: any;
    private suppressCloseSync = false;

    constructor(app: App, plugin: DidaFocusPlugin, editor: Editor, cursor: EditorPosition, onAction: (action: string, data?: any) => void) {
        super();
        this.app = app;
        this.plugin = plugin;
        this.editor = editor;
        this.cursor = cursor;
        this.onAction = onAction;
        this.menuElement = null;
        this.isOpen = false;
        this.initialTaskInfo = this.extractInitialTaskInfo();
    }

    open() {
        if (this.isOpen && this.rootEl) return;

        document.querySelectorAll(".task-action-menu-inline").forEach(el => {
            if (el !== this.rootEl) el.remove();
        });

        const root = this.createRoot("task-action-menu-inline dida-task-context-menu");
        this.menuElement = root;
        this.isOpen = true;
        if (Platform.isMobile) {
            root.addClass("is-mobile-sheet");
            this.placeMobileActionMenuSheet(root);
            this.enableMobileBackdrop();
        }
        this.renderMainMenu();
        this.activateRoot(root);
    }

    extractInitialTaskInfo() {
        try {
            if (!this.editor || !this.cursor) return null;
            const lineContent = this.editor.getLine(this.cursor.line);
            if (!lineContent) return null;
            const parsed = parseTaskLine(lineContent);
            const didaId = parsed?.didaId
                || lineContent.match(/\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([a-f0-9]+)\)/)?.[1];
            if (!didaId) return null;
            const task = this.plugin.settings.tasks.find(t => t.didaId === didaId);
            if (!task) return null;
            // 以菜单打开瞬间的行内容为快照，避免任务设置里的 dueDate 字符串（如 UTC 格式）与本地行日期不一致时被误判为变更。
            const dateMatch = parsed?.dueDate ? parsed.dueDate.match(/(\d{4}-\d{2}-\d{2})/) : null;
            return {
                didaId,
                title: parsed?.title || "",
                date: dateMatch ? dateMatch[1] : null,
                status: parsed?.checkbox === "x" ? 2 : 0,
                line: this.cursor.line
            };
        } catch (t) {
            return null;
        }
    }

    extractTaskInfo() {
        try {
            if (this.editor && this.cursor) {
                var lineContent = this.editor.getLine(this.cursor.line);
                if (lineContent) {
                    const parsed = parseTaskLine(lineContent);
                    if (parsed && parsed.didaId) {
                        return {
                            didaId: parsed.didaId,
                            title: parsed.title,
                            line: this.cursor.line
                        };
                    }
                }
            }
            return null;
        } catch (t) {
            return null;
        }
    }

    isSamePosition(editor: Editor, cursor: EditorPosition) {
        if (!this.editor || !this.cursor || this.editor !== editor || this.cursor.line !== cursor.line) return false;
        const line = editor.getLine(cursor.line);
        const parsed = parseTaskLine(line);
        return !!parsed && parsed.checkbox === " ";
    }

    protected ignoreOutsideTarget(target: Element): boolean {
        return !!target.closest(".dida-native-task-action-widget");
    }

    /** 菜单骨架钩子：编辑器滚动/缩放时跟随重定位，而不是直接关闭。 */

    protected onRootScroll(): void {
        this.positionMenu();
    }

    protected onRootResize(): void {
        this.positionMenu();
    }

    /** 菜单骨架钩子：行内菜单沿用 selectedIndex 高亮模型，不移动 DOM focus。 */

    protected onMenuClosed(): void {
        if (!this.suppressCloseSync) this.detectAndSyncChanges();
        if (this.plugin && this.plugin.currentTaskActionMenu === this) {
            this.plugin.currentTaskActionMenu = null;
        }
        this.menuElement = null;
        this.isOpen = false;
    }

    close(): void {
        if (!this.isOpen && !this.rootEl) return;
        super.close();
    }

    /** 菜单自身动作触发的关闭不把「关闭前的旧行内容」当成用户手改去延迟同步。 */
    private closeForAction(): void {
        this.suppressCloseSync = true;
        try {
            this.close();
        } finally {
            this.suppressCloseSync = false;
        }
    }

    private getMobileSheetAnchor(): HTMLElement | null {
        const editorEl = this.getEditorElement();
        const host = editorEl?.closest(".cm-editor, .workspace-leaf-content, .modal") as HTMLElement | null;
        return host || editorEl || (document.querySelector(".workspace-leaf-content") as HTMLElement | null);
    }

    /** 手机端行内操作菜单固定在屏幕中间（不再贴着编辑器顶部）。 */
    private placeMobileActionMenuSheet(root: HTMLElement): void {
        const margin = 8;
        const viewportWidth = window.innerWidth || document.documentElement?.clientWidth || 0;
        const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 0;
        const anchorRect = this.getMobileSheetAnchor()?.getBoundingClientRect() || null;
        const maxWidth = Math.max(200, viewportWidth - margin * 2);
        const width = Math.min(Math.max(anchorRect?.width || maxWidth, 200), maxWidth);
        const left = Math.max(margin, Math.round((viewportWidth - width) / 2));
        const maxHeight = Math.max(200, viewportHeight - margin * 2);
        root.style.width = `${Math.round(width)}px`;
        root.style.left = `${left}px`;
        root.style.maxHeight = `${maxHeight}px`;
        const measuredHeight = root.getBoundingClientRect().height;
        const height = measuredHeight > 0 ? Math.min(measuredHeight, maxHeight) : 0;
        const top = height > 0
            ? Math.max(margin, Math.round((viewportHeight - height) / 2))
            : margin;
        root.style.top = `${top}px`;
        root.style.removeProperty("bottom");
    }

    getEditorElement() {
        // @ts-ignore
        if (this.editor?.cm?.dom) return this.editor.cm.dom as HTMLElement;
        // @ts-ignore
        if (this.editor?.getInputField && typeof this.editor.getInputField === "function") return this.editor.getInputField() as HTMLElement;
        // @ts-ignore
        if (this.editor?.dom) return this.editor.dom as HTMLElement;
        return null;
    }

    normalizeRectFromCoords(coords: any) {
        if (!coords || typeof coords.left !== "number" || typeof coords.top !== "number") return null;
        const pageLike = coords.top > window.innerHeight + 80 && coords.top - (window.scrollY || 0) < window.innerHeight + 80;
        const offsetX = pageLike ? (window.scrollX || 0) : 0;
        const offsetY = pageLike ? (window.scrollY || 0) : 0;
        const left = coords.left - offsetX;
        const top = coords.top - offsetY;
        const right = typeof coords.right === "number" ? coords.right - offsetX : left;
        const bottom = typeof coords.bottom === "number" ? coords.bottom - offsetY : top + 22;
        return { left, top, right, bottom };
    }

    getAnchorRect() {
        if (!this.editor || !this.cursor) return null;

        try {
            let coords: any = null;
            const editorAny = this.editor as any;
            if (editorAny.coordsAtPos && typeof editorAny.coordsAtPos === "function") {
                try { coords = editorAny.coordsAtPos(this.cursor); } catch (t) { }
            }
            if (!coords && editorAny.cm?.coordsAtPos) {
                try {
                    const offset = editorAny.posToOffset(this.cursor);
                    coords = editorAny.cm.coordsAtPos(offset);
                } catch (t) { }
            }
            if (!coords && editorAny.cursorCoords && typeof editorAny.cursorCoords === "function") {
                try { coords = editorAny.cursorCoords(true, "page"); } catch (t) { }
            }
            const rect = this.normalizeRectFromCoords(coords);
            if (rect) return rect;
        } catch (t) { }

        const editorEl = this.getEditorElement();
        if (!editorEl) return null;
        const lines = Array.from(editorEl.querySelectorAll(".cm-line"));
        const lineEl = lines[Math.max(0, Math.min(this.cursor.line, lines.length - 1))] as HTMLElement | undefined;
        return lineEl?.getBoundingClientRect() || editorEl.getBoundingClientRect();
    }

    positionMenu() {
        if (!this.menuElement || !this.editor || !this.cursor) return;

        if (this.menuElement.classList.contains("is-mobile-sheet")) {
            this.placeMobileActionMenuSheet(this.menuElement);
            return;
        }

        try {
            this.menuElement.setCssStyles({
                position: "fixed",
                visibility: "visible"
            });

            const margin = 10;
            const anchorRect = this.getAnchorRect();
            const fallbackLeft = Math.max(margin, window.innerWidth / 2 - 120);
            const fallbackTop = Math.max(margin, window.innerHeight / 2 - 120);
            const anchorLeft = anchorRect?.left ?? fallbackLeft;
            const anchorTop = anchorRect?.top ?? fallbackTop;
            const anchorBottom = anchorRect?.bottom ?? fallbackTop + 22;

            this.menuElement.setCssStyles({
                left: `${anchorLeft}px`,
                top: `${anchorBottom + 6}px`
            });

            const popupRect = this.menuElement.getBoundingClientRect();
            let nextLeft = anchorLeft;
            let nextTop = anchorBottom + 6;
            if (nextTop + popupRect.height > window.innerHeight - margin) nextTop = anchorTop - popupRect.height - 6;
            if (nextTop < margin) nextTop = margin;
            if (nextTop + popupRect.height > window.innerHeight - margin) nextTop = Math.max(margin, window.innerHeight - popupRect.height - margin);
            if (nextLeft + popupRect.width > window.innerWidth - margin) nextLeft = window.innerWidth - popupRect.width - margin;
            if (nextLeft < margin) nextLeft = margin;

            this.menuElement.setCssStyles({
                left: `${Math.round(nextLeft)}px`,
                top: `${Math.round(nextTop)}px`
            });
        } catch (t) { }
    }

    detectAndSyncChanges() {
        try {
            if (this.plugin && this.plugin.settings && this.plugin.settings.enableNativeTaskSync && !this.plugin.isTaskActionInProgress && this.editor && this.cursor) {
                const line = this.editor.getLine(this.cursor.line);
                if (line) {
                    const parsed = parseTaskLine(line);
                    if (parsed && parsed.didaId) {
                        const didaId = parsed.didaId;
                        const status = parsed.checkbox === "x" ? 2 : 0;
                        const title = parsed.title;
                        const dateRegex = /^(\s*)-\s\[[ x]\]\s*(.+)📅\s*(\d{4}-\d{2}-\d{2})(.*)$/;
                        const dateMatch = line.match(dateRegex);
                        const newTitle = title;
                        const parsedDateMatch = parsed.dueDate ? parsed.dueDate.match(/(\d{4}-\d{2}-\d{2})/) : null;
                        const newDate = parsedDateMatch ? parsedDateMatch[1] : (dateMatch ? dateMatch[3] : null);
                        let titleChanged = false;
                        let dateChanged = false;
                        let statusChanged = false;
                        if (this.initialTaskInfo) {
                            if (title && title !== this.initialTaskInfo.title) titleChanged = true;
                            const oldDate = this.initialTaskInfo.date || null;
                            if (newDate !== oldDate) dateChanged = true;
                            const oldStatus = this.initialTaskInfo.status || 0;
                            if (status !== oldStatus) statusChanged = true;
                        } else {
                            titleChanged = !!title;
                            dateChanged = !!newDate;
                        }
                        // 延迟回调执行前重新读当前行：期间若已被菜单动作改写，旧快照的同步必须放弃。
                        const readCurrentLine = () => {
                            try {
                                if (this.plugin.isTaskActionInProgress) return null;
                                const current = parseTaskLine(this.editor?.getLine(this.cursor?.line || 0) || "");
                                if (!current || current.didaId !== didaId) return null;
                                const currentDateMatch = current.dueDate ? current.dueDate.match(/(\d{4}-\d{2}-\d{2})/) : null;
                                return {
                                    title: current.title,
                                    date: currentDateMatch ? currentDateMatch[1] : null,
                                    status: current.checkbox === "x" ? 2 : 0
                                };
                            } catch (t) {
                                return null;
                            }
                        };
                        if (titleChanged && title) {
                            setTimeout(() => {
                                try {
                                    const current = readCurrentLine();
                                    if (!current || current.title !== title) return;
                                    this.plugin.handleTitleChange(didaId, title);
                                } catch (t) { }
                            }, 100);
                        }
                        if (dateChanged && newDate) {
                            setTimeout(() => {
                                try {
                                    const current = readCurrentLine();
                                    if (!current || current.date !== newDate) return;
                                    this.plugin.handleDateChange(didaId, newDate, newTitle);
                                } catch (t) { }
                            }, 150);
                        }
                        if (statusChanged) {
                            setTimeout(async () => {
                                try {
                                    const current = readCurrentLine();
                                    if (!current || current.status !== status) return;
                                    const task = this.plugin.settings.tasks.find(t => t.didaId === didaId);
                                    if (task) {
                                        if (status === 2 && RRuleParser.hasRepeatRule(task)) {
                                            const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === didaId);
                                            if (idx !== -1) await this.plugin.toggleTask(idx);
                                        } else {
                                            this.plugin.updateTaskStatusDirectly(task, status);
                                            this.plugin.refreshTaskView();
                                            await this.plugin.saveSettings();
                                            if (this.plugin.settings.accessToken) {
                                                setTimeout(async () => {
                                                    try { await this.plugin.toggleTaskInDidaList(task); } catch (t) { }
                                                }, 0);
                                            }
                                        }
                                    }
                                } catch (t) { }
                            }, 200);
                        }
                    }
                }
            }
        } catch (t) { }
    }

    async checkAndSyncTitleChange() {
        try {
            if (this.initialTaskInfo && this.plugin.settings.enableNativeTaskSync) {
                const info = this.extractTaskInfoFromLine(this.initialTaskInfo.line);
                if (info && info.didaId === this.initialTaskInfo.didaId && info.title !== this.initialTaskInfo.title) {
                    if (this.plugin.isTaskActionInProgress) {
                        setTimeout(() => { this.plugin.handleTitleChange(info.didaId, info.title); }, 1000);
                    } else {
                        setTimeout(() => { this.plugin.handleTitleChange(info.didaId, info.title); }, 100);
                    }
                }
            }
        } catch (t) { }
    }

    extractTaskInfoFromLine(lineNumber: number) {
        try {
            if (this.editor) {
                const line = this.editor.getLine(lineNumber);
                if (line) {
                    const parsed = parseTaskLine(line);
                    if (parsed && parsed.didaId) {
                        return { didaId: parsed.didaId, title: parsed.title, line: lineNumber };
                    }
                }
            }
            return null;
        } catch (t) {
            return null;
        }
    }

    private getParsedCurrentLine() {
        const line = this.editor?.getLine(this.cursor?.line || 0) || "";
        return parseTaskLine(line);
    }

    private getDatePickerAnchor(): HTMLElement | null {
        const editorEl = this.getEditorElement();
        if (!editorEl) return null;
        const lines = Array.from(editorEl.querySelectorAll<HTMLElement>(".cm-line"));
        if (lines.length === 0) return editorEl;
        const index = Math.max(0, Math.min(this.cursor?.line ?? 0, lines.length - 1));
        return lines[index] || editorEl;
    }

    /** 行内菜单：与右键菜单一致的快捷日期 / 优先级旗标行 + 菜单项布局。 */
    renderMainMenu() {
        if (!this.menuElement) return;
        this.menuElement.empty();
        this.closeSubmenu();
        this.renderDateSection(this.menuElement);
        this.renderPrioritySection(this.menuElement);
        this.addSeparator(this.menuElement);
        this.addMenuItem(this.menuElement, {
            icon: "search",
            label: this.plugin.t("actionMenu.linkSearch"),
            onClick: () => {
                this.closeForAction();
                this.onAction("search");
            }
        });
        this.addMenuItem(this.menuElement, {
            icon: "repeat",
            label: this.plugin.t("actionMenu.repeat"),
            submenu: "repeat"
        });
        if (this.getParsedCurrentLine()?.didaId) {
            this.addSeparator(this.menuElement);
            this.addMenuItem(this.menuElement, {
                icon: "unlink",
                label: this.plugin.t("actionMenu.unlink"),
                onClick: () => {
                    this.closeForAction();
                    this.onAction("unlink");
                }
            });
            this.addMenuItem(this.menuElement, {
                icon: "trash-2",
                label: this.plugin.t("actionMenu.unlinkAndDelete"),
                danger: true,
                onClick: () => {
                    this.closeForAction();
                    this.onAction("unlinkDelete");
                }
            });
        }
        this.positionMenu();
    }

    private renderDateSection(root: HTMLElement): void {
        const parsed = this.getParsedCurrentLine();
        const hasScheduled = !!(parsed?.startDate || parsed?.dueDate);
        this.addLabel(root, this.plugin.t("taskContextMenu.date"));
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());
        this.addIconButton(row, "sun", this.plugin.t("taskContextMenu.today"), false, () => this.applyQuickDate("today"));
        this.addIconButton(row, "sunrise", this.plugin.t("taskContextMenu.tomorrow"), false, () => this.applyQuickDate("tomorrow"));
        this.addIconButton(row, "fast-forward", this.plugin.t("taskContextMenu.dayAfterTomorrow"), false, () => this.applyQuickDate("dayAfterTomorrow"));
        this.addIconButton(row, "calendar-plus", this.plugin.t("taskContextMenu.nextWeek"), false, () => this.applyQuickDate("nextWeek"));
        this.addIconButton(row, "calendar-days", this.plugin.t("taskContextMenu.customDate"), false, () => this.openCustomDate());
        if (hasScheduled) {
            const actionRow = root.createDiv("dida-task-context-quick-row dida-task-context-schedule-actions");
            actionRow.addEventListener("pointerenter", () => this.closeSubmenu());
            const clearBtn = this.addIconButton(actionRow, "calendar-x", this.plugin.t("taskContextMenu.clearDate"), false, () => this.applyQuickDate("clear"));
            clearBtn.addClass("is-clear-schedule");
            const postponeBtn = this.addIconButton(actionRow, "square-arrow-right", this.plugin.t("taskContextMenu.postponeOneDay"), false, () => this.postponeOneDay());
            postponeBtn.addClass("is-postpone-one-day");
        }
    }

    private renderPrioritySection(root: HTMLElement): void {
        const parsed = this.getParsedCurrentLine();
        const current = parsed?.priority ?? 0;
        this.addLabel(root, this.plugin.t("taskContextMenu.priority"));
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());
        const options = [
            { value: 5, labelKey: "actionMenu.priorityHigh", color: "is-priority-high" },
            { value: 3, labelKey: "actionMenu.priorityMedium", color: "is-priority-medium" },
            { value: 1, labelKey: "actionMenu.priorityLow", color: "is-priority-low" },
            { value: 0, labelKey: "actionMenu.priorityNone", color: "is-priority-none" }
        ] as const;
        options.forEach((option) => {
            const btn = this.addIconButton(row, "flag", this.plugin.t(option.labelKey), current === option.value, () => {
                this.closeForAction();
                this.onAction("priority", { priority: option.value });
            });
            btn.addClass(option.color);
        });
    }

    private resolveQuickDate(kind: Exclude<QuickDateKind, "clear">): Date {
        const date = startOfDay(new Date());
        if (kind === "tomorrow") date.setDate(date.getDate() + 1);
        if (kind === "dayAfterTomorrow") date.setDate(date.getDate() + 2);
        if (kind === "nextWeek") date.setTime(nextMonday(date).getTime());
        return date;
    }

    private applyQuickDate(kind: QuickDateKind): void {
        const parsed = this.getParsedCurrentLine();
        const repeatFlag = parsed?.repeatFlag ?? null;
        this.closeForAction();
        if (kind === "clear") {
            this.onAction("date", { startDate: null, dueDate: null, isAllDay: false, repeatFlag: null });
            return;
        }
        this.onAction("date", {
            startDate: null,
            dueDate: this.resolveQuickDate(kind),
            isAllDay: true,
            repeatFlag
        });
    }

    private postponeOneDay(): void {
        const parsed = this.getParsedCurrentLine();
        if (!parsed) return;
        const value = shiftTaskScheduleDates({
            startDate: parsed.startDate,
            dueDate: parsed.dueDate,
            isAllDay: parsed.isAllDay,
            repeatFlag: parsed.repeatFlag
        }, 1);
        if (!value) return;
        this.closeForAction();
        this.onAction("date", value);
    }

    private openCustomDate(): void {
        const parsed = this.getParsedCurrentLine();
        const anchor = this.getDatePickerAnchor();
        const initialSchedule = parsed ? {
            startDate: parsed.startDate,
            dueDate: parsed.dueDate,
            isAllDay: parsed.isAllDay,
            repeatFlag: parsed.repeatFlag
        } : null;
        const currentDate = parsed?.dueDate || parsed?.startDate || null;
        this.closeForAction();
        new DatePickerModal(
            this.app,
            currentDate,
            async (value) => {
                this.onAction("date", {
                    startDate: value.startDate || null,
                    dueDate: value.dueDate || value.startDate || null,
                    isAllDay: value.isAllDay,
                    repeatFlag: value.repeatFlag ?? null
                });
            },
            anchor,
            this.plugin,
            null,
            { initialSchedule, popupClass: "dida-sidebar-date-popup" }
        ).open();
    }

    protected buildSubmenu(kind: string, submenu: HTMLElement): void {
        if (kind === "repeat") this.buildRepeatSubmenu(submenu);
    }

    private buildRepeatSubmenu(submenu: HTMLElement): void {
        const options = [
            { labelKey: "repeat.daily", text: "every day" },
            { labelKey: "repeat.weekly", text: "every week" },
            { labelKey: "repeat.monthly", text: "every month" },
            { labelKey: "repeat.yearly", text: "every year" }
        ] as const;
        options.forEach((item) => {
            this.addMenuItem(submenu, {
                icon: "repeat",
                label: this.plugin.t(item.labelKey),
                onClick: () => {
                    this.closeForAction();
                    this.onAction("repeat", { repeatFlag: item.text ? tasksRepeatToRRule(item.text) : null });
                }
            });
        });
    }
}
