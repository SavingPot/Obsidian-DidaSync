import { startOfDay } from "./dateUtils";
import { getTaskDateFilterDate, TASK_DATE_FILTER_LABEL_KEYS, TaskDateFilterOptions, TaskDateFilterValue, taskMatchesDateFilter } from "./taskDateFilter";
import { buildDidaTaskTreeIndex, getDidaTaskTreeKey, orderDidaTaskChildrenUnderParents, sortDidaTasksForTree } from "./taskTree";
import { isTaskAbandoned } from "./taskStatus";
import type { MessageKey } from "./i18n";
import type { DidaTask } from "./types";

/**
 * 笔记内嵌任务块（```didafocus）的配置解析与任务筛选。
 * 这里只做纯函数：DOM 渲染在 views/InlineTaskBlockView.ts，方便单测。
 */

export const INLINE_TASK_BLOCK_LANGUAGE = "didafocus";

/** 空代码块 / 未写 range 时的默认范围：今天。 */
export const DEFAULT_INLINE_TASK_BLOCK_RANGE: TaskDateFilterValue = "today";

export type InlineTaskBlockRange =
    | { kind: "filter"; filter: TaskDateFilterValue }
    | { kind: "span"; startDate: string; endDate: string };

/** 内嵌完整视图可指定的初始视图（与 TaskView 的 viewMode 对齐）。 */
export type InlineTaskBlockViewMode = "task" | "timeblock" | "note";

export interface InlineTaskBlockConfig {
    range: InlineTaskBlockRange;
    /** 清单名、清单 id，或 `name:` / `id:` 前缀写法；空数组表示不限清单。 */
    projects: string[];
    /** 自定义标题；为空时用范围标签。 */
    title: string;
    /** 指定完整视图的初始模式；null 表示未指定（空块使用插件默认视图）。 */
    view?: InlineTaskBlockViewMode | null;
    /** 隐藏标题（完整视图隐藏 TaskView 顶栏标题；紧凑视图隐藏块标题行）。 */
    hideTitle?: boolean;
}

export type InlineTaskBlockError = "invalidJson" | "invalidRange" | "invalidView";

export interface InlineTaskBlockParseResult {
    config: InlineTaskBlockConfig;
    error?: InlineTaskBlockError;
}

export interface InlineTaskBlockSelectionOptions extends TaskDateFilterOptions {
    /** 判断任务是否属于任务列表（排除滴答笔记），默认全部放行。 */
    canIncludeTask?: (task: DidaTask) => boolean;
}

export interface InlineTaskBlockEntry {
    task: DidaTask;
    /** 相对可见父任务的层级，顶层为 0。 */
    depth: number;
}

const RANGE_ALIASES: Record<string, TaskDateFilterValue> = {
    "": "",
    all: "",
    any: "",
    today: "today",
    tomorrow: "tomorrow",
    next3days: "next3days",
    next7days: "next7days",
    overdue: "overdue"
};

/** 代码块正文的示例（插入命令与文档共用）。 */
export function buildInlineTaskBlockSnippet(overrides: Partial<{ range: string; projects: string[]; title: string }> = {}): string {
    const payload: Record<string, any> = {};
    const range = overrides.range !== undefined ? overrides.range : DEFAULT_INLINE_TASK_BLOCK_RANGE;
    if (range) payload.range = range;
    const projects = (overrides.projects || []).map((project) => project.trim()).filter(Boolean);
    if (projects.length > 0) payload.projects = projects;
    const title = (overrides.title || "").trim();
    if (title) payload.title = title;
    return [
        "```" + INLINE_TASK_BLOCK_LANGUAGE,
        JSON.stringify(payload),
        "```"
    ].join("\n");
}

export function parseInlineTaskBlockConfig(source: string | null | undefined): InlineTaskBlockParseResult {
    const fallback = createDefaultInlineTaskBlockConfig();
    const text = (source || "").trim();
    if (!text) return { config: fallback };

    let raw: any;
    try {
        raw = JSON.parse(text);
    } catch {
        return { config: fallback, error: "invalidJson" };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { config: fallback, error: "invalidJson" };
    }

    const rangeText = typeof raw.range === "string" ? raw.range.trim() : DEFAULT_INLINE_TASK_BLOCK_RANGE;
    const range = parseInlineTaskBlockRange(rangeText);
    if (!range) return { config: fallback, error: "invalidRange" };

    const projects = Array.isArray(raw.projects)
        ? raw.projects
            .filter((project: unknown): project is string => typeof project === "string")
            .map((project: string) => project.trim())
            .filter(Boolean)
        : [];
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const view = parseInlineTaskBlockView(raw.view);
    if (raw.view !== undefined && view === undefined) {
        return { config: fallback, error: "invalidView" };
    }
    const hideTitle = raw.hideTitle === true;

    return { config: { range, projects, title, view: view ?? null, hideTitle } };
}

