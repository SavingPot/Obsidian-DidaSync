/** 纯日期工具：无 obsidian 依赖，核心模块与单测可直接引用。 */

export function startOfDay(date: Date): Date {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    return next;
}

export function addDays(date: Date, days: number): Date {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
}

/** 下一个周一（当天是周一时取 7 天后）。 */
export function nextMonday(date: Date): Date {
    const next = new Date(date);
    next.setDate(next.getDate() + (((8 - next.getDay()) % 7) || 7));
    return next;
}
