import type { TaskScheduleValue } from "./taskSchedule";
import type { DidaTask } from "./types";

/**
 * 任务宿主（任务列表 / 详情浮层 / 时间线 / 象限 / 笔记内嵌块）共用的落库动作。
 *
 * 这里只负责「改内存 + 保存 + 后台远端同步」，渲染由各宿主自己在 await 之前完成
 * （见 AGENTS.md §4 第 34 条：本地修改后界面不等保存/同步）。
 *
 * 只依赖宿主需要的几个字段/方法，不 import 插件主类，避免测试打包时把 main.ts 拖进来。
 */
export interface TaskScheduleValueHost {
    formatDidaDateTime(date: Date): string;
}

export interface TaskHostPlugin extends TaskScheduleValueHost {
    settings: {
        tasks: DidaTask[];
        accessToken?: string;
    };
    saveSettings(): Promise<void>;
    updateTaskInDidaList(task: DidaTask): Promise<unknown>;
}

/**
 * 把日期/时间选择结果写回任务，返回改动前的日期字符串。
 * 规则与任务列表一致：单一日期只写 dueDate；时间段写 start + due；单点时间不被补成区间。
 */
export function applyTaskScheduleValueToTask(
    host: TaskScheduleValueHost,
    task: DidaTask,
    value: TaskScheduleValue | null
): string | null {
    const oldDate = task.dueDate || task.startDate || null;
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
        } else if (!start || due.getTime() <= start.getTime()) {
            // 单一日期只带一个时间点时，保留它；否则保证结束晚于开始。
            if (!start) due.setHours(due.getHours(), due.getMinutes(), 0, 0);
            else due.setTime(start.getTime() + 15 * 60 * 1000);
        }
        // 单一日期只写截止日期（startDate 留空），时间段写开始与结束。
        task.startDate = start ? host.formatDidaDateTime(start) : null as any;
        task.dueDate = host.formatDidaDateTime(due);
        task.isAllDay = value.isAllDay;
        task.repeatFlag = value.repeatFlag || undefined;
    }

    task.updatedAt = new Date().toISOString();
    return oldDate;
}

/** 改任务优先级：先改内存，再保存并在后台推到滴答。 */
export async function updateTaskPriorityFromHost(
    plugin: TaskHostPlugin,
    index: number,
    priority: number
): Promise<void> {
    const task = plugin.settings.tasks[index];
    if (!task) return;
    task.priority = priority;
    task.updatedAt = new Date().toISOString();
    await plugin.saveSettings();
    if (plugin.settings.accessToken && task.didaId) {
        setTimeout(async () => {
            try { await plugin.updateTaskInDidaList(task); } catch (e) { }
        }, 0);
    }
}

/** 改任务日期/时间：返回旧日期，供调用方决定是否同步原生 markdown 行。 */
export async function updateTaskScheduleFromHost(
    plugin: TaskHostPlugin,
    index: number,
    value: TaskScheduleValue | null
): Promise<string | null> {
    const task = plugin.settings.tasks[index];
    if (!task) return null;
    const oldDate = applyTaskScheduleValueToTask(plugin, task, value);
    await plugin.saveSettings();
    if (plugin.settings.accessToken && task.didaId) {
        setTimeout(async () => {
            try { await plugin.updateTaskInDidaList(task); } catch (e) { }
        }, 0);
    }
    return oldDate;
}
