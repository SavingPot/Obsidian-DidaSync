import { addDays, startOfDay } from "./dateUtils";
import { getCalendarDateKey } from "./calendarMonth";
import type { DidaTask } from "./types";

/** 日期筛选激活时任务列表的分组类型。 */
export type TaskDateGroupKind = "overdue" | "today" | "tomorrow" | "date" | "nodate";

export interface TaskDateGroup {
    /** 折叠状态用的稳定键：`overdue` / `nodate` / `date:YYYY-MM-DD`。 */
    key: string;
    kind: TaskDateGroupKind;
    /** 分组代表的日期（无日期组为 null）。 */
    date: Date | null;
    tasks: DidaTask[];
}

export interface BuildTaskDateGroupsOptions {
    /** 计算「今天」的基准时间，测试用。 */
    now?: Date;
}

/**
 * 把日期筛选下的根任务按日分组：已过期最前，其余按日期升序，无日期最后。
 * 分组日期由调用方提供（根任务自身日期，缺失时可用子树里最早的匹配日期兜底）。
 */
export function buildTaskDateGroups(
    rootTasks: DidaTask[],
    dateOf: (task: DidaTask) => Date | null,
    options: BuildTaskDateGroupsOptions = {}
): TaskDateGroup[] {
    const today = startOfDay(options.now || new Date());
    const tomorrow = addDays(today, 1);
    const groups = new Map<string, TaskDateGroup>();

    (rootTasks || []).forEach((task) => {
        const group = resolveTaskDateGroup(dateOf(task), today, tomorrow);
        let bucket = groups.get(group.key);
        if (!bucket) {
            bucket = { ...group, tasks: [] };
            groups.set(group.key, bucket);
        }
        bucket.tasks.push(task);
    });

    return Array.from(groups.values()).sort((a, b) => getGroupSortValue(a) - getGroupSortValue(b));
}

function resolveTaskDateGroup(
    date: Date | null,
    today: Date,
    tomorrow: Date
): Omit<TaskDateGroup, "tasks"> {
    if (!date) return { key: "nodate", kind: "nodate", date: null };
    if (date.getTime() < today.getTime()) return { key: "overdue", kind: "overdue", date };
    const key = `date:${getCalendarDateKey(date)}`;
    if (date.getTime() === today.getTime()) return { key, kind: "today", date };
    if (date.getTime() === tomorrow.getTime()) return { key, kind: "tomorrow", date };
    return { key, kind: "date", date };
}

function getGroupSortValue(group: TaskDateGroup): number {
    if (group.kind === "overdue") return Number.NEGATIVE_INFINITY;
    return group.date ? group.date.getTime() : Number.POSITIVE_INFINITY;
}
