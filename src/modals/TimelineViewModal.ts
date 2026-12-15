import { App, Notice } from 'obsidian';
import DidaSyncPlugin from '../main';
import { formatYearMonth, resolveUiLocale } from '../i18n';
import { resolveTaskIndex } from '../taskIndex';
import { getDidaTaskTreeKey } from '../taskTree';
import { isTaskAbandoned } from '../taskStatus';
import { DidaTask, INBOX_PROJECT_NAME } from '../types';
import { debounce, setIconElement, setTextWithIcon, translateRepeatFlag } from '../utils';
import { AddTaskModal } from './AddTaskModal';
import { DatePickerModal } from './DatePickerModal';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { TaskScheduleValue } from '../taskSchedule';
import { getTimeGridTaskSegment, isPointTimeGridTask } from '../timeGrid';
import { TaskDetailsPanel, TaskDetailsPopup } from '../views/TaskDetailsPanel';
import { TaskStore, TaskStoreDelta, buildTaskSignature } from '../taskStore';
import { applyTaskPriorityClass, renderTaskTitleContent } from '../taskCardRenderer';
import { KeyedNodeEntry, reconcileKeyedChildren } from '../domReconciler';
import { formatTaskCalendarDateLabel, getTaskCheckItemsProgress, getTaskParentLabel, getTaskPathLabel, getTaskRowDateState, isTaskAllDay } from '../taskViewModel';

export class TimelineViewModal {
    app: App;
    plugin: DidaSyncPlugin;
    currentDate: Date;
    selectedDate: Date;
    isCalendarExpanded: boolean;
    displayYear: number;
    displayMonth: number;
    windowElement: HTMLElement | null;
    overlayElement: HTMLElement | null;
    contentEl: HTMLElement | null;
    eventCleanupHandlers: (() => void)[];
    private taskDetailsPopup: TaskDetailsPopup | null = null;
    private taskDetailsTask: DidaTask | null = null;
    private taskDetailsTab = "task-tab";
    private timelineShellKey = "";
    private storeUnsubscribe: (() => void) | null = null;
    private applyingStoreDelta = false;

    constructor(app: App, plugin: DidaSyncPlugin) {
        this.app = app;
        this.plugin = plugin;
        this.currentDate = new Date();
        this.selectedDate = new Date();
        this.isCalendarExpanded = false;
        this.displayYear = new Date().getFullYear();
        this.displayMonth = new Date().getMonth();
        this.windowElement = null;
        this.overlayElement = null;
        this.contentEl = null;
        this.eventCleanupHandlers = [];
        this.handleKeydown = this.handleKeydown.bind(this);
    }

    open() {
        this.createCustomWindow();
        this.subscribeTaskStore();
        this.renderTimelineView();
        document.addEventListener("keydown", this.handleKeydown);
    }

    async close() {
        this.unsubscribeTaskStore();
        if (this.taskDetailsPopup) {
            this.taskDetailsPopup.close();
            this.taskDetailsPopup = null;
        }
        this.taskDetailsTask = null;
        if (this.windowElement) {
            this.windowElement.remove();
            this.windowElement = null;
        }
        if (this.overlayElement) {
            this.overlayElement.remove();
            this.overlayElement = null;
        }
        this.contentEl = null;
        document.removeEventListener("keydown", this.handleKeydown);

        if (this.eventCleanupHandlers) {
            this.eventCleanupHandlers.forEach(h => h());
            this.eventCleanupHandlers = [];
        }
    }

    handleKeydown(e: KeyboardEvent) {
        if (e.key === "Escape" || e.key === "Esc") {
            this.close();
        }
    }

    createCustomWindow() {
        this.overlayElement = document.body.createDiv("dida-timeline-custom-window-overlay");
        this.overlayElement.onclick = () => this.close();

        this.windowElement = document.body.createDiv("dida-timeline-custom-window");
        const header = this.windowElement.createDiv("dida-timeline-custom-window-header");

        const title = header.createEl("h2", {
            cls: "dida-timeline-custom-window-title"
        });
        setTextWithIcon(title, this.plugin.t("timeline.title"), "calendar-check");

        const closeBtn = header.createEl("button", {
            cls: "dida-timeline-custom-window-close"
        });
        setIconElement(closeBtn, "x");
        closeBtn.onclick = () => this.close();

        this.contentEl = this.windowElement.createDiv("dida-timeline-custom-window-content");
        this.windowElement.onclick = (e) => e.stopPropagation();
    }

