import { DidaTask } from "./types";

type TaskScheduleFields = Pick<DidaTask, "startDate" | "dueDate" | "isAllDay" | "timeZone">;

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

/** 滴答文档的日期格式是 "yyyy-MM-dd'T'HH:mm:ssZ"：没有毫秒。 */
function formatPayloadDate(date: Date): string {
    const offset = date.getTimezoneOffset();
    const sign = offset <= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
        + `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
        + `${sign}${pad2(Math.floor(abs / 60))}${pad2(abs % 60)}`;
}

/**
 * 时间统一成滴答的 "yyyy-MM-dd'T'HH:mm:ssZ"。
 * 不能带毫秒：带 `.000` 的 startDate 会被服务端忽略，于是时间段只剩 dueDate，
 * 客户端就显示成单日期（这正是「时间段写不进去」的原因）。
 */
function normalizePayloadDate(value: unknown): unknown {
    if (value instanceof Date) return formatPayloadDate(value);
    if (typeof value === "string") {
        const withoutMs = value.replace(/\.\d{1,3}(?=[+-]\d{2}:?\d{2}$|Z$)/, "");
        return withoutMs.endsWith("Z") ? withoutMs.replace(/Z$/, "+0000") : withoutMs;
    }
    return value;
}

/** 按天平移一个日期字符串，保持本地时区与偏移。 */
function shiftCalendarDay(value: unknown, days: number): string | null {
    if (!value) return null;
    const date = value instanceof Date ? new Date(value) : new Date(String(value));
    if (isNaN(date.getTime())) return null;
    date.setDate(date.getDate() + days);
    return formatPayloadDate(date);
}

/**
 * 全天范围：本地模型把「结束日」当最后一天（含），
 * 而滴答 API 的 dueDate 是结束日的后一天（不含）。
 * 单日全天任务 start == due，不算范围。
 */
export function isAllDayRange(schedule: { startDate?: unknown; dueDate?: unknown; isAllDay?: boolean }): boolean {
    if (schedule.isAllDay !== true || !schedule.startDate || !schedule.dueDate) return false;
    const start = new Date(schedule.startDate as any).getTime();
    const due = new Date(schedule.dueDate as any).getTime();
    return Number.isFinite(start) && Number.isFinite(due) && due > start;
}

/** 远端任务（API 原始对象）→ 本地的时间字段：全天范围的 dueDate 减一天。 */
export function normalizeRemoteScheduleDates<T extends { startDate?: unknown; dueDate?: unknown; isAllDay?: unknown }>(
    remote: T
): { startDate: unknown; dueDate: unknown } {
    const isAllDay = remote.isAllDay === true || (remote.isAllDay as any) === "true";
    if (isAllDay && isAllDayRange({ startDate: remote.startDate, dueDate: remote.dueDate, isAllDay: true })) {
        return { startDate: remote.startDate, dueDate: shiftCalendarDay(remote.dueDate, -1) };
    }
    return { startDate: remote.startDate, dueDate: remote.dueDate };
}

export function applyTaskScheduleToPayload(payload: Record<string, any>, schedule: TaskScheduleFields, fallbackTimeZone: string) {
    const remoteDue = isAllDayRange(schedule) ? shiftCalendarDay(schedule.dueDate, 1) : schedule.dueDate;
    if (schedule.dueDate !== undefined) payload.dueDate = normalizePayloadDate(remoteDue);
    if (schedule.startDate !== undefined) payload.startDate = normalizePayloadDate(schedule.startDate);
    if (schedule.isAllDay !== undefined) payload.isAllDay = schedule.isAllDay;
    if (payload.startDate || payload.dueDate) {
        payload.timeZone = schedule.timeZone || fallbackTimeZone;
    }
    return payload;
}

export function areSameTaskDateTime(left: unknown, right: unknown): boolean {
    if (left === right) return true;
    if (!left || !right) return false;
    const leftTime = new Date(left as any).getTime();
    const rightTime = new Date(right as any).getTime();
    return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime === rightTime;
}

export function hasTaskTimeRange(schedule: Pick<TaskScheduleFields, "startDate" | "dueDate">): boolean {
    return !!(schedule.startDate && schedule.dueDate && !areSameTaskDateTime(schedule.startDate, schedule.dueDate));
}

export function shouldPreserveCollapsedRemoteRange(
    local: Pick<TaskScheduleFields, "startDate" | "dueDate"> & { etag?: string },
    remote: Pick<TaskScheduleFields, "startDate" | "dueDate"> & { etag?: string }
): boolean {
    if (!hasTaskTimeRange(local) || !remote.startDate || !remote.dueDate) return false;
    if (!areSameTaskDateTime(remote.startDate, remote.dueDate)) return false;
    if (!areSameTaskDateTime(local.dueDate, remote.dueDate)) return false;
    return !local.etag || !remote.etag || local.etag === remote.etag;
}

export function mergeRemoteTaskSchedule<T extends Pick<TaskScheduleFields, "startDate" | "dueDate"> & { isAllDay?: boolean; etag?: string }>(
    local: T,
    remote: Partial<T>
): Pick<TaskScheduleFields, "startDate" | "dueDate"> {
    // 滴答的全天范围 dueDate 不含结束日，先折回本地口径（含结束日）。
    // 只在远端同时给出 start/due 时折算，避免把本地含结束日的值再减一天。
    let remoteStart = remote.startDate;
    let remoteDue = remote.dueDate;
    if (remoteStart !== undefined && remoteDue !== undefined) {
        const normalized = normalizeRemoteScheduleDates({
            startDate: remoteStart,
            dueDate: remoteDue,
            isAllDay: remote.isAllDay !== undefined ? remote.isAllDay : local.isAllDay
        });
        remoteStart = normalized.startDate as any;
        remoteDue = normalized.dueDate as any;
    }
    const remoteWithLocalDates = {
        ...remote,
        startDate: remoteStart !== undefined ? remoteStart : local.startDate,
        dueDate: remoteDue !== undefined ? remoteDue : local.dueDate
    } as Partial<T>;
    if (shouldPreserveCollapsedRemoteRange(local, remoteWithLocalDates as T)) {
        return { startDate: local.startDate, dueDate: local.dueDate };
    }
    return {
        startDate: remoteWithLocalDates.startDate !== undefined ? remoteWithLocalDates.startDate : local.startDate,
        dueDate: remoteWithLocalDates.dueDate !== undefined ? remoteWithLocalDates.dueDate : local.dueDate
    };
}

/**
 * 合并「我们自己刚发出的创建 / 更新请求」的响应。
 *
 * 响应里的 etag 属于这次写入，所以即使服务端把时间段回成一个折叠的
 * 单日期（start == due），也不能当成远端修改把本地范围抹掉——按
 * 「etag 相同」的规则保留本地 start/due。
 */
export function mergeOwnTaskScheduleResponse<
    T extends Pick<TaskScheduleFields, "startDate" | "dueDate"> & { etag?: string }
>(local: T, remote: Partial<T>): Pick<TaskScheduleFields, "startDate" | "dueDate"> {
    const localWithOwnEtag = remote.etag !== undefined ? { ...local, etag: remote.etag } : local;
    return mergeRemoteTaskSchedule(localWithOwnEtag, remote);
}
