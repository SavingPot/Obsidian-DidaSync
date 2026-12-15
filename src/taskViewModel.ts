import { DidaTask } from "./types";
import { getDidaTaskPath, getDidaTaskTreeKey, getDidaTaskTreeKeys, resolveDidaTaskCollapsedState, sortDidaTasksForTree } from "./taskTree";
import { isTaskAbandoned } from "./taskStatus";
import { formatMonthDay, MessageKey, MessageParams, ResolvedLanguage } from "./i18n";
import { formatRelativeDayLabel, RelativeDayLabelOptions } from "./relativeDate";
import { isAllDayTimeGridTask } from "./timeGrid";
import { getTagColorClass } from "./tagColor";

export type TaskPriorityBucket = 5 | 3 | 1 | 0;

export interface TaskCheckItemsProgress {
    done: number;
    total: number;
    ratio: number;
}

export interface TaskChildSummary {
    total: number;
    completed: number;
    collapsed: boolean;
    children: DidaTask[];
}

export interface TaskDateSpan {
    startTime: number;
    dueTime: number;
}

export type TaskRowDateState = "overdue" | "today" | "future" | "none";

/**
 * 任务在各展示面共用的纯选择器/视图模型：
 * 优先级、全天判定、路径/父任务标签、检查项进度、子任务统计、日期状态等。
 * 不依赖 Obsidian 运行时，方便单测与跨视图复用。
 */
export function getTaskPriorityBucket(priority: number | null | undefined): TaskPriorityBucket {
    const value = Number(priority || 0);
    if (value >= 5) return 5;
    if (value >= 3) return 3;
    if (value >= 1) return 1;
    return 0;
}

export function getTaskPriorityClassName(priority: number | null | undefined): string {
    const bucket = getTaskPriorityBucket(priority);
    if (bucket === 5) return "dida-priority-high";
    if (bucket === 3) return "dida-priority-medium";
    if (bucket === 1) return "dida-priority-low";
    return "";
}

export function applyTaskPriorityClass(element: HTMLElement, priority: number | null | undefined): void {
    element.classList.remove("dida-priority-high", "dida-priority-medium", "dida-priority-low");
    const className = getTaskPriorityClassName(priority);
    if (className) element.classList.add(className);
}

export function isTaskAllDay(task: DidaTask | null | undefined): boolean {
    if (!task) return false;
    return isAllDayTimeGridTask(task as any);
}

export function getTaskPathLabel(task: DidaTask, tasks: DidaTask[], untitledLabel: string): string {
    try {
        return getDidaTaskPath(task, tasks || [], untitledLabel);
    } catch (error) {
        return task.title || untitledLabel;
    }
}

export function getTaskParentLabel(task: DidaTask, tasks: DidaTask[], untitledLabel: string): string {
    if (!task.parentId) return "";
    const path = getTaskPathLabel(task, tasks, untitledLabel)
        .split(" / ")
        .map((part) => part.trim())
        .filter(Boolean);
    path.pop();
    return path.join(" / ");
}

/** 找父任务对象（按 id/didaId 任一别名匹配）。 */
export function findParentTask(task: DidaTask, tasks: DidaTask[]): DidaTask | null {
    if (!task.parentId) return null;
    const parentId = task.parentId;
    return (tasks || []).find((candidate) => {
        if (!candidate) return false;
        const keys = getDidaTaskTreeKeys(candidate);
        return keys.includes(parentId);
    }) || null;
}

export function getTaskCheckItemsProgress(task: DidaTask | null | undefined): TaskCheckItemsProgress {
    const items = Array.isArray(task?.items) ? task!.items : [];
    const total = items.length;
    const done = items.filter((item: any) => item && item.status === 1).length;
    return { done, total, ratio: total > 0 ? done / total : 0 };
}

export function getTaskChildTasks(
    task: DidaTask | null | undefined,
    tasks: DidaTask[],
    options: { includeAbandoned?: boolean } = {}
): DidaTask[] {
    if (!task) return [];
    const parentKeys = new Set(getDidaTaskTreeKeys(task));
    return (tasks || []).filter((candidate) => {
        if (!candidate || !candidate.parentId) return false;
        if (!options.includeAbandoned && isTaskAbandoned(candidate)) return false;
        return parentKeys.has(candidate.parentId);
    });
}

export function getTaskChildSummary(
    task: DidaTask,
    tasks: DidaTask[],
    collapsedStates: Record<string, boolean> | undefined
): TaskChildSummary {
    const children = getTaskChildTasks(task, tasks);
    const completed = children.filter((child) => child.status === 2).length;
    const collapsed = children.length > 0
        ? resolveDidaTaskCollapsedState(task, children.length, collapsedStates || {})
        : false;
    return { total: children.length, completed, collapsed, children };
}

export function getVisibleTaskTags(task: DidaTask | null | undefined): string[] {
    return (task?.tags || []).filter((tag) => !!tag && tag.trim().length > 0);
}

export function getTaskTagChipClass(tag: string): string {
    return `dida-task-tag-chip ${getTagColorClass(tag)}`;
}