export function createDefaultInlineTaskBlockConfig(): InlineTaskBlockConfig {
    return {
        range: { kind: "filter", filter: DEFAULT_INLINE_TASK_BLOCK_RANGE },
        projects: [],
        title: "",
        view: null,
        hideTitle: false
    };
}

/** 允许 list/calendar 这类口语化别名；返回 undefined 表示非法。 */
function parseInlineTaskBlockView(value: unknown): InlineTaskBlockViewMode | null | undefined {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string") return undefined;
    const normalized = value.trim().toLowerCase();
    if (normalized === "task" || normalized === "list") return "task";
    if (normalized === "timeblock" || normalized === "calendar" || normalized === "day") return "timeblock";
    if (normalized === "note") return "note";
    return undefined;
}

export function parseInlineTaskBlockRange(value: string | null | undefined): InlineTaskBlockRange | null {
    const trimmed = (value || "").trim();
    const normalized = trimmed.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(RANGE_ALIASES, normalized)) {
        return { kind: "filter", filter: RANGE_ALIASES[normalized] };
    }

    if (isValidDateOnly(trimmed)) {
        return { kind: "span", startDate: trimmed, endDate: trimmed };
    }

    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})$/);
    if (!match) return null;
    if (!isValidDateOnly(match[1]) || !isValidDateOnly(match[2])) return null;
    return match[1] <= match[2]
        ? { kind: "span", startDate: match[1], endDate: match[2] }
        : { kind: "span", startDate: match[2], endDate: match[1] };
}

/** 标题栏 / 空状态用的人类可读范围文案。 */
export function formatInlineTaskRangeLabel(
    range: InlineTaskBlockRange,
    t: (key: MessageKey) => string
): string {
    if (range.kind === "span") {
        return range.startDate === range.endDate ? range.startDate : `${range.startDate} ~ ${range.endDate}`;
    }
    if (range.filter === "overdue") return t("taskView.dateGroup.overdue");
    return t(TASK_DATE_FILTER_LABEL_KEYS[range.filter]);
}

/** 自动标题：跟着 range 变化（今天要做 / 明天要做 / 三天内要做…），不再固定一句话。 */
export function formatInlineTaskRangeTitle(
    range: InlineTaskBlockRange,
    t: (key: MessageKey) => string
): string {
    if (range.kind === "span") return formatInlineTaskRangeLabel(range, t);
    switch (range.filter) {
        case "today": return t("inlineBlock.title.today");
        case "tomorrow": return t("inlineBlock.title.tomorrow");
        case "next3days": return t("inlineBlock.title.next3days");
        case "next7days": return t("inlineBlock.title.next7days");
        case "overdue": return t("inlineBlock.title.overdue");
        default: return t("inlineBlock.title.all");
    }
}

/**
 * 块标题：不写 title 时用随 range 变化的自动标题；
 * 写了 title 则视为自定义文案，可用 `{range}` 占位符插入范围文字（如 `{range}要做`）。
 */
export function resolveInlineTaskBlockTitle(
    config: InlineTaskBlockConfig,
    t: (key: MessageKey) => string
): string {
    const custom = (config.title || "").trim();
    if (!custom) return formatInlineTaskRangeTitle(config.range, t);
    return custom.replace(/\{range\}/g, () => formatInlineTaskRangeLabel(config.range, t));
}

export function taskMatchesInlineTaskRange(
    task: DidaTask | null | undefined,
    range: InlineTaskBlockRange,
    options: TaskDateFilterOptions = {}
): boolean {
    if (!task) return false;
    if (range.kind === "filter") return taskMatchesDateFilter(task, range.filter, options);

    const date = getTaskDateFilterDate(task);
    if (!date) return false;
    const start = parseDateOnly(range.startDate);
    const end = parseDateOnly(range.endDate);
    if (!start || !end) return false;
    return date.getTime() >= start.getTime() && date.getTime() <= end.getTime();
}

