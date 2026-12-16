import { DidaTask } from "./types";
import { getDidaTaskTreeKey } from "./taskTree";

export type TaskStoreChangeKind = "added" | "updated" | "removed";

export interface TaskStoreChange {
    key: string;
    kind: TaskStoreChangeKind;
    task: DidaTask | null;
    previous: DidaTask | null;
}

export interface TaskStoreDelta {
    revision: number;
    changes: TaskStoreChange[];
    changedKeys: Set<string>;
    orderChanged: boolean;
    order: string[];
}

export type TaskStoreListener = (delta: TaskStoreDelta) => void;
export type TaskStoreTaskListener = (task: DidaTask | null, delta: TaskStoreDelta) => void;

/**
 * 任务数据的单一事实源：按稳定任务键（didaId || id）保存快照与顺序，
 * 每次同步计算差异，只向订阅者发布发生变化的键。
 *
 * 设置里的 DidaTask 对象会被大量流程原地修改，因此不能依赖引用比较；
 * 这里用稳定序列化签名判断任务是否真的变了。
 */
export class TaskStore {
    private signatures = new Map<string, string>();
    private tasksByKey = new Map<string, DidaTask>();
    private order: string[] = [];
    private revision = 0;
    private listeners = new Set<TaskStoreListener>();
    private taskListeners = new Map<string, Set<TaskStoreTaskListener>>();

    get currentRevision(): number {
        return this.revision;
    }

    getOrder(): string[] {
        return this.order.slice();
    }

    getKeys(): string[] {
        return this.order.slice();
    }

    getTaskCount(): number {
        return this.order.length;
    }

    getTask(key: string | null | undefined): DidaTask | null {
        if (!key) return null;
        return this.tasksByKey.get(key) || null;
    }

    getTasks(): DidaTask[] {
        return this.order
            .map((key) => this.tasksByKey.get(key))
            .filter((task): task is DidaTask => !!task);
    }

    hasTask(key: string | null | undefined): boolean {
        return !!key && this.tasksByKey.has(key);
    }

