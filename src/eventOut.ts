import { DidaTask } from "./types";

/**
 * Integration event names. They are broadcast on the workspace (see
 * `DidaFocusPlugin.broadcastEvent`) and consumed by companion plugins such as
 * To-Do to Done Mover (Indent). Every payload carries a `version` so receivers
 * can validate it before use.
 */
export const DIDAFOCUS_TASK_COMPLETED_EVENT = "dida-focus:task-completed";
export const DIDAFOCUS_TASK_UNCOMPLETED_EVENT = "dida-focus:task-uncompleted";
export const DIDAFOCUS_POMODORO_STARTED_EVENT = "dida-focus:pomodoro-started";

/** Shared envelope for every event DidaFocus broadcasts. */
export interface DidaFocusEvent {
    version: 1;
}

/** A completed task tree, mirroring the external integration contract. */
export interface CompletedTaskNode {
    title: string;
    desc?: string;
    completed: boolean;
    children?: CompletedTaskNode[];
}

export interface DidaTaskCompletedEvent {
    version: 1;
    origin: "local" | "remote";
    didaId: string;
    completedTime?: string;
    completionTimeKnown: boolean;
    task: CompletedTaskNode;
}

export interface DidaTaskUncompletedEvent {
    version: 1;
    didaId: string;
}

/** Broadcast when a fresh focus session starts (not on resume). */
export interface DidaPomodoroStartedEvent {
    version: 1;
    /** Focus session length in minutes. */
    minutes: number;
    /** ISO timestamp of when the session started. */
    startedTime: string;
}

/** Builds the payload for a started focus session. */
export function buildPomodoroStartedEvent(minutes: number, startedAt: Date = new Date()): DidaPomodoroStartedEvent {
    return {
        version: 1,
        minutes: Math.max(1, Math.round(Number(minutes) || 0)),
        startedTime: startedAt.toISOString()
    };
}

const MAX_DEPTH = 8;

export function didaTaskKey(task: DidaTask): string {
    return task.didaId || task.id || "";
}

function parentKeysOf(task: DidaTask): string[] {
    return [task.didaId, task.id].filter((key): key is string => typeof key === "string" && key.length > 0);
}

/**
 * Builds the completed-task tree for a broadcast: checklist items first, then
 * sub-tasks linked by parentId (recursively). Cyclic links are cut off.
 */
export function buildCompletedTaskNode(
    task: DidaTask,
    allTasks: DidaTask[],
    depth: number = 0,
    path: Set<string> = new Set()
): CompletedTaskNode {
    const node: CompletedTaskNode = {
        title: task.title || "",
        completed: task.status === 2 || task.completed === true
    };
    const desc = typeof task.desc === "string" ? task.desc.trim() : "";
    if (desc) node.desc = desc;
    if (depth >= MAX_DEPTH) return node;

    const children: CompletedTaskNode[] = [];

    for (const item of task.items || []) {
        if (!item || !item.title) continue;
        children.push({ title: item.title, completed: item.status === 1 });
    }

    const keys = new Set(parentKeysOf(task));
    for (const candidate of allTasks) {
        if (!candidate || !candidate.parentId || !keys.has(candidate.parentId)) continue;
        const candidateKey = didaTaskKey(candidate);
        if (candidateKey && path.has(candidateKey)) continue;
        const nextPath = new Set(path);
        if (candidateKey) nextPath.add(candidateKey);
        children.push(buildCompletedTaskNode(candidate, allTasks, depth + 1, nextPath));
    }

    if (children.length > 0) node.children = children;
    return node;
}