    private getTimelineShellKey(): string {
        return JSON.stringify([
            this.selectedDate ? this.selectedDate.toDateString() : "",
            this.displayYear,
            this.displayMonth,
            this.isCalendarExpanded,
            this.plugin.getUiLanguage(),
            !!this.windowElement
        ]);
    }

    /** 时间线外壳（日期条 + 任务列表容器 + 悬浮按钮）只建一次，任务行按 key 增量协调。 */
    renderTimelineView(_options: { preserveScroll?: boolean } = {}) {
        if (!this.contentEl) return;
        const container = this.contentEl;
        const shellKey = this.getTimelineShellKey();
        let taskList = container.querySelector<HTMLElement>(".dida-timeline-task-list");
        let selector = container.querySelector<HTMLElement>(".dida-timeline-date-selector");
        if (this.timelineShellKey !== shellKey || !taskList || !selector) {
            if (selector) {
                const temp = document.createElement("div");
                this.renderDateSelector(temp);
                const fresh = temp.firstElementChild;
                if (fresh) selector.replaceWith(fresh);
            } else {
                this.renderDateSelector(container);
            }
            if (!container.querySelector(".dida-timeline-container")) {
                const timelineContainer = container.createDiv("dida-timeline-container");
                taskList = timelineContainer.createDiv("dida-timeline-task-list");
                this.renderFloatingActionButton(container);
            } else {
                taskList = container.querySelector<HTMLElement>(".dida-timeline-task-list")
                    || container.createDiv("dida-timeline-container").createDiv("dida-timeline-task-list");
            }
            this.timelineShellKey = shellKey;
        }
        this.renderTimelineTaskList(taskList!);
        this.syncTimelineDetailsAfterRender();
    }

    private syncTimelineDetailsAfterRender(): void {
        const popup = this.taskDetailsPopup;
        if (!popup) return;
        const anchor = popup.getAnchorElement();
        if (!anchor.isConnected) {
            popup.close();
            return;
        }
        popup.reposition();
    }

    private shiftSelectedDay(delta: number): void {
        const next = new Date(this.selectedDate);
        next.setDate(next.getDate() + delta);
        this.selectedDate = next;
        this.displayYear = next.getFullYear();
        this.displayMonth = next.getMonth();
        this.renderTimelineView();
    }

    renderDateSelector(container: HTMLElement) {
        const selector = container.createDiv("dida-timeline-date-selector");
        const nav = selector.createDiv("dida-timeline-month-nav");
        nav.createEl("button", {
            text: "<",
            cls: "dida-timeline-nav-btn"
        }).onclick = () => {
            if (!this.isCalendarExpanded) {
                this.shiftSelectedDay(-1);
                return;
            }
            this.displayMonth--;
            if (this.displayMonth < 0) {
                this.displayMonth = 11;
                this.displayYear--;
            }
            const currentDay = this.selectedDate ? this.selectedDate.getDate() : 1;
            let newDate = new Date(this.displayYear, this.displayMonth, currentDay);
            if (isNaN(newDate.getTime()) || newDate.getMonth() !== this.displayMonth) {
                newDate = new Date(this.displayYear, this.displayMonth, 1);
            }
            this.selectedDate = newDate;
            this.renderTimelineView();
        };

        nav.createDiv("dida-timeline-month-display").setText(
            formatYearMonth(this.displayYear, this.displayMonth, this.plugin.getUiLanguage())
        );

        nav.createEl("button", {
            text: ">",
            cls: "dida-timeline-nav-btn"
        }).onclick = () => {
            if (!this.isCalendarExpanded) {
                this.shiftSelectedDay(1);
                return;
            }
            this.displayMonth++;
            if (this.displayMonth > 11) {
                this.displayMonth = 0;
                this.displayYear++;
            }
            const currentDay = this.selectedDate ? this.selectedDate.getDate() : 1;
            let newDate = new Date(this.displayYear, this.displayMonth, currentDay);
            if (isNaN(newDate.getTime()) || newDate.getMonth() !== this.displayMonth) {
                newDate = new Date(this.displayYear, this.displayMonth, 1);
            }
            this.selectedDate = newDate;
            this.renderTimelineView();
        };

        nav.createEl("button", {
            text: this.isCalendarExpanded ? "\u6536\u8d77" : "\u5c55\u5f00",
            cls: "dida-timeline-expand-btn"
        }).onclick = () => {
            this.isCalendarExpanded = !this.isCalendarExpanded;
            this.renderTimelineView();
        };

        const weekHeader = selector.createDiv("dida-timeline-week-header");
        ["\u65e5", "\u4e00", "\u4e8c", "\u4e09", "\u56db", "\u4e94", "\u516d"].forEach(d => {
            weekHeader.createEl("span", {
                text: d,
                cls: "dida-timeline-week-day"
            });
        });

        const datePicker = selector.createDiv("dida-timeline-date-picker");
        this.renderDatePicker(datePicker);
    }