/** 任务的日期跨度（都在当天 0 点）；开始日期缺失时视为单日。 */
export function getTaskDateSpan(task: DidaTask | null | undefined): TaskDateSpan | null {
    const dueValue = task?.dueDate || task?.startDate;
    if (!dueValue) return null;
    const due = new Date(dueValue);
    if (Number.isNaN(due.getTime())) return null;
    due.setHours(0, 0, 0, 0);
    const start = task?.startDate ? new Date(task.startDate) : null;
    if (!start || Number.isNaN(start.getTime())) return { startTime: due.getTime(), dueTime: due.getTime() };
    start.setHours(0, 0, 0, 0);
    return { startTime: Math.min(start.getTime(), due.getTime()), dueTime: due.getTime() };
}

export function getTaskRowDateState(task: DidaTask, now: Date = new Date()): TaskRowDateState {
    const value = task.dueDate || task.startDate;
    if (!value) return "none";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "none";
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const target = new Date(date);
    target.setHours(0, 0, 0, 0);
    if (task.status !== 2 && target.getTime() < today.getTime()) return "overdue";
    if (target.getTime() === today.getTime()) return "today";
    return "future";
}

/** 列表行：跨天显示「起–止」，否则按截止日显示相对日期。 */
export function formatTaskRowScheduleLabel(
    task: DidaTask,
    relativeOptions: RelativeDayLabelOptions
): string {
    const span = getTaskDateSpan(task);
    if (!span) return "";
    if (span.startTime === span.dueTime) {
        return formatRelativeDayLabel(task.dueDate || task.startDate, relativeOptions);
    }
    const startLabel = formatRelativeDayLabel(new Date(span.startTime), relativeOptions);
    const dueLabel = formatRelativeDayLabel(new Date(span.dueTime), relativeOptions);
    return `${startLabel}–${dueLabel}`;
}

/** 日历/最近事项视图里的小号日期标签：跨天显示「M/D–M/D」。 */
export function formatTaskCalendarDateLabel(task: DidaTask): string {
    const span = getTaskDateSpan(task);
    if (!span) return "";
    const due = new Date(span.dueTime);
    if (span.startTime === span.dueTime) return `${due.getMonth() + 1}/${due.getDate()}`;
    const start = new Date(span.startTime);
    return `${start.getMonth() + 1}/${start.getDate()}–${due.getMonth() + 1}/${due.getDate()}`;
}

/** 列表行里的时间提示（单点时间只显示一个时刻）。 */
export function getTaskRowTimeLabel(
    task: DidaTask,
    options: { allDayLabel: string; hideAllDayTimeRange?: boolean }
): string {
    try {
        if (task.isAllDay) {
            return options.hideAllDayTimeRange ? "" : options.allDayLabel;
        }
        const hasStartDate = !!task.startDate;
        const hasDueDate = !!task.dueDate;
        if (!hasStartDate && !hasDueDate) return "";
        const formatClock = (value: string) => {
            const date = new Date(value);
            return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
        };
        const startStr = hasStartDate ? formatClock(task.startDate!) : "";
        const dueStr = hasDueDate ? formatClock(task.dueDate!) : "";
        if (startStr && dueStr) {
            const sameMoment = new Date(task.startDate!).getTime() === new Date(task.dueDate!).getTime();
            return sameMoment ? dueStr : `${startStr}～${dueStr}`;
        }
        return startStr || dueStr;
    } catch (error) {
        return "";
    }
}

export function formatTaskMonthDay(task: DidaTask, language: ResolvedLanguage): string {
    const raw = task.dueDate || task.startDate;
    if (!raw) return "";
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return "";
    return formatMonthDay(date, language);
}

export function taskMatchesSearchQuery(task: DidaTask, query: string, projectName: string): boolean {
    if (!query || !query.trim()) return true;
    const needle = query.toLowerCase().trim();
    const title = (task.title || "").toLowerCase();
    const content = (task.content || task.desc || "").toLowerCase();
    const pName = (projectName || "").toLowerCase();
    return title.includes(needle) || content.includes(needle) || pName.includes(needle);
}

export function sortTasksForQuadrant(tasks: DidaTask[]): DidaTask[] {
    const time = (task: DidaTask) => {
        const raw = task.startDate || task.dueDate;
        const value = raw ? new Date(raw).getTime() : NaN;
        return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
    };
    return tasks.slice().sort((a, b) => {
        const byDate = time(a) - time(b);
        if (byDate !== 0) return byDate;
        return (a.sortOrder || 0) - (b.sortOrder || 0);
    });
}

export function sortTasksForDisplay(tasks: DidaTask[]): DidaTask[] {
    return sortDidaTasksForTree(tasks);
}

export function getTaskKey(task: DidaTask | null | undefined): string | null {
    return task ? getDidaTaskTreeKey(task) : null;
}

/** 用于视图内计算任务文本的轻量选择器集合。 */
export function getTaskProjectDisplayInfo(
    task: DidaTask,
    resolver: (task: DidaTask) => { id: string; name: string; isArchived?: boolean; isLocalOnly?: boolean }
): { id: string; name: string; isArchived: boolean; isLocalOnly: boolean } {
    const info = resolver(task) || { id: "inbox", name: "Inbox" };
    return {
        id: info.id || task.projectId || "inbox",
        name: info.name || task.projectName || "Inbox",
        isArchived: info.isArchived === true,
        isLocalOnly: info.isLocalOnly === true
    };
}

export type TaskTranslate = (key: MessageKey, params?: MessageParams) => string;

/** 详情/列表里共用的「任务是否无标题」等显示辅助。 */
export function getTaskDisplayTitle(task: DidaTask | null | undefined, untitledLabel: string): string {
    return task?.title || untitledLabel;
}
