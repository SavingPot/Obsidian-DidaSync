import { addDays, startOfDay } from "./dateUtils";
import type { MessageKey } from "./i18n";
import type { DidaTask } from "./types";

/** 任务列表 / 四象限共用的「按日期筛选」取值。 */
export type TaskDateFilterValue = TaskDateFilterTabValue | "overdue";

/** 会渲染成快捷筛选标签的取值（「已过期」只在程序内使用，不出标签）。 */
export type TaskDateFilterTabValue = "" | "today" | "tomorrow" | "next3days" | "next7days";

/** 标签顺序与任务列表保持一致。 */
export const TASK_DATE_FILTER_TAB_VALUES: TaskDateFilterTabValue[] = [
    "",
    "today",
    "tomorrow",
    "next3days",
    "next7days"
];

export const TASK_DATE_FILTER_LABEL_KEYS: Record<TaskDateFilterTabValue, MessageKey> = {
    "": "taskView.quickDateFilter.all",
    today: "taskView.quickDateFilter.today",
    tomorrow: "taskView.quickDateFilter.tomorrow",
    next3days: "taskView.quickDateFilter.next3days",
    next7days: "taskView.quickDateFilter.next7days"
};

export interface TaskDateFilterOptions {
    /** 「今天」是否包含已过期任务，对应设置 includeOverdueInTodayFilter（默认包含）。 */
    includeOverdueInToday?: boolean;
    /** 计算「今天」的基准时间，测试用。 */
    now?: Date;
}

/** 取任务用于日期筛选的日期：以截止日期为准（没有截止日期时退回开始日期）。 */
export function getTaskDateFilterDate(task: DidaTask | null | undefined): Date | null {
    const raw = task?.dueDate || task?.startDate;
    if (!raw) return null;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return null;
    date.setHours(0, 0, 0, 0);
    return date;
}

/**
 * 判断任务是否命中日期筛选（空值 = 不筛选）。
 * 任务列表与四象限共用这一份判断，避免两处规则漂移。
 */
export function taskMatchesDateFilter(
    task: DidaTask | null | undefined,
    filter: TaskDateFilterValue | string | null | undefined,
    options: TaskDateFilterOptions = {}
): boolean {
    if (!filter) return true;
    const taskDate = getTaskDateFilterDate(task);
    if (!taskDate) return false;

    const today = startOfDay(options.now || new Date());
    switch (filter) {
        case "overdue":
            return taskDate.getTime() < today.getTime();
        case "today": {
            const includeOverdue = options.includeOverdueInToday !== false;
            return taskDate.getTime() === today.getTime()
                || (includeOverdue && taskDate.getTime() < today.getTime());
        }
        case "tomorrow":
            return taskDate.getTime() === addDays(today, 1).getTime();
        case "next3days":
            return taskDate >= today && taskDate <= addDays(today, 2);
        case "next7days":
            return taskDate >= today && taskDate <= addDays(today, 6);
        default:
            return true;
    }
}

/**
 * 按日期筛选创建任务时的默认日期：筛选为「不限」（空值）时不带日期返回 null；
 * 「明天」取明天，其余非空筛选取今天（均为本地 0 点）。
 */
export function getTaskDateFilterDefaultDate(
    filter: TaskDateFilterValue | string | null | undefined,
    options: Pick<TaskDateFilterOptions, "now"> = {}
): Date | null {
    if (!filter) return null;
    const today = startOfDay(options.now || new Date());
    return filter === "tomorrow" ? addDays(today, 1) : today;
}

/** 快捷筛选标签（文案由调用方翻译，顺序固定）。 */
export function getTaskDateFilterTabOptions(
    t: (key: MessageKey) => string
): Array<{ value: TaskDateFilterTabValue; label: string }> {
    return TASK_DATE_FILTER_TAB_VALUES.map((value) => ({
        value,
        label: t(TASK_DATE_FILTER_LABEL_KEYS[value])
    }));
}