    renderDatePicker(container: HTMLElement) {
        const today = new Date();
        const selected = this.selectedDate;

        if (this.isCalendarExpanded) {
            this.renderFullMonth(container, today, selected);
        } else {
            this.renderCurrentWeek(container, today, selected);
        }
    }

    renderFullMonth(container: HTMLElement, today: Date, selected: Date) {
        const firstDay = new Date(this.displayYear, this.displayMonth, 1);
        const lastDay = new Date(this.displayYear, this.displayMonth + 1, 0);

        const start = new Date(firstDay);
        start.setDate(start.getDate() - firstDay.getDay()); // Start from Sunday

        const end = new Date(lastDay);
        end.setDate(end.getDate() + (6 - lastDay.getDay())); // End on Saturday

        // Calculate weeks needed
        const diffDays = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
        const weeks = Math.ceil(diffDays / 7);

        for (let w = 0; w < weeks; w++) {
            for (let d = 0; d < 7; d++) {
                const date = new Date(start);
                date.setDate(start.getDate() + (w * 7) + d);
                this.createDateItem(container, date, today, selected);
            }
        }
    }

    renderCurrentWeek(container: HTMLElement, today: Date, selected: Date) {
        const start = new Date(selected);
        start.setDate(selected.getDate() - selected.getDay());

        for (let i = 0; i < 7; i++) {
            const date = new Date(start);
            date.setDate(start.getDate() + i);
            this.createDateItem(container, date, today, selected);
        }
    }

    createDateItem(container: HTMLElement, date: Date, today: Date, selected: Date) {
        const item = container.createDiv("dida-timeline-date-item");
        item.createEl("span", {
            text: date.getDate().toString(),
            cls: "dida-timeline-date-number"
        });

        const tasks = this.getTasksForDate(date);
        const totalCount = tasks.length;

        const completed = tasks.filter(t => t.status === 2 || (t.completedTime && String(t.completedTime).trim() !== ""));
        const incomplete = tasks.filter(t => !completed.includes(t));

        const pendingCount = incomplete.length;
        const doneCount = completed.length;

        if (totalCount > 0) {
            const countDiv = item.createDiv("dida-timeline-task-count");

            const maxDots = 10;
            if (totalCount > maxDots) {
                countDiv.createEl("span", {
                    text: "+" + totalCount,
                    cls: "dida-timeline-task-more"
                });
            } else {
                const rows = Math.ceil(Math.min(totalCount, maxDots) / 5);
                let p = Math.min(pendingCount, maxDots);
                let d = Math.min(doneCount, Math.max(0, maxDots - p));

                for (let r = 0; r < rows; r++) {
                    const rowDiv = countDiv.createDiv("dida-timeline-task-dots-row");

                    const start = r * 5;
                    const end = Math.min(start + 5, Math.min(totalCount, maxDots));

                    for (let k = start; k < end; k++) {
                        let cls = "dida-timeline-task-dot";
                        let isDone = false;

                        if (p > 0) {
                            p--;
                        } else if (d > 0) {
                            d--;
                            cls += " dida-timeline-task-dot-completed";
                            isDone = true;
                        }

                        const dot = rowDiv.createEl("span", { text: "•", cls: cls });
                        if (isDone) dot.setAttribute("aria-label", this.plugin.t("timeline.completedDot"));
                    }
                }
            }
            countDiv.setAttribute("aria-label", this.plugin.t("timeline.taskCount", { count: totalCount }));
        }

        if (this.isCalendarExpanded && date.getMonth() !== this.displayMonth) {
            item.addClass("dida-timeline-other-month");
        }

        if (date.toDateString() === today.toDateString()) {
            item.addClass("dida-timeline-today");
        }

        if (date.toDateString() === selected.toDateString()) {
            item.addClass("dida-timeline-selected");
        }

        item.onclick = () => {
            this.selectedDate = date;
            this.renderTimelineView();
        };
    }