    subscribe(listener: TaskStoreListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    subscribeTask(key: string, listener: TaskStoreTaskListener): () => void {
        let bucket = this.taskListeners.get(key);
        if (!bucket) {
            bucket = new Set();
            this.taskListeners.set(key, bucket);
        }
        bucket.add(listener);
        return () => {
            const current = this.taskListeners.get(key);
            if (!current) return;
            current.delete(listener);
            if (current.size === 0) this.taskListeners.delete(key);
        };
    }

    /**
     * 用当前完整任务数组同步 store，返回本次差异。
     * 没有新增/修改/删除且顺序不变时不递增 revision、不通知订阅者。
     */
    syncTasks(tasks: DidaTask[] | null | undefined): TaskStoreDelta {
        const nextOrder: string[] = [];
        const nextSignatures = new Map<string, string>();
        const nextTasks = new Map<string, DidaTask>();
        const nextAliases = new Map<string, string>();
        let fallbackIndex = 0;
        for (const task of tasks || []) {
            if (!task) continue;
            const key = getDidaTaskTreeKey(task) || `__dida_task_${task.id || `index_${fallbackIndex++}`}`;
            if (nextSignatures.has(key)) continue;
            nextOrder.push(key);
            nextSignatures.set(key, buildTaskSignature(task));
            nextTasks.set(key, task);
            if (task.id) nextAliases.set(task.id, key);
            if (task.didaId) nextAliases.set(task.didaId, key);
        }

        const changes: TaskStoreChange[] = [];
        for (const key of nextOrder) {
            const signature = nextSignatures.get(key)!;
            const task = nextTasks.get(key)!;
            if (!this.signatures.has(key)) {
                changes.push({ key, kind: "added", task, previous: null });
            } else if (this.signatures.get(key) !== signature) {
                changes.push({ key, kind: "updated", task, previous: this.tasksByKey.get(key) || null });
            }
        }
        for (const key of this.order) {
            if (nextSignatures.has(key)) continue;
            changes.push({ key, kind: "removed", task: null, previous: this.tasksByKey.get(key) || null });
        }

        const orderChanged = this.order.length !== nextOrder.length
            || this.order.some((key, index) => nextOrder[index] !== key);

        this.order = nextOrder;
        this.signatures = nextSignatures;
        this.tasksByKey = nextTasks;

        if (changes.length === 0 && !orderChanged) {
            return {
                revision: this.revision,
                changes: [],
                changedKeys: new Set<string>(),
                orderChanged: false,
                order: this.getOrder()
            };
        }

        this.revision += 1;
        const delta: TaskStoreDelta = {
            revision: this.revision,
            changes,
            changedKeys: new Set(changes.map((change) => change.key)),
            orderChanged,
            order: this.getOrder()
        };

        for (const listener of Array.from(this.listeners)) {
            try {
                listener(delta);
            } catch (error) {
                console.error("[DidaFocus] TaskStore listener failed", error);
            }
        }
        for (const change of changes) {
            const bucket = this.taskListeners.get(change.key);
            if (!bucket) continue;
            for (const listener of Array.from(bucket)) {
                try {
                    listener(change.task, delta);
                } catch (error) {
                    console.error("[DidaFocus] TaskStore task listener failed", error);
                }
            }
        }
        return delta;
    }

    /**
     * 通知某个键对应的任务已由外部流程原地更新（例如详情面板落盘前），
     * 让只关心该任务的订阅者收到一次更新。完整同步仍由 syncTasks 完成。
     */
    notifyTaskChanged(key: string): TaskStoreDelta | null {
        const task = this.tasksByKey.get(key) || null;
        if (!task) return null;
        const signature = buildTaskSignature(task);
        if (this.signatures.get(key) === signature) return null;
        this.signatures.set(key, signature);
        this.revision += 1;
        const delta: TaskStoreDelta = {
            revision: this.revision,
            changes: [{ key, kind: "updated", task, previous: task }],
            changedKeys: new Set([key]),
            orderChanged: false,
            order: this.getOrder()
        };
        const bucket = this.taskListeners.get(key);
        if (bucket) {
            for (const listener of Array.from(bucket)) {
                try {
                    listener(task, delta);
                } catch (error) {
                    console.error("[DidaFocus] TaskStore task listener failed", error);
                }
            }
        }
        for (const listener of Array.from(this.listeners)) {
            try {
                listener(delta);
            } catch (error) {
                console.error("[DidaFocus] TaskStore listener failed", error);
            }
        }
        return delta;
    }

    clear(): void {
        this.signatures.clear();
        this.tasksByKey.clear();
        this.order = [];
    }
}

/** 忽略运行时临时字段（如 originalIndex）的稳定任务签名。 */
export function buildTaskSignature(task: DidaTask | null | undefined): string {
    return stableSerialize(task, new Set());
}

function stableSerialize(value: any, seen: Set<any>): string {
    if (value === null) return "null";
    if (value === undefined) return "null";
    const type = typeof value;
    if (type === "string") return JSON.stringify(value);
    if (type === "number") return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
    if (type === "boolean") return value ? "true" : "false";
    if (type === "bigint") return JSON.stringify(String(value));
    if (type === "function" || type === "symbol") return "null";
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    if (seen.has(value)) return "null";
    seen.add(value);
    let result: string;
    if (Array.isArray(value)) {
        result = "[" + value.map((item) => stableSerialize(item, seen)).join(",") + "]";
    } else {
        const keys = Object.keys(value)
            .filter((key) => key !== "originalIndex")
            .sort();
        result = "{" + keys.map((key) => JSON.stringify(key) + ":" + stableSerialize(value[key], seen)).join(",") + "}";
    }
    seen.delete(value);
    return result;
}
