import { App, Notice } from 'obsidian';
import DidaSyncPlugin from '../main';
import { formatYearMonth, resolveUiLocale } from '../i18n';
import { resolveTaskIndex } from '../taskIndex';
import { getDidaTaskPath, getDidaTaskTreeKeys } from '../taskTree';
import { isTaskAbandoned } from '../taskStatus';
import { DidaTask, INBOX_PROJECT_NAME } from '../types';
import { debounce, setIconElement, setTextWithIcon, translateRepeatFlag } from '../utils';
import { AddTaskModal } from './AddTaskModal';
import { DatePickerModal } from './DatePickerModal';
import { DeleteConfirmModal } from './DeleteConfirmModal';
import { TaskScheduleValue } from '../taskSchedule';
import { getTimeGridTaskSegment, isPointTimeGridTask } from '../timeGrid';
import { TaskDetailsPanel, TaskDetailsPopup } from '../views/TaskDetailsPanel';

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

    private renderChildCountBadge(element: HTMLElement, completedCount: number, totalCount: number) {
        element.empty();
        element.addClass("dida-child-task-count-static");

        const branchIcon = element.createSpan({ cls: "dida-child-task-count-icon" });
        setIconElement(branchIcon, "git-branch-plus");

        element.createSpan({
            cls: "dida-child-task-count-label",
            text: `${completedCount}/${totalCount}`
        });
    }

    private getTaskPathLabel(task: DidaTask): string {
        try {
            return getDidaTaskPath(task, this.plugin.settings.tasks || [], this.plugin.t("common.untitledTask"));
        } catch (error) {
            return task.title || this.plugin.t("common.untitledTask");
        }
    }

    private getParentTaskLabel(task: DidaTask): string | null {
        if (!task.parentId) return null;
        const parent = (this.plugin.settings.tasks || []).find((candidate) => {
            const keys = getDidaTaskTreeKeys(candidate);
            return keys.includes(task.parentId!);
        });
        return parent?.title || null;
    }

    renderTimelineTaskTitleContent(container: HTMLElement, content: string) {
        while (container.firstChild) container.removeChild(container.firstChild);

        const footnoteRegex = /\[\^([^\]]+)\]/g;
        let lastIndex = 0;
        let match;

        const processText = (parent: HTMLElement, text: string) => {
            if (text) {
                const tagRegex = /#[^\s#]+/g;
                let tagLastIndex = 0;
                let tagMatch;

                while ((tagMatch = tagRegex.exec(text)) !== null) {
                    if (tagMatch.index > tagLastIndex) {
                        parent.appendChild(document.createTextNode(text.slice(tagLastIndex, tagMatch.index)));
                    }
                    parent.createSpan({
                        cls: "dida-task-tag",
                        text: tagMatch[0]
                    });
                    tagLastIndex = tagMatch.index + tagMatch[0].length;
                }

                if (tagLastIndex < text.length) {
                    parent.appendChild(document.createTextNode(text.slice(tagLastIndex)));
                }
            }
        };

        while ((match = footnoteRegex.exec(content)) !== null) {
            if (match.index > lastIndex) {
                processText(container, content.slice(lastIndex, match.index));
            }
            container.createEl("sup", {
                cls: "dida-task-footnote"
            }).textContent = `[${match[1]}]`;
            lastIndex = match.index + match[0].length;
        }

        if (lastIndex < content.length) {
            processText(container, content.slice(lastIndex));
        }
    }

    open() {
        this.createCustomWindow();
        this.renderTimelineView();
        document.addEventListener("keydown", this.handleKeydown);
    }

    async close() {
        if (this.taskDetailsPopup) {
            this.taskDetailsPopup.close();
            this.taskDetailsPopup = null;
        }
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

    renderTimelineView(options: { preserveScroll?: boolean } = {}) {
        const preserveScroll = options.preserveScroll === true && !!this.contentEl;
        const previousScrollTop = preserveScroll ? this.contentEl!.scrollTop : 0;
        // 重绘会替换任务行，锚点失效；详情浮层挂在 body 上，必须在这里主动关掉。
        this.taskDetailsPopup?.close();
        if (!this.contentEl) return;
        this.contentEl.empty();
        this.renderDateSelector(this.contentEl);
        this.renderTimelineTasks(this.contentEl);
        if (preserveScroll) {
            this.contentEl.scrollTop = previousScrollTop;
            window.requestAnimationFrame(() => {
                if (!this.contentEl || !this.contentEl.isConnected) return;
                this.contentEl.scrollTop = previousScrollTop;
            });
        }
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
        const timelineContainer = container.createDiv("dida-timeline-container");
        const list = timelineContainer.createDiv("dida-timeline-task-list");

        const tasks = this.getTasksForDate(this.selectedDate);
        const allDayTasks = tasks.filter(t => this.isAllDayTask(t));
        const timeTasks = tasks.filter(t => !this.isAllDayTask(t));

        if (allDayTasks.length > 0) {
            this.renderAllDayTasks(list, allDayTasks);
        }

        if (timeTasks.length > 0) {
            this.renderTimeTasks(list, timeTasks);
        }

        if (tasks.length === 0) {
            list.createDiv("dida-timeline-empty-state").createEl("p", { text: this.plugin.t("timeline.noTasksToday") });
        }

        this.renderFloatingActionButton(container);
    }

    isAllDayTask(task: DidaTask): boolean {
        if (!task.dueDate) return false;
        if (task.isAllDay !== undefined) return task.isAllDay;
        const d = new Date(task.dueDate);
        return d.getHours() === 0 && d.getMinutes() === 0;
    }

    renderAllDayTasks(container: HTMLElement, tasks: DidaTask[]) {
        const section = container.createDiv("dida-timeline-all-day-section");
        const list = section.createDiv("dida-timeline-all-day-tasks");

        tasks.forEach(task => {
            const item = list.createDiv("dida-timeline-task-item dida-timeline-all-day-task");
            item.setAttribute("data-task-id", task.id);
            if (task.status === 2) item.addClass("is-completed");

            const elementContainer = item.createDiv("dida-timeline-element-container");
            elementContainer.createDiv("dida-timeline-time-label").textContent = this.plugin.t("schedule.allDay");

            const cb = elementContainer.createEl("input", { type: "checkbox" });
            this.applyPriorityClass(cb, task.priority || 0);
            cb.checked = task.status === 2;

            const titleStack = item.createDiv("dida-timeline-task-main");
            const titleSpan = titleStack.createEl("span", {
                cls: task.status === 2 ? "dida-timeline-task-completed dida-task-title-clickable" : "dida-timeline-task-title dida-task-title-clickable"
            });
            this.renderTimelineTaskTitleContent(titleSpan, task.title || this.plugin.t("common.untitledTask"));
            titleSpan.setAttribute("aria-label", this.getTaskPathLabel(task));

            titleSpan.onclick = () => this.toggleTimelineTaskDetails(item, task);

            const parentLabel = this.getParentTaskLabel(task);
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
                const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId || t.id === task.id);
                if (idx !== -1) {
                    // 先按本地状态切换样式，保存与远端同步在后台继续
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

            if (task.items && task.items.length > 0) {
                const activeCount = task.items.filter((i: any) => i.status === 1).length;
                const subSpan = item.createEl("span", { cls: "dida-subtask-count" });
                setTextWithIcon(subSpan, `${activeCount}/${task.items.length}`, "list-todo");
                subSpan.addClass("dida-task-count-base", "dida-task-count-sub");
                subSpan.setAttribute("aria-label", this.plugin.t("timeline.checkItemsHint"));
                subSpan.onclick = () => this.toggleTimelineTaskDetails(item, task, "check-items-tab");
            }

            const childTasks = this.plugin.settings.tasks.filter(t => t.parentId === task.didaId && !isTaskAbandoned(t));
            if (task.didaId && childTasks.length > 0) {
                const completedChilds = childTasks.filter(t => t.status === 2).length;
                const childSpan = item.createEl("span", { cls: "dida-child-task-count" });
                childSpan.addClass("dida-task-count-base", "dida-task-count-child", "dida-child-task-count-static");
                this.renderChildCountBadge(childSpan, completedChilds, childTasks.length);
                childSpan.setAttribute("aria-label", this.plugin.t("timeline.subtaskCount"));
            }

            const dateSpan = item.createEl("span", { cls: "dida-task-due-date" });
            if (task.dueDate || task.startDate) {
                try {
                    dateSpan.textContent = this.formatScheduleDateLabel(task);
                    const due = new Date(task.dueDate || task.startDate);
                    due.setHours(0, 0, 0, 0);
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    if (due < today) dateSpan.classList.add("overdue");
                    else if (due.getTime() === today.getTime()) dateSpan.classList.add("today");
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
                const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId || t.id === task.id);
                if (idx !== -1) {
                    const d = task.startDate || task.dueDate || this.selectedDate;
                    new DatePickerModal(this.app, new Date(d), async (value) => {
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
                    onConfirm: async () => {
                        const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId || t.id === task.id);
                        if (idx === -1) return;
                        await this.plugin.deleteTask(idx);
                        this.renderTimelineView({ preserveScroll: true });
                    }
                }).open();
            };
        });
    }

    renderTimeTasks(container: HTMLElement, tasks: DidaTask[]) {
        tasks.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());
        tasks.forEach(task => {
            const item = container.createDiv("dida-timeline-task-item dida-timeline-time-task");
            item.setAttribute("data-task-id", task.id);
            if (task.status === 2) item.addClass("is-completed");

            const elementContainer = item.createDiv("dida-timeline-element-container");
            const timeLabel = elementContainer.createDiv("dida-timeline-time-label");
            // 跨天任务取「当天那一段」的开始时间，中间日期从 00:00 开始；
            // 单点时间任务显示时间点本身（区间被补成最小块，起点不是真实时刻）。
            const segment = getTimeGridTaskSegment(task, this.selectedDate, 0);
            const dayStart = new Date(this.selectedDate);
            dayStart.setHours(0, 0, 0, 0);
            const labelMinutes = segment ? (isPointTimeGridTask(task) ? segment.end : segment.start) : 0;
            const labelTime = new Date(dayStart.getTime() + labelMinutes * 60000);
            const timeStr = labelTime.toLocaleTimeString(resolveUiLocale(this.plugin.getUiLanguage()), {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false
            });
            timeLabel.textContent = timeStr;

            const cb = elementContainer.createEl("input", { type: "checkbox" });
            this.applyPriorityClass(cb, task.priority || 0);
            cb.checked = task.status === 2;
            const titleStack = item.createDiv("dida-timeline-task-main");
            const titleSpan = titleStack.createEl("span", {
                cls: task.status === 2 ? "dida-timeline-task-completed dida-task-title-clickable" : "dida-timeline-task-title dida-task-title-clickable"
            });
            this.renderTimelineTaskTitleContent(titleSpan, task.title || this.plugin.t("common.untitledTask"));
            titleSpan.setAttribute("aria-label", this.getTaskPathLabel(task));
            titleSpan.onclick = () => this.toggleTimelineTaskDetails(item, task);

            const parentLabel = this.getParentTaskLabel(task);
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

            cb.onchange = async () => {
                const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId);
                if (idx !== -1) {
                    // 先按本地状态切换样式，保存与远端同步在后台继续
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
            };

            if (task.items && task.items.length > 0) {
                const activeCount = task.items.filter((i: any) => i.status === 1).length;
                const subSpan = item.createEl("span", { cls: "dida-subtask-count" });
                setTextWithIcon(subSpan, `${activeCount}/${task.items.length}`, "list-todo");
                subSpan.addClass("dida-task-count-base", "dida-task-count-sub");
                subSpan.setAttribute("aria-label", this.plugin.t("timeline.checkItemsHint"));
                subSpan.onclick = () => this.toggleTimelineTaskDetails(item, task, "check-items-tab");
            }

            const childTasks = this.plugin.settings.tasks.filter(t => t.parentId === task.didaId && !isTaskAbandoned(t));
            if (task.didaId && childTasks.length > 0) {
                const completedChilds = childTasks.filter(t => t.status === 2).length;
                const childSpan = item.createEl("span", { cls: "dida-child-task-count" });
                childSpan.addClass("dida-task-count-base", "dida-task-count-child", "dida-child-task-count-static");
                this.renderChildCountBadge(childSpan, completedChilds, childTasks.length);
                childSpan.setAttribute("aria-label", this.plugin.t("timeline.subtaskCount"));
            }

            const dateSpan = item.createEl("span", { cls: "dida-task-due-date" });
            if (task.dueDate || task.startDate) {
                try {
                    dateSpan.textContent = this.formatScheduleDateLabel(task);
                    const due = new Date(task.dueDate || task.startDate);
                    due.setHours(0, 0, 0, 0);
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    if (due < today) dateSpan.classList.add("overdue");
                    else if (due.getTime() === today.getTime()) dateSpan.classList.add("today");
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
                const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId);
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
                    onConfirm: async () => {
                        const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId);
                        if (idx === -1) return;
                        await this.plugin.deleteTask(idx);
                        this.renderTimelineView({ preserveScroll: true });
                    }
                }).open();
            };
        });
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

    toggleTimelineTaskDetails(item: HTMLElement, task: DidaTask, tab: string = "task-tab") {
        if (this.taskDetailsPopup?.isAnchoredTo(item)) {
            this.taskDetailsPopup.close();
            return;
        }

        const taskIndex = resolveTaskIndex(this.plugin.settings.tasks, task, (task as any).originalIndex);
        const currentTask = taskIndex !== -1 ? this.plugin.settings.tasks[taskIndex] : null;
        if (!currentTask) return;

        this.taskDetailsPopup?.close();
        const popup = new TaskDetailsPopup(item, {
            onDismiss: () => {
                if (this.taskDetailsPopup === popup) this.taskDetailsPopup = null;
            }
        });
        this.taskDetailsPopup = popup;

        // 与侧边栏共用同一份详情面板，只是宿主（时间线窗口）不同。
        const panel = new TaskDetailsPanel({
            app: this.app,
            plugin: this.plugin,
            task: currentTask,
            container: popup.el,
            tab,
            onLayout: () => popup.reposition(),
            onTitleSaved: (title) => {
                const titleEl = item.querySelector(".dida-timeline-task-title, .dida-timeline-task-completed");
                if (titleEl) this.renderTimelineTaskTitleContent(titleEl as HTMLElement, title);
                this.plugin.refreshTaskView();
            },
            onCheckItemsChanged: () => {
                const liveIndex = resolveTaskIndex(this.plugin.settings.tasks, currentTask);
                const liveTask = liveIndex !== -1 ? this.plugin.settings.tasks[liveIndex] : currentTask;
                this.refreshTimelineTaskCheckItems(item, liveTask);
                this.plugin.refreshTaskView();
            },
            onProjectChanged: () => {
                this.renderTimelineView({ preserveScroll: true });
                this.plugin.refreshTaskView();
            },
            onPriorityChange: (target, priority) => this.setTimelineTaskPriority(target, priority),
            onScheduleChange: (index, value) => this.updateTimelineTaskSchedule(index, value),
            onRequestClose: () => popup.close()
        });
        popup.setFlushHandler(() => panel.flush());
        popup.reposition();
    }

    private applyPriorityClass(element: HTMLElement, priority: number) {
        element.classList.remove("dida-priority-high", "dida-priority-medium", "dida-priority-low");
        if (priority === 5) element.classList.add("dida-priority-high");
        else if (priority === 3) element.classList.add("dida-priority-medium");
        else if (priority === 1) element.classList.add("dida-priority-low");
    }

    /** 详情面板改动检查项后原地刷新时间线任务项的计数，不等同步重建。 */
    private refreshTimelineTaskCheckItems(item: HTMLElement, task: DidaTask) {
        const items = Array.isArray(task.items) ? task.items : [];
        const existing = item.querySelector<HTMLElement>(".dida-subtask-count");
        if (items.length === 0) {
            existing?.remove();
            return;
        }
        const activeCount = items.filter((entry: any) => entry && entry.status === 1).length;
        if (existing) {
            setTextWithIcon(existing, `${activeCount}/${items.length}`, "list-todo");
            return;
        }
        const subSpan = item.createEl("span", { cls: "dida-subtask-count" });
        setTextWithIcon(subSpan, `${activeCount}/${items.length}`, "list-todo");
        subSpan.addClass("dida-task-count-base", "dida-task-count-sub");
        subSpan.setAttribute("aria-label", this.plugin.t("timeline.checkItemsHint"));
        subSpan.onclick = () => this.toggleTimelineTaskDetails(item, task, "check-items-tab");
        const anchor = item.querySelector<HTMLElement>(".dida-child-task-count, .dida-task-due-date");
        if (anchor && anchor.parentElement === item) item.insertBefore(subSpan, anchor);
    }

    private async setTimelineTaskPriority(task: DidaTask, priority: number) {
        const index = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId || t.id === task.id);
        if (index === -1) return;
        const target = this.plugin.settings.tasks[index];
        target.priority = priority;
        target.updatedAt = new Date().toISOString();
        // 先刷新时间线与任务视图，保存/远端同步在后台继续
        this.renderTimelineView({ preserveScroll: true });
        this.plugin.refreshTaskView();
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
            const pending = taskView.updateTaskSchedule(index, value);
            this.renderTimelineView({ preserveScroll: true });
            await pending;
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
        // 先刷新时间线与任务视图，保存/远端同步在后台继续
        this.renderTimelineView({ preserveScroll: true });
        this.plugin.refreshTaskView();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (e) { }
            }, 0);
        }
    }
}