    getTasksForDate(date: Date): DidaTask[] {
        const tasks = this.plugin.settings.tasks || [];
        const target = new Date(date);
        target.setHours(0, 0, 0, 0);

        // 时间线视图按设计始终显示已完成任务，不受“在日历中显示已完成任务”开关影响；
        // 该开关只作用于日历（日/周/月/年）和时间段视图。
        return tasks.filter(t => {
            if (isTaskAbandoned(t)) return false;
            const startValue = t.startDate || t.dueDate;
            const dueValue = t.dueDate || t.startDate;
            if (!startValue || !dueValue) return false;
            const start = new Date(startValue);
            const due = new Date(dueValue);
            if (Number.isNaN(start.getTime()) || Number.isNaN(due.getTime())) return false;
            start.setHours(0, 0, 0, 0);
            due.setHours(0, 0, 0, 0);
            const from = Math.min(start.getTime(), due.getTime());
            const to = Math.max(start.getTime(), due.getTime());
            // 跨天时间段在区间内的每一天都出现。
            return target.getTime() >= from && target.getTime() <= to;
        });
    }

    /** 列表行日期：跨天显示「M/D–M/D」，否则显示截止日。 */
    private formatScheduleDateLabel(task: DidaTask): string {
        const dueValue = task.dueDate || task.startDate;
        if (!dueValue) return "";
        const due = new Date(dueValue);
        if (Number.isNaN(due.getTime())) return "";
        const startValue = task.startDate;
        if (startValue) {
            const start = new Date(startValue);
            if (!Number.isNaN(start.getTime()) && start.toDateString() !== due.toDateString()) {
                return `${start.getMonth() + 1}/${start.getDate()}–${due.getMonth() + 1}/${due.getDate()}`;
            }
        }
        return `${due.getMonth() + 1}/${due.getDate()}`;
    }

    renderTimelineTasks(container: HTMLElement) {
        const timelineContainer = container.querySelector<HTMLElement>(".dida-timeline-container")
            || container.createDiv("dida-timeline-container");
        const list = timelineContainer.querySelector<HTMLElement>(".dida-timeline-task-list")
            || timelineContainer.createDiv("dida-timeline-task-list");
        this.renderTimelineTaskList(list);
    }

    isAllDayTask(task: DidaTask): boolean {
        return isTaskAllDay(task);
    }

    private collectKeyedChildren(container: HTMLElement): Map<string, HTMLElement> {
        const map = new Map<string, HTMLElement>();
        for (const child of Array.from(container.children || []) as HTMLElement[]) {
            if (!child.hasAttribute("data-keyed-managed")) continue;
            const key = child.getAttribute("data-keyed-key");
            if (key) map.set(key, child);
        }
        return map;
    }

    private buildKeyedSection(
        existing: Map<string, HTMLElement>,
        kind: string,
        key: string,
        sectionClass: string,
        listClass: string
    ): { section: HTMLElement; list: HTMLElement } {
        const composite = `${kind}::${key}`;
        let section = existing.get(composite);
        const isNew = !section;
        if (!section) {
            section = document.createElement("div");
            existing.set(composite, section);
        }
        section.className = sectionClass;
        let list = isNew ? null : section.querySelector<HTMLElement>(`.${listClass}`);
        if (!list) list = section.createDiv(listClass);
        return { section, list };
    }

    private renderTimelineTaskList(list: HTMLElement): void {
        const existing = this.collectKeyedChildren(list);
        const entries: KeyedNodeEntry[] = [];
        const tasks = this.getTasksForDate(this.selectedDate);
        const allDayTasks = tasks.filter(t => this.isAllDayTask(t));
        const timeTasks = tasks.filter(t => !this.isAllDayTask(t))
            .sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());

