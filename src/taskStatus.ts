import type { DidaTask } from "./types";

/** 滴答任务状态：开放 API 用 -1 表示“放弃”，0 表示未完成，2 表示已完成。 */
export const DIDA_TASK_STATUS_ABANDONED = -1;
export const DIDA_TASK_STATUS_NORMAL = 0;
export const DIDA_TASK_STATUS_COMPLETED = 2;

type TaskAbandonState = Pick<DidaTask, "status"> & Partial<Pick<DidaTask, "abandoned">>;

/**
 * 放弃状态既可能来自云端 `status === -1`，也可能是旧版本留下的本地标记。
 * 读取时统一走这里，避免两套判断不一致。
 */
export function isTaskAbandoned(task: TaskAbandonState | null | undefined): boolean {
    if (!task) return false;
    return task.abandoned === true || task.status === DIDA_TASK_STATUS_ABANDONED;
}

/** 本地“已删除”最多保留的条数，避免 data.json 无限增长。 */
export const DELETED_TASK_ARCHIVE_LIMIT = 500;

/**
 * 官方 Open API 没有回收站接口，删除时只能本地留存一份快照。
 * 仅保留与滴答关联（有 didaId）的任务，并按 didaId 去重后置顶。
 */
export function archiveDeletedTaskInto(
    archive: DidaTask[],
    task: DidaTask,
    source: "local" | "remote",
    now: Date = new Date()
): DidaTask[] {
    const next = (Array.isArray(archive) ? archive : [])
        .filter(candidate => !!candidate && candidate.didaId !== task.didaId);
    next.unshift({ ...task, deletedAt: now.toISOString(), deletedFrom: source });
    if (next.length > DELETED_TASK_ARCHIVE_LIMIT) next.length = DELETED_TASK_ARCHIVE_LIMIT;
    return next;
}