export function taskMatchesInlineTaskProjects(task: DidaTask | null | undefined, projects: string[]): boolean {
    if (!task) return false;
    if (!Array.isArray(projects) || projects.length === 0) return true;
    const projectName = (task.projectName || "").trim().toLowerCase();
    const projectId = (task.projectId || "").trim();
    for (const raw of projects) {
        const entry = (raw || "").trim();
        if (!entry) continue;
        if (entry.startsWith("id:")) {
            if (projectId && projectId === entry.slice(3).trim()) return true;
            continue;
        }
        if (entry.startsWith("name:")) {
            if (projectName && projectName === entry.slice(5).trim().toLowerCase()) return true;
            continue;
        }
        if (projectId && projectId === entry) return true;
        if (projectName && projectName === entry.toLowerCase()) return true;
    }
    return false;
}

/**
 * 选中块里要展示的任务：命中范围的任务 + 它们的子任务（子任务不带日期也跟随父任务显示），
 * 顺序与任务列表一致（日期 + 手排顺序，父任务在前）。
 */
export function selectInlineTaskBlockTasks(
    tasks: DidaTask[] | null | undefined,
    config: InlineTaskBlockConfig,
    options: InlineTaskBlockSelectionOptions = {}
): InlineTaskBlockEntry[] {
    const scoped = (tasks || []).filter((task) => {
        if (!task) return false;
        if (options.canIncludeTask && !options.canIncludeTask(task)) return false;
        return isInlineTaskBlockActiveTask(task) && taskMatchesInlineTaskProjects(task, config.projects);
    });
    if (scoped.length === 0) return [];

    const matchedKeys = new Set(
        scoped
            .filter((task) => taskMatchesInlineTaskRange(task, config.range, options))
            .map((task) => getDidaTaskTreeKey(task))
            .filter((key): key is string => !!key)
    );
    if (matchedKeys.size === 0) return [];

    const index = buildDidaTaskTreeIndex(scoped);
    const visibleKeys = new Set<string>();
    const entries: InlineTaskBlockEntry[] = [];

    const emit = (task: DidaTask, depth: number) => {
        const key = getDidaTaskTreeKey(task);
        if (!key || visibleKeys.has(key)) return;
        visibleKeys.add(key);
        entries.push({ task, depth });
        for (const child of index.childrenByParentId.get(key) || []) {
            emit(child, depth + 1);
        }
    };

    const ordered = orderDidaTaskChildrenUnderParents(sortDidaTasksForTree(scoped));
    const byKey = new Map<string, DidaTask>();
    for (const task of scoped) {
        const key = getDidaTaskTreeKey(task);
        if (key) byKey.set(key, task);
    }

    for (const task of ordered) {
        const key = getDidaTaskTreeKey(task);
        if (!key || !matchedKeys.has(key)) continue;
        // 已经被更上层的命中任务递归带出来时跳过，避免重复又丢掉缩进。
        if (visibleKeys.has(key)) continue;
        if (hasVisibleAncestor(task, byKey, visibleKeys)) continue;
        emit(task, 0);
    }
    return entries;
}

/** 任务列表口径的「可见任务」：未完成、未放弃、未删除，且不是滴答笔记。 */
export function isInlineTaskBlockActiveTask(task: DidaTask | null | undefined): boolean {
    if (!task) return false;
    if (task.status === 2 || task.completed) return false;
    if (task.remoteDeleted || task.deletedAt) return false;
    return !isTaskAbandoned(task);
}

function hasVisibleAncestor(task: DidaTask, byKey: Map<string, DidaTask>, visibleKeys: Set<string>): boolean {
    let parentId = task.parentId || "";
    const seen = new Set<string>();
    while (parentId) {
        if (seen.has(parentId)) return false;
        seen.add(parentId);
        const parent = byKey.get(parentId);
        if (!parent) return false;
        const parentKey = getDidaTaskTreeKey(parent);
        if (parentKey && visibleKeys.has(parentKey)) return true;
        parentId = parent.parentId || "";
    }
    return false;
}

function parseDateOnly(value: string): Date | null {
    const match = (value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : startOfDay(date);
}

function isValidDateOnly(value: string): boolean {
    const date = parseDateOnly(value);
    if (!date) return false;
    const [year, month, day] = value.split("-").map(Number);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