        if (allDayTasks.length > 0) {
            const { section, list: inner } = this.buildKeyedSection(
                existing, "timeline-section", "all-day",
                "dida-timeline-all-day-section", "dida-timeline-all-day-tasks"
            );
            this.renderTimelineRows(inner, allDayTasks, "all-day");
            entries.push({ key: "all-day", kind: "timeline-section", element: section });
        }
        if (timeTasks.length > 0) {
            const { section, list: inner } = this.buildKeyedSection(
                existing, "timeline-section", "time",
                "dida-timeline-time-section", "dida-timeline-time-tasks"
            );
            this.renderTimelineRows(inner, timeTasks, "time");
            entries.push({ key: "time", kind: "timeline-section", element: section });
        }
        if (tasks.length === 0) {
            let emptyEl = existing.get("timeline-empty::state");
            if (!emptyEl) {
                emptyEl = document.createElement("div");
                existing.set("timeline-empty::state", emptyEl);
            }
            emptyEl.className = "dida-timeline-empty-state";
            emptyEl.empty();
            emptyEl.createEl("p", { text: this.plugin.t("timeline.noTasksToday") });
            entries.push({ key: "state", kind: "timeline-empty", element: emptyEl });
        }
        reconcileKeyedChildren(list, entries);
    }

    private buildTimelineRowSignature(task: DidaTask, kind: "all-day" | "time"): string {
        const dateKey = this.selectedDate ? this.selectedDate.toDateString() : "";
        const selectedMs = this.selectedDate ? new Date(this.selectedDate).setHours(0, 0, 0, 0) : 0;
        const pathLabel = getTaskPathLabel(task, this.plugin.settings.tasks || [], this.plugin.t("common.untitledTask"));
        const parentLabel = getTaskParentLabel(task, this.plugin.settings.tasks || [], this.plugin.t("common.untitledTask"));
        return JSON.stringify([
            buildTaskSignature(task),
            kind,
            dateKey,
            selectedMs,
            pathLabel,
            parentLabel,
            this.plugin.getUiLanguage()
        ]);
    }

    private renderTimelineRows(container: HTMLElement, tasks: DidaTask[], kind: "all-day" | "time"): void {
        const existing = this.collectKeyedChildren(container);
        const entries: KeyedNodeEntry[] = [];
        tasks.forEach((task) => {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            const composite = `row::${taskKey}`;
            let item = existing.get(composite);
            if (!item) {
                item = document.createElement("div");
                existing.set(composite, item);
            }
            const signature = this.buildTimelineRowSignature(task, kind);
            if (item.getAttribute("data-render-signature") !== signature) {
                this.renderTimelineTaskRow(item, task, kind);
                item.setAttribute("data-render-signature", signature);
            }
            entries.push({ key: taskKey, kind: "row", element: item });
        });
        reconcileKeyedChildren(container, entries);
    }

    private renderTimelineTaskRow(item: HTMLElement, task: DidaTask, kind: "all-day" | "time"): void {
        item.className = kind === "all-day"
            ? "dida-timeline-task-item dida-timeline-all-day-task"
            : "dida-timeline-task-item dida-timeline-time-task";
        item.empty();
        item.setAttribute("data-task-id", task.id);
        item.setAttribute("data-task-key", getDidaTaskTreeKey(task) || task.id);
        if (task.status === 2) item.addClass("is-completed");

        const elementContainer = item.createDiv("dida-timeline-element-container");
        const timeLabel = elementContainer.createDiv("dida-timeline-time-label");
        if (kind === "all-day") {
            timeLabel.textContent = this.plugin.t("schedule.allDay");
        } else {
            const segment = getTimeGridTaskSegment(task, this.selectedDate, 0);
            const dayStart = new Date(this.selectedDate);
            dayStart.setHours(0, 0, 0, 0);
            const labelMinutes = segment ? (isPointTimeGridTask(task) ? segment.end : segment.start) : 0;
            const labelTime = new Date(dayStart.getTime() + labelMinutes * 60000);
            timeLabel.textContent = labelTime.toLocaleTimeString(resolveUiLocale(this.plugin.getUiLanguage()), {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false
            });
        }

        const cb = elementContainer.createEl("input", { type: "checkbox" });
        applyTaskPriorityClass(cb, task.priority || 0);
        cb.checked = task.status === 2;

        const titleStack = item.createDiv("dida-timeline-task-main");
        const titleSpan = titleStack.createEl("span", {
            cls: task.status === 2 ? "dida-timeline-task-completed dida-task-title-clickable" : "dida-timeline-task-title dida-task-title-clickable"
        });
        renderTaskTitleContent(titleSpan, task.title || this.plugin.t("common.untitledTask"));
        titleSpan.setAttribute("aria-label", getTaskPathLabel(task, this.plugin.settings.tasks || [], this.plugin.t("common.untitledTask")));
        titleSpan.onclick = () => this.toggleTimelineTaskDetails(item, task);

        const parentLabel = getTaskParentLabel(task, this.plugin.settings.tasks || [], this.plugin.t("common.untitledTask"));
        if (parentLabel) {
            titleStack.createEl("span", {
                cls: "dida-timeline-parent-label",
                text: `↳ ${parentLabel}`
            });
        }

        if (task.repeatFlag && task.repeatFlag.trim() !== "") {
            const repeatText = translateRepeatFlag(task.repeatFlag, this.plugin.getUiLanguage());
            if (repeatText) {
                const rDiv = document.createElement("div");
                rDiv.className = "dida-task-repeat-rule";
                setTextWithIcon(rDiv, repeatText.label, repeatText.icon, { textFirst: true });
                rDiv.addClass("dida-repeat-inline-meta");
                item.appendChild(rDiv);
            }
        }

        cb.onchange = debounce(async () => {
            const idx = this.findTimelineTaskIndex(task);
            if (idx !== -1) {
                const pending = this.plugin.toggleTask(idx);
                item.classList.toggle("is-completed", cb.checked);
                if (cb.checked) {
                    titleSpan.classList.remove("dida-timeline-task-title");
                    titleSpan.classList.add("dida-timeline-task-completed");
                } else {
                    titleSpan.classList.remove("dida-timeline-task-completed");
                    titleSpan.classList.add("dida-timeline-task-title");
                }
                await pending;
            }
        }, 200);

        const progress = getTaskCheckItemsProgress(task);
        if (progress.total > 0) {
            const subSpan = item.createEl("span", { cls: "dida-subtask-count" });
            setTextWithIcon(subSpan, `${progress.done}/${progress.total}`, "list-todo");
            subSpan.addClass("dida-task-count-base", "dida-task-count-sub");
            subSpan.setAttribute("aria-label", this.plugin.t("timeline.checkItemsHint"));
            subSpan.onclick = () => this.toggleTimelineTaskDetails(item, task, "check-items-tab");
        }

        if (task.didaId) {
            const allTasks = this.plugin.settings.tasks || [];
            const childTasks = allTasks.filter(t => t.parentId === task.didaId && !isTaskAbandoned(t));
            if (childTasks.length > 0) {
                const completedChilds = childTasks.filter(t => t.status === 2).length;
                const childSpan = item.createEl("span", { cls: "dida-child-task-count" });
                childSpan.addClass("dida-task-count-base", "dida-task-count-child", "dida-child-task-count-static");
                childSpan.empty();
                childSpan.addClass("dida-child-task-count-static");
                const branchIcon = childSpan.createSpan({ cls: "dida-child-task-count-icon" });
                setIconElement(branchIcon, "git-branch");
                childSpan.createSpan({
                    cls: "dida-child-task-count-label",
                    text: `${completedChilds}/${childTasks.length}`
                });
                childSpan.setAttribute("aria-label", this.plugin.t("timeline.subtaskCount"));
            }
        }

        const dateSpan = item.createEl("span", { cls: "dida-task-due-date" });
        if (task.dueDate || task.startDate) {
            try {
                dateSpan.textContent = formatTaskCalendarDateLabel(task);
                const state = getTaskRowDateState(task);
                if (state === "overdue") dateSpan.classList.add("overdue");
                else if (state === "today") dateSpan.classList.add("today");
            } catch (e) {
                dateSpan.textContent = "";
            }
        } else {
            setIconElement(dateSpan, "calendar-x");
            dateSpan.classList.add("no-date");
        }
        dateSpan.addClass("dida-clickable-date");
        dateSpan.setAttribute("aria-label", this.plugin.t("timeline.setDueDate"));
        dateSpan.onclick = (e) => {
            e.stopPropagation();
            const idx = this.findTimelineTaskIndex(task);
            if (idx !== -1) {
                const date = task.startDate || task.dueDate || this.selectedDate;
                new DatePickerModal(this.app, date as any, async (value) => {
                    await this.updateTimelineTaskSchedule(idx, value);
                }, e.currentTarget as HTMLElement, this.plugin, idx).open();
            }
        };

        const delBtn = item.createEl("button", { cls: "dida-task-delete" });
        setIconElement(delBtn, "x");
        delBtn.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            new DeleteConfirmModal(this.windowElement, {
                message: this.plugin.t("timeline.deleteConfirm", { title: task.title }),
                cancelLabel: this.plugin.t("common.cancel"),
                confirmLabel: this.plugin.t("common.delete"),
                anchorRect: delBtn.getBoundingClientRect(),
                onConfirm: async () => {
                    const idx = this.findTimelineTaskIndex(task);
                    if (idx === -1) return;
                    await this.plugin.deleteTask(idx);
                    this.renderTimelineView();
                }
            }).open();
        };
    }

    private findTimelineTaskIndex(task: DidaTask): number {
        return resolveTaskIndex(this.plugin.settings.tasks, task, (task as any).originalIndex);
    }

    renderFloatingActionButton(container: HTMLElement) {
        const fab = container.createDiv("dida-timeline-fab");
        setIconElement(fab, "plus");
        fab.onclick = () => {
            this.showAddTaskModal(fab);
        };
    }

    showAddTaskModal(triggerElement: HTMLElement | null = null) {
        const projects = this.plugin.getAvailableProjectConfigs().map(project => ({ id: project.id, name: project.name }));
        new AddTaskModal(this.app, (title, project, schedule) => {
            const pending = this.plugin.addTask(title, project.name, project.id, true, null, schedule);
            // addTask 在首个 await 前同步加入任务；先绘制时间线并关窗，保存与远端创建继续后台执行
            this.renderTimelineView({ preserveScroll: true });
            void pending.catch((error: any) => {
                new Notice(error?.message || this.plugin.t("taskView.addTaskFailed"));
            });
        }, {
            plugin: this.plugin,
            projects: projects.length > 0 ? projects : [{ id: "inbox", name: INBOX_PROJECT_NAME }],
            defaultProjectId: "inbox",
            defaultDate: this.selectedDate,
            triggerElement,
            scopeElement: this.windowElement
        }).open();
    }

    private subscribeTaskStore(): void {
        this.unsubscribeTaskStore();
        const store = (this.plugin as any)?.taskStore as TaskStore | undefined;
        if (!store || typeof store.subscribe !== "function") return;
        this.storeUnsubscribe = store.subscribe((delta) => this.handleTaskStoreDelta(delta));
    }

    private unsubscribeTaskStore(): void {
        if (this.storeUnsubscribe) {
            this.storeUnsubscribe();
            this.storeUnsubscribe = null;
        }
    }

    private handleTaskStoreDelta(delta: TaskStoreDelta): void {
        if (this.applyingStoreDelta || !this.contentEl) return;
        this.applyingStoreDelta = true;
        try {
            this.renderTimelineView();
            this.refreshOpenDetailsFromStore(delta);
        } finally {
            this.applyingStoreDelta = false;
        }
    }

    private refreshOpenDetailsFromStore(delta: TaskStoreDelta): void {
        const popup = this.taskDetailsPopup;
        const current = this.taskDetailsTask;
        if (!popup || !current) return;
        const key = getDidaTaskTreeKey(current);
        if (!key || !delta.changedKeys.has(key)) return;
        const liveIndex = this.findTimelineTaskIndex(current);
        if (liveIndex === -1) return;
        const liveTask = this.plugin.settings.tasks[liveIndex];
        if (!liveTask) return;
        this.taskDetailsTask = liveTask;
        const row = this.findTimelineRowElement(liveTask);
        if (!row) {
            if (!popup.isEditing()) popup.close();
            return;
        }
        if (popup.isEditing()) {
            popup.retarget(row);
            return;
        }
        popup.retarget(row);
        const scrollTop = popup.el.scrollTop;
        popup.el.empty();
        this.mountTimelineTaskDetails(popup, row, liveTask, this.taskDetailsTab);
        popup.el.scrollTop = scrollTop;
        popup.reposition();
    }

    private findTimelineRowElement(task: DidaTask | null | undefined): HTMLElement | null {
        if (!task || !this.contentEl) return null;
        const key = getDidaTaskTreeKey(task);
        const rows = Array.from(this.contentEl.querySelectorAll<HTMLElement>(".dida-timeline-task-item"));
        if (key) {
            const match = rows.find(el => el.getAttribute("data-task-key") === key);
            if (match) return match;
        }
        if (task.id) {
            const match = rows.find(el => el.getAttribute("data-task-id") === task.id);
            if (match) return match;
        }
        return null;
    }

    private mountTimelineTaskDetails(popup: TaskDetailsPopup, item: HTMLElement, task: DidaTask, tab: string): void {
        const panel = new TaskDetailsPanel({
            app: this.app,
            plugin: this.plugin,
            task,
            container: popup.el,
            tab,
            onLayout: () => popup.reposition(),
            onPriorityChange: (target, priority) => this.setTimelineTaskPriority(target, priority),
            onScheduleChange: (index, value) => this.updateTimelineTaskSchedule(index, value),
            onRequestClose: () => popup.close()
        });
        popup.setFlushHandler(() => panel.flush());
        popup.reposition();
    }

    toggleTimelineTaskDetails(item: HTMLElement, task: DidaTask, tab: string = "task-tab") {
        if (this.taskDetailsPopup?.isAnchoredTo(item)) {
            this.taskDetailsPopup.close();
            return;
        }
        const taskIndex = this.findTimelineTaskIndex(task);
        const currentTask = taskIndex !== -1 ? this.plugin.settings.tasks[taskIndex] : null;
        if (!currentTask) return;

        this.taskDetailsPopup?.close();
        const popup = new TaskDetailsPopup(item, {
            onDismiss: () => {
                if (this.taskDetailsPopup === popup) {
                    this.taskDetailsPopup = null;
                    this.taskDetailsTask = null;
                    this.taskDetailsTab = "task-tab";
                }
            }
        });
        this.taskDetailsPopup = popup;
        this.taskDetailsTask = currentTask;
        this.taskDetailsTab = tab;
        this.mountTimelineTaskDetails(popup, item, currentTask, tab);
    }

    private async setTimelineTaskPriority(task: DidaTask, priority: number) {
        const index = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId || t.id === task.id);
        if (index === -1) return;
        const target = this.plugin.settings.tasks[index];
        target.priority = priority;
        target.updatedAt = new Date().toISOString();
        // saveSettings 同步 TaskStore 并通知各展示面按 key 增量刷新，保存/远端同步在后台继续
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && target.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(target); } catch (e) { }
            }, 0);
        }
    }

    async updateTimelineTaskSchedule(index: number, value: TaskScheduleValue | null) {
        const taskView = this.plugin.getTaskViewSafely();
        if (taskView) {
            await taskView.updateTaskSchedule(index, value);
            return;
        }
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        if (!value || (!value.startDate && !value.dueDate)) {
            task.startDate = null as any;
            task.dueDate = null as any;
            task.isAllDay = false;
            task.repeatFlag = undefined;
        } else {
            const start = value.startDate ? new Date(value.startDate) : null;
            const due = new Date(value.dueDate as Date);
            if (value.isAllDay) {
                if (start) start.setHours(0, 0, 0, 0);
                due.setHours(0, 0, 0, 0);
            } else if (start && due.getTime() <= start.getTime()) {
                due.setTime(start.getTime() + 15 * 60 * 1000);
            }
            task.startDate = start ? this.plugin.formatDidaDateTime(start) : null as any;
            task.dueDate = this.plugin.formatDidaDateTime(due);
            task.isAllDay = value.isAllDay;
            task.repeatFlag = value.repeatFlag || undefined;
        }
        task.updatedAt = new Date().toISOString();
        // saveSettings 同步 TaskStore 并通知各展示面按 key 增量刷新，保存/远端同步在后台继续
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (e) { }
            }, 0);
        }
    }
}
