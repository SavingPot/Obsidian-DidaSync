import { Notice } from "obsidian";
import DidaSyncPlugin from "../main";
import { formatTaskLine } from "../taskLineFormat";
import { applyTaskScheduleToPayload, mergeOwnTaskScheduleResponse, mergeRemoteTaskSchedule, normalizeRemoteScheduleDates } from "../taskScheduleSync";
import { DIDA_TASK_STATUS_ABANDONED, DIDA_TASK_STATUS_COMPLETED, DIDA_TASK_STATUS_NORMAL, isTaskAbandoned } from "../taskStatus";
import { SyncRunContext, SyncRunCoordinator } from "../sync/SyncRunCoordinator";
import { resolvePendingTaskConflict } from "../sync/TaskConflictPolicy";
import { UnifiedSyncEngine } from "../sync/UnifiedSyncEngine";
import { SyncOutbox } from "../sync/SyncOutbox";
import { RemoteCommandExecutor } from "../sync/RemoteCommandExecutor";
import { PersistentProjectionQueue } from "../sync/PersistentProjectionQueue";
import { TaskRemoteSnapshotLoader } from "../sync/TaskRemoteSnapshotLoader";
import { reconcileMissingRemoteTasks, RemoteTaskVerification, verifyMissingRemoteTask } from "../sync/RemoteTaskReconciler";
import { isDefaultProjectColor, normalizeProjectColor } from "../projectColor";
import { ColorFetchFailure, DidaTask, INBOX_PROJECT_NAME, PendingPlacementOperationPayload, PendingSyncOperation, PendingSyncOperationType, SyncFailureDetail, SyncResult, SyncRunState } from "../types";
import { ensureTaskCompletedTime, isStatutoryRepeatFlag, normalizeRemoteCompletedTime, normalizeRemoteSortOrder } from "../utils";
import { TASK_VIEW_TYPE, TaskView } from "../views/TaskView";

const REVERSE_COMPLETION_MAX_VERIFY_PER_SYNC = 20;
const REMOTE_PROJECT_LIST_CACHE_TTL = 60 * 1000;
const SYNC_RUN_TIMEOUT_MS = 90000;

export class TaskSyncService {
    plugin: DidaSyncPlugin;
    isSyncing: boolean = false;
    _syncConsistencyFollowUpInProgress: boolean = false;
    _syncConsistencyFollowUpTimer: number | null = null;
    private syncRunCoordinator: SyncRunCoordinator<SyncResult>;
    private unifiedSyncEngine: UnifiedSyncEngine | null = null;
    private outbox: SyncOutbox;
    private remoteCommandExecutor: RemoteCommandExecutor;
    private projectionQueue: PersistentProjectionQueue;
    private remoteSnapshotLoader: TaskRemoteSnapshotLoader;
    private _remoteProjectListCache: Map<string, { at: number; ids: Set<string> | null }> = new Map();

    constructor(plugin: DidaSyncPlugin) {
        this.plugin = plugin;
        this.outbox = new SyncOutbox(plugin);
        this.remoteCommandExecutor = new RemoteCommandExecutor(this.outbox);
        this.projectionQueue = new PersistentProjectionQueue(plugin);
        this.remoteSnapshotLoader = new TaskRemoteSnapshotLoader(plugin);
        this.syncRunCoordinator = new SyncRunCoordinator<SyncResult>({
            timeoutMs: SYNC_RUN_TIMEOUT_MS,
            createSkippedResult: () => this.emptySyncResult("skipped"),
            createFailureResult: error => ({
                ...this.emptySyncResult("failed"),
                failedOperations: [error instanceof Error ? error.message : String(error)]
            }),
            mergeResults: (current, next) => this.mergeSyncResults(current, next),
            runOnce: context => this.runSingleBidirectionalSync(context),
            onStateChange: state => {
                this.isSyncing = state.isRunning;
                if (typeof this.plugin.refreshSyncState === "function") this.plugin.refreshSyncState();
                // 阶段推进不重建列表（会让 hover 过渡反复淡入），同步结束才刷新一次
                if (!state.isRunning && typeof this.plugin.refreshTaskView === "function") this.plugin.refreshTaskView();
            },
            onTimeout: () => this.plugin.updateStatusBar(this.plugin.t("status.syncTimeout")),
            translate: (key, params) => this.plugin.t(key, params)
        });
    }

    getSyncState(): SyncRunState {
        return this.unifiedSyncEngine?.getState() || this.syncRunCoordinator.getState();
    }

    attachUnifiedSyncEngine(engine: UnifiedSyncEngine) {
        this.unifiedSyncEngine = engine;
    }

    private emptySyncResult(outcome: SyncResult["outcome"] = "success"): SyncResult {
        return { outcome, uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
    }

    private mergeSyncResults(current: SyncResult, next: SyncResult): SyncResult {
        const failedScopes = [...current.failedScopes, ...next.failedScopes];
        const failedOperations = [...current.failedOperations, ...next.failedOperations];
        const failedDetails = [...(current.failedDetails || []), ...(next.failedDetails || [])];
        const colorFetchFailures = [...(current.colorFetchFailures || []), ...(next.colorFetchFailures || [])];
        const outcome = current.outcome === "failed" || next.outcome === "failed"
            ? "failed"
            : current.outcome === "partial" || next.outcome === "partial" || failedScopes.length > 0 || failedOperations.length > 0 || colorFetchFailures.length > 0
                ? "partial"
                : next.outcome === "skipped" && current.outcome === "skipped"
                    ? "skipped"
                    : "success";
        return {
            outcome,
            uploaded: current.uploaded + next.uploaded,
            downloaded: current.downloaded + next.downloaded,
            failedScopes,
            failedOperations,
            failedDetails,
            colorFetchFailures,
            cleanupPerformed: current.cleanupPerformed || next.cleanupPerformed
        };
    }

    getPendingOperations(): PendingSyncOperation[] {
        return this.outbox.list();
    }

    hasPendingOperation(task: DidaTask): boolean {
        return this.outbox.hasForTask(task);
    }

    private getPendingOperation(task: DidaTask): PendingSyncOperation | undefined {
        return this.outbox.findForTask(task);
    }

    hasPendingDelete(didaId: string): boolean {
        return this.outbox.hasDelete(didaId);
    }

    private isInboxProjectId(projectId: string | null | undefined): boolean {
        if (!projectId) return true;
        return projectId === "inbox" || projectId.startsWith("inbox");
    }

    private getUserTimeZone(): string {
        if (typeof this.plugin.getUserTimeZone === "function") return this.plugin.getUserTimeZone();
        try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        } catch (_error) {
            return "UTC";
        }
    }

    private cacheRemoteInboxProjectId(projectId: string | null | undefined): boolean {
        if (!projectId || projectId === "inbox" || !projectId.startsWith("inbox")) return false;
        if (this.plugin.settings.remoteInboxProjectId === projectId) return false;
        this.plugin.settings.remoteInboxProjectId = projectId;
        return true;
    }

    private normalizeRemoteProjectId(projectId: string | null | undefined): string {
        if (this.isInboxProjectId(projectId)) {
            this.cacheRemoteInboxProjectId(projectId || null);
            return "inbox";
        }
        return projectId as string;
    }

    private getCachedRemoteInboxProjectId(): string {
        const cached = typeof this.plugin.settings.remoteInboxProjectId === "string"
            ? this.plugin.settings.remoteInboxProjectId.trim()
            : "";
        return cached && cached !== "inbox" && cached.startsWith("inbox") ? cached : "inbox";
    }

    private addCachedProjectToMap(projectMap: Map<string, any>, item: any) {
        const rawId = typeof item?.id === "string" ? item.id.trim() : "";
        if (!rawId || item.isLocalOnly === true) return;
        const id = this.normalizeRemoteProjectId(rawId);
        const name = typeof item?.name === "string" ? item.name.trim() : "";
        const color = normalizeProjectColor(item?.color) || undefined;
        const existing = projectMap.get(id);
        if (!existing) {
            projectMap.set(id, {
                id,
                name: name || (id === "inbox" ? INBOX_PROJECT_NAME : rawId),
                color,
                closed: item?.closed === true || item?.isArchived === true,
                groupId: item?.groupId ?? null,
                viewMode: typeof item?.viewMode === "string" ? item.viewMode : undefined,
                permission: typeof item?.permission === "string" ? item.permission : undefined,
                kind: typeof item?.kind === "string" ? item.kind : undefined
            });
            return;
        }

        if (!existing.name && name) existing.name = name;
        if (existing.closed === undefined) existing.closed = item?.closed === true || item?.isArchived === true;
        if (!existing.viewMode && typeof item?.viewMode === "string") existing.viewMode = item.viewMode;
        if (!existing.permission && typeof item?.permission === "string") existing.permission = item.permission;
        if (!existing.kind && typeof item?.kind === "string") existing.kind = item.kind;

        const existingColor = normalizeProjectColor(existing.color);
        if (color && (!existingColor || (isDefaultProjectColor(existingColor) && !isDefaultProjectColor(color)))) {
            existing.color = color;
        }
    }

    /** /project 超时或失败时，用本地清单目录与旧清单缓存补全 projectMap，避免随后的 catalog 合并把已有颜色整批抹掉。 */
    private seedProjectMapFromCachedProjects(projectMap: Map<string, any>) {
        const catalog = typeof (this.plugin as any).getProjectCatalog === "function"
            ? (this.plugin as any).getProjectCatalog()
            : [];
        const cachedProjects = Array.isArray(this.plugin.settings.projects) ? this.plugin.settings.projects : [];
        (Array.isArray(catalog) ? catalog : []).forEach((entry: any) => this.addCachedProjectToMap(projectMap, entry));
        cachedProjects.forEach((entry: any) => this.addCachedProjectToMap(projectMap, entry));
        this.addCachedProjectToMap(projectMap, {
            id: "inbox",
            name: INBOX_PROJECT_NAME,
            closed: false,
            viewMode: "list",
            permission: "write",
            kind: "TASK"
        });
    }

    private clearPendingOperationsForNoteItems() {
        if (!Array.isArray(this.plugin.settings.pendingSyncOperations)) return 0;
        const before = this.plugin.settings.pendingSyncOperations.length;
        this.plugin.settings.pendingSyncOperations = this.plugin.settings.pendingSyncOperations.filter((operation: any) => {
            if (!operation) return false;
            const task = (this.plugin.settings.tasks || []).find((item: any) =>
                item.id === operation.localTaskId || (!!operation.didaId && item.didaId === operation.didaId)
            );
            return !(task && this.plugin.isNoteSyncTaskLike && this.plugin.isNoteSyncTaskLike(task));
        });
        return before - this.plugin.settings.pendingSyncOperations.length;
    }

    private async ensureRemoteInboxProjectId(): Promise<string> {
        const cached = this.plugin.settings.remoteInboxProjectId;
        if (cached && cached !== "inbox" && cached.startsWith("inbox")) return cached;

        const candidates = [
            ...(this.plugin.settings.projects || []),
            ...(this.plugin.settings.projectCatalog || []),
            ...(this.plugin.settings.tasks || [])
        ];
        for (const item of candidates) {
            const candidate = item as { id?: string; projectId?: string; projectName?: string; name?: string } | null | undefined;
            const id = typeof candidate?.projectId === "string" ? candidate.projectId : candidate?.id;
            const name = typeof candidate?.projectName === "string" ? candidate.projectName : candidate?.name;
            if (id && id !== "inbox" && id.startsWith("inbox") && (!name || name === INBOX_PROJECT_NAME || String(name).toLowerCase() === "inbox")) {
                this.plugin.settings.remoteInboxProjectId = id;
                await this.plugin.saveSettings();
                return id;
            }
        }

        const title = `DidaSync inbox probe ${Date.now()}`;
        const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl("/task"), {
            method: "POST",
            body: JSON.stringify({ title, content: "", desc: "" })
        } as any);
        if (!res.ok) throw new Error(this.plugin.t("error.inboxIdFromTask", { status: res.status }));
        const data = await this.readResponseJson<any>(res, {});
        const inboxId = typeof data.projectId === "string" ? data.projectId : "";
        if (!inboxId || inboxId === "inbox" || !inboxId.startsWith("inbox")) {
            throw new Error(this.plugin.t("error.inboxIdMissing"));
        }
        this.plugin.settings.remoteInboxProjectId = inboxId;
        await this.plugin.saveSettings();

        if (data.id) {
            try {
                await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(`/project/${inboxId}/task/${data.id}`), {
                    method: "DELETE"
                } as any);
            } catch (_error) { }
        }
        return inboxId;
    }

    private async resolveRemoteProjectId(projectId: string | null | undefined): Promise<string> {
        if (projectId === "local") throw new Error(this.plugin.t("error.localProjectNoRemote"));
        if (this.isInboxProjectId(projectId)) return this.ensureRemoteInboxProjectId();
        return projectId as string;
    }

    private getTaskIdentityKeys(task: DidaTask | null | undefined): string[] {
        if (!task) return [];
        return [task.id, task.didaId].filter((key): key is string => !!key);
    }

    private findTaskByAnyId(id: string | null | undefined): DidaTask | undefined {
        if (!id) return undefined;
        return (this.plugin.settings.tasks || []).find((task) => task.id === id || task.didaId === id);
    }

    private getTaskUploadDepth(task: DidaTask, seen: Set<string> = new Set()): number {
        const key = task.id || task.didaId;
        if (key) {
            if (seen.has(key)) return 0;
            seen.add(key);
        }
        const parent = this.findTaskByAnyId(task.parentId);
        if (!parent) return 0;
        return 1 + this.getTaskUploadDepth(parent, seen);
    }

    private sortTasksForUpload(tasks: DidaTask[]): DidaTask[] {
        return tasks
            .map((task, index) => ({ task, index, depth: this.getTaskUploadDepth(task) }))
            .sort((a, b) => a.depth - b.depth || a.index - b.index)
            .map((item) => item.task);
    }

    private sortPendingOperationsForFlush(operations: PendingSyncOperation[]): PendingSyncOperation[] {
        return operations
            .map((operation, index) => {
                const task = this.plugin.settings.tasks.find(item =>
                    item.id === operation.localTaskId || (!!operation.didaId && item.didaId === operation.didaId)
                );
                const depth = task && (operation.type === "upsert" || operation.type === "complete" || operation.type === "placement")
                    ? this.getTaskUploadDepth(task)
                    : 0;
                return { operation, index, depth };
            })
            .sort((a, b) => a.depth - b.depth || a.index - b.index)
            .map((item) => item.operation);
    }

    private normalizeChildrenParentId(parent: DidaTask) {
        if (!parent.id || !parent.didaId) return;
        for (const child of this.plugin.settings.tasks || []) {
            if (child.parentId === parent.id) child.parentId = parent.didaId;
        }
    }

    private assertNoParentCycle(task: DidaTask) {
        const seen = new Set<string>();
        let current: DidaTask | undefined = task;
        while (current) {
            const keys = this.getTaskIdentityKeys(current);
            if (keys.some(key => seen.has(key))) throw new Error(this.plugin.t("error.cyclicParent"));
            for (const key of keys) seen.add(key);
            current = this.findTaskByAnyId(current.parentId);
        }
    }

    private async resolveRemoteParentId(task: DidaTask, seen: Set<string> = new Set()): Promise<string | null | undefined> {
        this.assertNoParentCycle(task);
        if (task.parentId === undefined) return undefined;
        if (task.parentId === null || task.parentId === "") return null;

        const parent = this.findTaskByAnyId(task.parentId);
        if (!parent) return task.parentId;

        const taskKeys = new Set(this.getTaskIdentityKeys(task));
        if (this.getTaskIdentityKeys(parent).some(key => taskKeys.has(key))) {
            throw new Error(this.plugin.t("error.selfParent"));
        }

        const parentKey = parent.id || parent.didaId;
        if (parentKey) {
            if (seen.has(parentKey)) throw new Error(this.plugin.t("error.cyclicParent"));
            seen.add(parentKey);
        }

        if (!parent.didaId) {
            await this.createTaskInDidaList(parent, false);
        }
        if (!parent.didaId) throw new Error(this.plugin.t("error.parentNotSynced"));

        if (task.parentId !== parent.didaId) {
            task.parentId = parent.didaId;
            this.normalizeChildrenParentId(parent);
            await this.plugin.saveSettings();
        }
        return parent.didaId;
    }

    private encodeParentIdForTaskUpdate(parentId: string | null): string {
        return parentId === null ? "" : parentId;
    }

    async queueOperation(task: DidaTask, type: PendingSyncOperationType, payload?: PendingSyncOperation["payload"]) {
        const operations = this.getPendingOperations();
        if (this.plugin.isNoteSyncTaskLike && this.plugin.isNoteSyncTaskLike(task)) {
            const remaining = operations.filter(operation =>
                operation.localTaskId !== task.id && (!task.didaId || operation.didaId !== task.didaId)
            );
            if (remaining.length !== operations.length) {
                this.plugin.settings.pendingSyncOperations = remaining;
                await this.plugin.saveSettings();
            }
            return;
        }
        await this.outbox.enqueue(task, type, payload);
    }

    async clearOperation(task: DidaTask) {
        const current = this.getPendingOperations();
        const remaining = current.filter(operation =>
            operation.localTaskId !== task.id && (!task.didaId || operation.didaId !== task.didaId)
        );
        if (remaining.length === current.length) return;
        this.plugin.settings.pendingSyncOperations = remaining;
        if (!remaining.some((operation) => operation.localTaskId === task.id && operation.type === "placement")) {
            task.syncPlacementPending = false;
            task.syncPlacementError = undefined;
        }
        await this.plugin.saveSettings();
    }

    /** 失败明细里的“重试”按钮用：重置失败记录，让下一轮同步重新发送。 */
    async retryFailedOperations(): Promise<number> {
        return this.outbox.resetFailures();
    }

    async markOperationFailed(task: DidaTask, error: any) {
        const operation = this.outbox.findForTask(task);
        if (operation) await this.outbox.markFailed(operation, error);
    }

    async flushPendingOperations(): Promise<{ uploaded: number; failed: string[]; failures: SyncFailureDetail[] }> {
        let uploaded = 0;
        const failed: string[] = [];
        const failures: SyncFailureDetail[] = [];
        for (const operation of this.sortPendingOperationsForFlush([...this.getPendingOperations()])) {
            if (!this.getPendingOperations().some(item => item === operation)) continue;
            const task = this.plugin.settings.tasks.find(item =>
                item.id === operation.localTaskId || (!!operation.didaId && item.didaId === operation.didaId)
            );
            if (!this.outbox.isDue(operation)) {
                const reason = operation.lastError || (operation.state === "permanent_failure" ? this.plugin.t("sync.retryStopped") : this.plugin.t("sync.retryWaiting"));
                failed.push(reason);
                failures.push({
                    localTaskId: operation.localTaskId,
                    didaId: operation.didaId || task?.didaId,
                    title: task?.title,
                    projectName: task?.projectName,
                    operation: operation.type,
                    reason,
                    attempts: operation.attempts
                });
                continue;
            }
            try {
                await this.remoteCommandExecutor.execute(operation, async () => {
                    if (task && this.plugin.isNoteSyncTaskLike && this.plugin.isNoteSyncTaskLike(task)) return;
                    if (operation.type === "delete") {
                        if (operation.didaId) await this.deleteTaskInDidaList(operation.didaId, operation.projectId || "inbox", false);
                    } else if (operation.type === "placement") {
                        if (task) await this.flushPlacementOperation(task, operation);
                    } else if (task) {
                        if (!task.didaId) await this.createTaskInDidaList(task, false);
                        else if (operation.type === "complete") await this.toggleTaskInDidaList(task, false);
                        else await this.updateTaskInDidaList(task, false);
                    }
                });
                uploaded++;
            } catch (error: any) {
                const reason = operation.lastError || this.plugin.t("sync.unknownUploadError");
                failed.push(reason);
                failures.push({
                    localTaskId: operation.localTaskId,
                    didaId: operation.didaId || task?.didaId,
                    title: task?.title || (typeof operation.payload === "object" && operation.payload && "title" in operation.payload
                        ? String((operation.payload as any).title || "")
                        : ""),
                    projectName: task?.projectName,
                    operation: operation.type || "upsert",
                    reason,
                    attempts: operation.attempts
                });
                await this.plugin.saveSettings();
            }
        }
        return { uploaded, failed, failures };
    }

    private getPlacementPayload(operation: PendingSyncOperation): PendingPlacementOperationPayload {
        const payload = operation.payload;
        if (!payload || typeof payload !== "object" || !("fromProjectId" in payload) || !("toProjectId" in payload)) {
            throw new Error(this.plugin.t("error.placementPayloadMissing"));
        }
        return payload as PendingPlacementOperationPayload;
    }

    private async removeOperation(operation: PendingSyncOperation) {
        await this.outbox.remove(operation);
    }

    private async updatePlacementState(task: DidaTask, pending: boolean, error?: string) {
        task.syncPlacementPending = pending;
        task.syncPlacementError = error;
        await this.plugin.saveSettings();
        this.plugin.refreshTaskView();
    }

    private restorePlacementLocally(task: DidaTask, payload: PendingPlacementOperationPayload) {
        const fromProjectId = payload.fromProjectId || "inbox";
        const display = typeof this.plugin.getProjectDisplayInfo === "function"
            ? this.plugin.getProjectDisplayInfo(fromProjectId, payload.fromProjectName)
            : { id: fromProjectId, name: payload.fromProjectName || fromProjectId } as ReturnType<DidaSyncPlugin["getProjectDisplayInfo"]>;
        task.projectId = display.id;
        task.projectName = display.name;
        task.projectColor = display.color;
        task.projectClosed = display.closed;
        task.projectViewMode = display.viewMode;
        task.projectKind = display.kind;
        task.projectPermission = display.permission;
        task.parentId = payload.fromParentId ?? null;
        task.updatedAt = new Date().toISOString();
    }

    private async rollbackPlacementMove(task: DidaTask, payload: PendingPlacementOperationPayload): Promise<boolean> {
        if (!task.didaId || payload.fromProjectId === payload.toProjectId) return true;
        try {
            const remoteFromProjectId = await this.resolveRemoteProjectId(payload.toProjectId);
            const remoteToProjectId = await this.resolveRemoteProjectId(payload.fromProjectId);
            await this.plugin.apiClient.moveTask(remoteFromProjectId, remoteToProjectId, task.didaId);
            return true;
        } catch (_error) {
            return false;
        }
    }

    private async flushPlacementOperation(task: DidaTask, operation: PendingSyncOperation) {
        if (!task.didaId) {
            await this.updatePlacementState(task, true);
            await this.createTaskInDidaList(task, false, false);
            if (!task.didaId) throw new Error(this.plugin.t("error.taskMissingRemoteId"));
        }

        const payload = this.getPlacementPayload(operation);
        const fromProjectId = payload.fromProjectId || "inbox";
        const toProjectId = payload.toProjectId || task.projectId || "inbox";
        const fromParentId = payload.fromParentId ?? null;
        const toParentId = await this.resolvePlacementRemoteParentId(task, payload);
        const movedAcrossProjects = fromProjectId !== toProjectId;
        const changedParent = fromParentId !== toParentId;
        let moved = false;

        await this.updatePlacementState(task, true);

        try {
            if (movedAcrossProjects) {
                const remoteFromProjectId = await this.resolveRemoteProjectId(fromProjectId);
                const remoteToProjectId = await this.resolveRemoteProjectId(toProjectId);
                await this.plugin.apiClient.moveTask(remoteFromProjectId, remoteToProjectId, task.didaId);
                moved = true;
            }
            if (changedParent) {
                task.parentId = toParentId;
                await this.updateTaskInDidaList(task, false, false);
            }
            await this.removeOperation(operation);
            await this.updatePlacementState(task, false);
        } catch (error: any) {
            const message = error?.message || String(error);
            if (!moved) {
                task.syncPlacementPending = true;
                task.syncPlacementError = message;
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
                throw error;
            }

            const rolledBack = await this.rollbackPlacementMove(task, payload);
            if (rolledBack) {
                this.restorePlacementLocally(task, payload);
                await this.removeOperation(operation);
                await this.updatePlacementState(task, false, message);
                throw error;
            }

            payload.fromProjectId = toProjectId;
            payload.fromProjectName = payload.toProjectName;
            payload.fromParentId = null;
            operation.payload = payload;
            task.syncPlacementPending = true;
            task.syncPlacementError = message;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
            throw error;
        }
    }

    private async resolvePlacementRemoteParentId(task: DidaTask, payload: PendingPlacementOperationPayload): Promise<string | null> {
        if (payload.toParentId === null || payload.toParentId === undefined || payload.toParentId === "") {
            task.parentId = null;
            return null;
        }
        const parent = this.findTaskByAnyId(payload.parentTaskId)
            || this.findTaskByAnyId(payload.parentDidaId)
            || this.findTaskByAnyId(payload.toParentId);
        if (!parent) {
            task.parentId = payload.toParentId;
            return payload.toParentId;
        }
        if (!parent.didaId) await this.createTaskInDidaList(parent, false);
        if (!parent.didaId) throw new Error(this.plugin.t("error.parentNotSyncedPlacement"));
        task.parentId = parent.didaId;
        payload.toParentId = parent.didaId;
        payload.parentTaskId = parent.id;
        payload.parentDidaId = parent.didaId;
        return parent.didaId;
    }

    async syncToDidaList(): Promise<SyncResult> {
        const result: SyncResult = { outcome: "success", uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
        if (this.plugin.settings.accessToken) {
            try {
                this.plugin.updateStatusBar(this.plugin.t("status.syncing"));
                for (const task of this.sortTasksForUpload(this.plugin.settings.tasks || [])) {
                    if (this.plugin.isTaskListItem && !this.plugin.isTaskListItem(task)) continue;
                    if (!task.didaId && !this.hasPendingOperation(task)) await this.queueOperation(task, "upsert");
                }
                const flushed = await this.flushPendingOperations();
                result.uploaded = flushed.uploaded;
                result.failedOperations = flushed.failed;
                result.failedDetails = flushed.failures;
                result.outcome = flushed.failed.length > 0 ? (flushed.uploaded > 0 ? "partial" : "failed") : "success";
                this.plugin.updateStatusBar(result.outcome === "success" ? this.plugin.t("status.connected") : result.outcome === "partial" ? this.plugin.t("status.partialFailure") : this.plugin.t("notice.syncFailedShort"));
            } catch (e) {
                result.outcome = "failed";
                result.failedOperations.push(e instanceof Error ? e.message : String(e));
                this.plugin.updateStatusBar(this.plugin.t("notice.syncFailedShort"));
            }
        } else {
            new Notice(this.plugin.t("error.oauthRequired"));
            result.outcome = "failed";
            result.failedOperations.push(this.plugin.t("sync.unauthenticated"));
        }
        return result;
    }

    async syncNewTasksToDidaList(): Promise<SyncResult> {
        const result: SyncResult = { outcome: "success", uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
        for (const task of this.sortTasksForUpload(this.plugin.settings.tasks || [])) {
            if (this.plugin.isTaskListItem && !this.plugin.isTaskListItem(task)) continue;
            if (!task.didaId && !this.hasPendingOperation(task)) await this.queueOperation(task, "upsert");
        }
        const flushed = await this.flushPendingOperations();
        result.uploaded = flushed.uploaded;
        result.failedOperations = flushed.failed;
        result.failedDetails = flushed.failures;
        if (flushed.failed.length > 0) result.outcome = flushed.uploaded > 0 ? "partial" : "failed";
        return result;
    }

    async runBidirectionalSync(): Promise<SyncResult> {
        const skipped = this.emptySyncResult("skipped");
        if (!this.plugin.settings.accessToken || this.plugin.isReverseUpdating) return skipped;
        if (this.unifiedSyncEngine) {
            return this.unifiedSyncEngine.run({ source: "manual", scope: "tasks" });
        }
        const wasRunning = this.syncRunCoordinator.isRunning;
        const result = this.syncRunCoordinator.run();
        if (wasRunning) {
            this.plugin.updateStatusBar(this.plugin.t("status.queuedAgain"));
        }
        return result;
    }

    async runTaskScope(context: SyncRunContext): Promise<SyncResult> {
        return this.runSingleBidirectionalSync(context);
    }

    private async runSingleBidirectionalSync(context: SyncRunContext): Promise<SyncResult> {
        const failed = this.emptySyncResult("failed");
        try {
            context.setPhase("fetching", this.plugin.t("phase.fetchingSnapshot"));
            this.plugin.updateStatusBar(this.plugin.t("status.pulling"));
            const download = await this.syncFromDidaList(true);
            context.setPhase("planning", this.plugin.t("phase.planning"));
            context.setPhase("uploading", this.plugin.t("phase.executingQueue"));
            this.plugin.updateStatusBar(this.plugin.t("status.uploading"));
            const upload = await this.syncNewTasksToDidaList();
            const failedOperations = [...upload.failedOperations, ...download.failedOperations];
            const failedDetails = [...(upload.failedDetails || []), ...(download.failedDetails || [])];
            const failedScopes = [...download.failedScopes];
            const colorFetchFailures = [...(download.colorFetchFailures || [])];
            const outcome = download.outcome === "failed"
                ? "failed"
                : failedOperations.length > 0 || download.outcome === "partial" || colorFetchFailures.length > 0
                    ? "partial"
                    : "success";
            const result: SyncResult = {
                outcome,
                uploaded: upload.uploaded,
                downloaded: download.downloaded,
                failedScopes,
                failedOperations,
                failedDetails,
                colorFetchFailures,
                cleanupPerformed: download.cleanupPerformed
            };
            context.setPhase(
                outcome === "failed" ? "failed" : "completed",
                outcome === "success" ? this.plugin.t("status.syncDone") : outcome === "partial" ? this.plugin.t("status.partialFailure") : this.plugin.t("notice.syncFailedShort")
            );
            this.plugin.updateStatusBar(outcome === "success" ? this.plugin.t("status.connected") : outcome === "partial" ? this.plugin.t("status.partialFailure") : this.plugin.t("notice.syncFailedShort"));
            return result;
        } catch (error: any) {
            const message = error?.message || String(error);
            context.setPhase("failed", message);
            this.plugin.updateStatusBar(this.plugin.t("notice.syncFailedShort"));
            return { ...failed, failedOperations: [message] };
        }
    }

    private addColorFetchFailure(result: SyncResult, target: ColorFetchFailure["target"], endpoint: string, reason: string): void {
        const normalizedReason = (reason || "").trim() || this.plugin.t("error.snapshotFetchFailed");
        result.colorFetchFailures = [...(result.colorFetchFailures || []), { target, endpoint, reason: normalizedReason }];
    }

    /** 读取清单 / 标签列表接口；非 2xx 或非法 JSON 都把具体状态与响应内容作为原因返回。 */
    private async fetchColorList(path: string): Promise<{ list: any[] | null; reason: string }> {
        const response = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(path));
        if (!response.ok) {
            return {
                list: null,
                reason: `HTTP ${response.status}${await this.describeErrorResponse(response)}`
            };
        }
        try {
            const payload = await response.json();
            if (Array.isArray(payload)) return { list: payload, reason: "" };
            return {
                list: null,
                reason: this.plugin.t("error.snapshotInvalidResponse", { status: response.status })
            };
        } catch (error: any) {
            return { list: null, reason: error?.message || String(error) };
        }
    }

    async syncFromDidaList(lockHeld: boolean = false): Promise<SyncResult> {
        const result: SyncResult = { outcome: "success", uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
        if (!this.plugin.settings.accessToken) {
            new Notice(this.plugin.t("error.oauthRequired"));
            return { ...result, outcome: "failed", failedScopes: ["authentication"] };
        }
        if (this.plugin.isReverseUpdating || (!lockHeld && this.isSyncing)) return { ...result, outcome: "skipped" };
        if (!lockHeld) this.isSyncing = true;
        const batchPlugin = this.plugin as any;
        batchPlugin.beginTaskStoreBatch?.();
        try {
            this.plugin.updateStatusBar(this.plugin.t("status.syncing"));
            const tasks: any[] = [];
            let projectListSucceeded = false;
            let inboxSucceeded = false;
            const successfulProjects = new Set<string>();
            const expectedProjects = new Set<string>();
            let updatedCount = 0;
            const projectMap = new Map<string, any>();
            let projectFailureReason = "";
            try {
                const projectFetch = await this.fetchColorList("/project");
                if (projectFetch.list) {
                    const list = projectFetch.list;
                    projectListSucceeded = true;
                    const previousRemoteInboxProjectId = this.plugin.settings.remoteInboxProjectId || "";
                    list.forEach(p => {
                        const localProjectId = this.normalizeRemoteProjectId(p.id);
                        if (!this.plugin.isNoteProjectLike(p)) expectedProjects.add(localProjectId);
                        projectMap.set(localProjectId, {
                            id: localProjectId,
                            name: p.name,
                            color: p.color,
                            closed: p.closed,
                            groupId: p.groupId,
                            viewMode: p.viewMode,
                            permission: p.permission,
                            kind: p.kind
                        });
                    });
                    if ((this.plugin.settings.remoteInboxProjectId || "") !== previousRemoteInboxProjectId) await this.plugin.saveSettings();
                    if (!projectMap.has("inbox")) {
                        projectMap.set("inbox", {
                            id: "inbox",
                            name: INBOX_PROJECT_NAME,
                            closed: false,
                            groupId: null,
                            viewMode: "list",
                            permission: "write",
                            kind: "TASK"
                        });
                    }
                    if (this.plugin.mergeRemoteProjectsIntoCatalog(projectMap)) {
                        await this.plugin.saveSettings();
                    }
                    const taskProjects = list.filter(project => !this.plugin.isNoteProjectLike(project));
                    const projectSnapshot = await this.remoteSnapshotLoader.fetchProjects(
                        taskProjects,
                        projectMap,
                        projectId => this.normalizeRemoteProjectId(projectId)
                    );
                    tasks.push(...projectSnapshot.tasks);
                    projectSnapshot.successfulProjectIds.forEach(projectId => successfulProjects.add(projectId));
                    result.failedScopes.push(...projectSnapshot.failures);
                } else {
                    projectFailureReason = projectFetch.reason;
                }
            } catch (e: any) {
                projectFailureReason = e?.message || String(e);
            }
            if (!projectListSucceeded) {
                // /project 偶发超时不能把本地已知的远端清单目录抹掉；先用 catalog/projects 缓存补齐，
                // 后面的收集箱颜色补抓只会向这个 map 里追加或更新，不会触发全量目录重建丢数据。
                this.seedProjectMapFromCachedProjects(projectMap);
                result.failedScopes.push("projects");
                this.addColorFetchFailure(result, "projects", "/project", projectFailureReason);
            }

            let tagFailureReason = "";
            try {
                const tagFetch = await this.fetchColorList("/tag");
                if (tagFetch.list) {
                    if (typeof this.plugin.mergeRemoteTagsIntoSettings === "function"
                        && this.plugin.mergeRemoteTagsIntoSettings(tagFetch.list)) {
                        await this.plugin.saveSettings();
                    }
                } else {
                    tagFailureReason = tagFetch.reason;
                }
            } catch (e: any) {
                tagFailureReason = e?.message || String(e);
            }
            if (tagFailureReason) this.addColorFetchFailure(result, "tags", "/tag", tagFailureReason);

            try {
                const remoteInboxProjectId = this.getCachedRemoteInboxProjectId();
                const inboxSnapshot = await this.remoteSnapshotLoader.fetchInbox(
                    remoteInboxProjectId,
                    projectMap.get("inbox"),
                    projectId => this.normalizeRemoteProjectId(projectId),
                    projectId => this.isInboxProjectId(projectId)
                );
                inboxSucceeded = inboxSnapshot.succeeded;
                let inboxMetadataChanged = false;
                if (this.cacheRemoteInboxProjectId(inboxSnapshot.discoveredInboxProjectId)) {
                    inboxMetadataChanged = true;
                }
                if (inboxSnapshot.project) {
                    const existingInbox = projectMap.get("inbox") || {};
                    const mergedInbox: any = {
                        ...existingInbox,
                        ...inboxSnapshot.project,
                        id: "inbox",
                        name: existingInbox.name || inboxSnapshot.project.name || INBOX_PROJECT_NAME
                    };
                    // 收集箱颜色只来自设置里的手动颜色（开放 API 不提供），云端返回的颜色一律忽略
                    delete mergedInbox.color;
                    projectMap.set("inbox", mergedInbox);
                    if (this.plugin.mergeRemoteProjectsIntoCatalog(projectMap)) {
                        inboxMetadataChanged = true;
                    }
                }
                if (inboxMetadataChanged) await this.plugin.saveSettings();
                const ids = new Set(tasks.map(task => task.id));
                tasks.push(...inboxSnapshot.tasks.filter(task => !ids.has(task.id)));
                if (inboxSnapshot.failure) result.failedScopes.push(inboxSnapshot.failure);
            } catch (e) { }

            const hasAnySuccessfulScope = inboxSucceeded || successfulProjects.size > 0;
            if (!hasAnySuccessfulScope) {
                throw new Error(this.plugin.t("error.remotePullFailed"));
            }

            if (tasks.length > 0) {
                for (const remote of tasks) {
                    const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === remote.id);
                    if (idx === -1) {
                        if (this.hasPendingDelete(remote.id)) continue;
                        const proj = projectMap.get(remote.projectId) || { id: remote.projectId, name: remote.projectName || this.plugin.t("sync.unknownProject") };
                        const localCopyIndex = this.findLocalRepeatTaskCopyIndex(remote);
                        if (localCopyIndex === -1) {
                            await this.createTaskFromDida(remote, proj);
                        } else {
                            await this.mergeRemoteRepeatTaskIntoLocalCopy(localCopyIndex, remote, proj);
                        }
                        updatedCount++;
                    } else {
                        const local = this.plugin.settings.tasks[idx];
                        const remoteKind = typeof remote.kind === "string" ? remote.kind.trim().toUpperCase() : "";
                        const pendingOperation = this.getPendingOperation(local);
                        if (pendingOperation && remoteKind !== "NOTE") {
                            const decision = resolvePendingTaskConflict(pendingOperation, remote);
                            if (decision === "local") continue;
                            if (decision === "unresolvable") {
                                const reason = this.plugin.t("sync.conflictTimestampsUncomparable");
                                await this.outbox.block(pendingOperation, reason);
                                result.failedScopes.push(`conflict:${remote.id}`);
                                result.failedDetails = [...(result.failedDetails || []), {
                                    localTaskId: local.id,
                                    didaId: local.didaId,
                                    title: local.title,
                                    projectName: local.projectName,
                                    operation: pendingOperation.type,
                                    reason,
                                    attempts: pendingOperation.attempts
                                }];
                                continue;
                            }
                            await this.removeOperation(pendingOperation);
                        }
                        let changed = false;
                        if (remote.title && remote.title !== local.title) {
                            const oldTitle = local.title;
                            local.title = remote.title;
                            changed = true;
                            if (local.didaId) {
                                this.projectionQueue.enqueueTask(local.didaId, local.linkPath, { oldTitle, title: remote.title });
                            }
                        }
                        if (remote.kind === "CHECKLIST") {
                            if (remote.desc !== undefined && remote.desc !== local.desc) {
                                local.desc = remote.desc || "";
                                changed = true;
                            }
                            if (remote.content !== local.content) {
                                local.content = remote.content || "";
                                changed = true;
                            }
                        } else {
                            if (remote.content !== undefined && remote.content !== local.content) {
                                local.content = remote.content || "";
                                changed = true;
                            }
                            if (remote.desc !== undefined && remote.desc !== local.desc) {
                                local.desc = remote.desc || "";
                                changed = true;
                            }
                        }
                        const mergedSchedule = mergeRemoteTaskSchedule(local, remote);
                        if (mergedSchedule.dueDate !== local.dueDate) {
                            const oldDue = local.dueDate;
                            local.dueDate = mergedSchedule.dueDate;
                            changed = true;
                            if (local.didaId) {
                                this.projectionQueue.enqueueTask(local.didaId, local.linkPath, { oldDue, dueDate: mergedSchedule.dueDate });
                            }
                        }
                        if (mergedSchedule.startDate !== local.startDate) {
                            local.startDate = mergedSchedule.startDate;
                            changed = true;
                        }
                        if (remote.timeZone !== undefined && remote.timeZone !== local.timeZone) {
                            local.timeZone = remote.timeZone;
                            changed = true;
                        }
                        if (remote.etag !== undefined && remote.etag !== local.etag) {
                            local.etag = remote.etag;
                            changed = true;
                        }
                        if (remote.modifiedTime !== undefined && remote.modifiedTime !== local.modifiedTime) {
                            local.modifiedTime = remote.modifiedTime;
                            changed = true;
                        }
                        if (remote.isAllDay !== undefined && remote.isAllDay !== local.isAllDay) {
                            local.isAllDay = remote.isAllDay;
                            changed = true;
                        }
                        if (remote.kind !== undefined && remote.kind !== local.kind) {
                            local.kind = remote.kind;
                            changed = true;
                        }
                        if (remote.reminders !== undefined && JSON.stringify(remote.reminders) !== JSON.stringify(local.reminders)) {
                            local.reminders = remote.reminders;
                            changed = true;
                        }
                        if (remote.tags !== undefined && JSON.stringify(remote.tags) !== JSON.stringify(local.tags)) {
                            local.tags = Array.isArray(remote.tags) ? remote.tags.slice() : [];
                            changed = true;
                        }
                        if (remote.repeatFlag !== undefined && remote.repeatFlag !== local.repeatFlag) {
                            local.repeatFlag = remote.repeatFlag;
                            changed = true;
                        }
                        if (remote.priority !== undefined && remote.priority !== local.priority) {
                            local.priority = remote.priority;
                            changed = true;
                            if (local.didaId) {
                                this.projectionQueue.enqueueTask(local.didaId, local.linkPath, { refreshSchedule: true });
                            }
                        }
                        const remoteSortOrder = normalizeRemoteSortOrder(remote.sortOrder);
                        if (remoteSortOrder !== undefined && remoteSortOrder !== local.sortOrder) {
                            local.sortOrder = remoteSortOrder;
                            changed = true;
                        }
                        const localWasActive = (local.status ?? DIDA_TASK_STATUS_NORMAL) === DIDA_TASK_STATUS_NORMAL && !local.abandoned;
                        if (remote.status !== undefined) {
                            if (remote.status !== local.status) {
                                local.status = remote.status;
                                changed = true;
                            }
                            const remoteAbandoned = remote.status === DIDA_TASK_STATUS_ABANDONED;
                            if (remoteAbandoned !== !!local.abandoned) {
                                local.abandoned = remoteAbandoned;
                                changed = true;
                            }
                        }
                        if (remote.status === DIDA_TASK_STATUS_COMPLETED) {
                            const completed = normalizeRemoteCompletedTime(remote.completedTime);
                            const previousCompletedTime = local.completedTime || null;
                            if (completed) local.completedTime = completed;
                            else ensureTaskCompletedTime(local);
                            if ((local.completedTime || null) !== previousCompletedTime) changed = true;
                            if (localWasActive) {
                                try {
                                    (this.plugin as any).notifyRemoteTaskCompleted?.(local, completed);
                                } catch (e) { }
                            }
                        } else if (local.completedTime) {
                            local.completedTime = null;
                            changed = true;
                        }
                        if (remote.status === DIDA_TASK_STATUS_NORMAL && !localWasActive) {
                            try {
                                (this.plugin as any).emitTaskUncompletedEvent?.(local);
                            } catch (e) { }
                        }
                        if (remote.projectId !== undefined && remote.projectId !== local.projectId) {
                            local.projectId = remote.projectId;
                            changed = true;
                        }
                        if (remote.projectName !== undefined && remote.projectName !== local.projectName) {
                            local.projectName = remote.projectName;
                            changed = true;
                        }
                        if (remote.projectColor !== undefined && remote.projectColor !== local.projectColor) {
                            local.projectColor = remote.projectColor;
                            changed = true;
                        }
                        if (remote.projectClosed !== undefined && remote.projectClosed !== local.projectClosed) {
                            local.projectClosed = remote.projectClosed;
                            changed = true;
                        }
                        if (remote.projectViewMode !== undefined && remote.projectViewMode !== local.projectViewMode) {
                            local.projectViewMode = remote.projectViewMode;
                            changed = true;
                        }
                        if (remote.projectKind !== undefined && remote.projectKind !== local.projectKind) {
                            local.projectKind = remote.projectKind;
                            changed = true;
                        }
                        if (remote.projectPermission !== undefined && remote.projectPermission !== local.projectPermission) {
                            local.projectPermission = remote.projectPermission;
                            changed = true;
                        }
                        if (remote.items !== undefined && JSON.stringify(remote.items) !== JSON.stringify(local.items)) {
                            const mappedItems = remote.items.map((item: any) => {
                                const completedTime = normalizeRemoteCompletedTime(item.completedTime);
                                return completedTime ? { ...item, completedTime } : item;
                            });
                            local.items = mappedItems;
                            changed = true;
                        }
                        if (remote.parentId !== undefined && remote.parentId !== local.parentId) {
                            local.parentId = remote.parentId;
                            changed = true;
                        }
                        if (changed) {
                            local.updatedAt = new Date().toISOString();
                            if (remote.etag) local.etag = remote.etag;
                            await this.plugin.saveSettings();
                            updatedCount++;
                        }
                    }
                }
            }

            const clearedNotePendingCount = this.clearPendingOperationsForNoteItems();
            if (clearedNotePendingCount > 0) await this.plugin.saveSettings();
            await this.flushPendingProjections();

            const fullSnapshot = projectListSucceeded
                && inboxSucceeded
                && Array.from(expectedProjects).every(projectId => successfulProjects.has(projectId));
            if (lockHeld) this.syncRunCoordinator.setPhase("reconciling", this.plugin.t("phase.reconciling"));
            if (fullSnapshot) this._refreshReverseCompletionSeenMeta(tasks);
            const deletedCount = 0;
            let extraCount = 0;
            let missingTaskVerificationSucceeded = fullSnapshot;
            if (fullSnapshot) {
                try {
                    extraCount = await this.markExtraTasksAsCompleted(tasks);
                } catch (_error) {
                    missingTaskVerificationSucceeded = false;
                    result.failedScopes.push("completed-tasks");
                }
            }
            const nativeCount = missingTaskVerificationSucceeded ? await this.markCompletedNativeTasksWithLinks(tasks) : 0;
            result.cleanupPerformed = missingTaskVerificationSucceeded;
            if (updatedCount > 0 || clearedNotePendingCount > 0 || deletedCount > 0 || extraCount > 0 || nativeCount > 0) {
                this.plugin.refreshTaskView();
            }
            result.downloaded += updatedCount;
            if (result.failedScopes.length > 0 || (result.colorFetchFailures?.length || 0) > 0) {
                result.outcome = "partial";
                this.plugin.updateStatusBar(this.plugin.t("status.partialFailure"));
            } else {
                this.plugin.updateStatusBar(this.plugin.t("status.connected"));
            }
            if (fullSnapshot) this._scheduleSyncConsistencyFollowUp();
        } catch (e: any) {
            result.outcome = "failed";
            result.failedScopes.push(e?.message || String(e));
            this.plugin.updateStatusBar(this.plugin.t("notice.syncFailedShort"));
        } finally {
            if (!lockHeld) this.isSyncing = false;
            batchPlugin.endTaskStoreBatch?.();
        }
        return result;
    }

    async syncDeletedTasks(tasks: any[]) {
        const remoteIds = new Set(tasks.map(t => t.id));
        const toDelete = this.plugin.settings.tasks.filter(t => t.didaId && !this.hasPendingOperation(t) && !this.plugin.isNoteSyncTaskLike(t)).filter(t => {
            if (remoteIds.has(t.didaId as string)) return false;
            // 放弃的任务不会出现在活动任务列表里，不能当作远端已删除。
            if (isTaskAbandoned(t)) return false;
            if (t.status === 2) {
                if (t.items && Array.isArray(t.items) && t.items.length > 0) return false;
                if (this.plugin.settings.tasks.some(x => x.parentId === t.didaId)) return false;
                return false;
            }
            if (t.updatedAt) {
                const updated = new Date(t.updatedAt);
                if ((Date.now() - updated.getTime()) / 3600000 < 24) return false;
            }
            return true;
        });
        if (toDelete.length === 0) return 0;
        let count = 0;
        for (const task of toDelete) {
            try {
                const idx = this.plugin.settings.tasks.findIndex(t => t.didaId === task.didaId);
                if (idx !== -1) {
                    this.plugin.archiveDeletedTask?.(task, "remote");
                    this.plugin.settings.tasks.splice(idx, 1);
                    count++;
                }
            } catch (e) { }
        }
        if (count > 0) await this.plugin.saveSettings();
        return count;
    }

    async markExtraTasksAsCompleted(tasks: any[]) {
        const count = await reconcileMissingRemoteTasks({
            localTasks: this.plugin.settings.tasks,
            activeRemoteTasks: tasks,
            hasPendingOperation: task => this.hasPendingOperation(task),
            isNoteTask: task => this.plugin.isNoteSyncTaskLike(task),
            getMeta: didaId => this._getReverseCompletionMeta(didaId),
            fetchCompletedTasks: async query => {
                const completedTasks = await this.plugin.apiClient.getCompletedTasks(query);
                if (!Array.isArray(completedTasks)) throw new Error(this.plugin.t("error.completedTasksInvalid"));
                return completedTasks;
            },
            verifyTask: task => this._verifySingleDidaTaskStatus(task.projectId, task.didaId as string) as Promise<RemoteTaskVerification>,
            verifyBudget: { value: REVERSE_COMPLETION_MAX_VERIFY_PER_SYNC },
            onRemoteCompleted: (task, completedTime) => {
                try {
                    (this.plugin as any).notifyRemoteTaskCompleted?.(task, completedTime);
                } catch (e) { }
            },
            translate: (key, params) => this.plugin.t(key, params)
        });
        if (count > 0) await this.plugin.saveSettings();
        return count;
    }

    async markCompletedNativeTasksWithLinks(tasks: any[]) {
        if (!Array.isArray(tasks)) return 0;
        const remoteIds = new Set(tasks.map(t => t.id));
        const noteSyncDidaIds = new Set(
            this.plugin.settings.tasks
                .filter((task) => this.plugin.isNoteSyncTaskLike(task))
                .map((task) => task.didaId)
                .filter((id): id is string => typeof id === "string" && id.length > 0)
        );
        let count = 0;
        try {
            for (const file of this.plugin.app.vault.getMarkdownFiles()) {
                try {
                    const content = await this.plugin.app.vault.read(file);
                    const nativeTasks = this.plugin.nativeTaskSyncManager.detectNativeTasks(content, file.path).filter(t => {
                        if (!t.hasLink || !t.didaId || remoteIds.has(t.didaId) || noteSyncDidaIds.has(t.didaId)) return false;
                        const local = this.plugin.settings.tasks.find(task => task.didaId === t.didaId);
                        return local?.remoteDeleted === true || local?.status === 2;
                    });
                    if (nativeTasks.length > 0) {
                        const lines = content.split("\n");
                        let fileChanged = false;
                        for (const nativeTask of nativeTasks) {
                            const lineNumber = nativeTask.lineNumber;
                            if (lineNumber < lines.length) {
                                const line = lines[lineNumber];
                                const local = this.plugin.settings.tasks.find(task => task.didaId === nativeTask.didaId);
                                const replaced = local?.remoteDeleted
                                    ? formatTaskLine(line, { didaId: null, disconnected: true }, this.plugin.t("common.untitledTask"))
                                    : formatTaskLine(line, { checkbox: "x" }, this.plugin.t("common.untitledTask"));
                                if (replaced !== line) {
                                    lines[lineNumber] = replaced;
                                    count++;
                                    fileChanged = true;
                                }
                            }
                        }
                        if (fileChanged) {
                            const newContent = lines.join("\n");
                            await this.plugin.app.vault.modify(file, newContent);
                        }
                    }
                } catch (e) { }
            }
        } catch (e) { }
        const remoteDeletedTasks = this.plugin.settings.tasks.filter(task => task.remoteDeleted && task.didaId);
        const deletedIds = new Set(remoteDeletedTasks.map(task => task.didaId as string));
        if (deletedIds.size > 0) {
            // 官方 API 没有回收站，云端已删除的任务保存到本地“已删除”视图后再移出活动列表。
            for (const task of remoteDeletedTasks) {
                this.plugin.archiveDeletedTask?.(task, "remote");
            }
            try {
                console.info("[DidaSync] archived remote-deleted tasks", remoteDeletedTasks.map(task => task.didaId));
            } catch (e) { }
            this.plugin.settings.tasks = this.plugin.settings.tasks.filter(task => !task.didaId || !deletedIds.has(task.didaId));
            for (const id of deletedIds) {
                delete this.plugin.settings.reverseCompletionMeta?.[id];
                delete this.plugin.settings.syncConsistencyMeta?.[id];
            }
            await this.plugin.saveSettings();
        }
        return count;
    }

    async deleteTaskInBackground(taskId: string, projectId: string) {
        try {
            await this.deleteTaskInDidaList(taskId, projectId);
            try {
                await this.syncFromDidaList();
            } catch (e) { }
        } catch (e) { }
    }

    async createTaskInDidaList(task: DidaTask, trackPending: boolean = true, clearOnSuccess: boolean = true) {
        if (trackPending) await this.queueOperation(task, "upsert");
        let content = task.content || "";
        let desc = task.desc || "";
        const wasCompleted = task.status === 2;
        const previousCompletedTime = task.completedTime || null;
        const remoteParentId = await this.resolveRemoteParentId(task);
        if (task.items && Array.isArray(task.items) && task.items.length > 0) {
            const merged = task.content || task.desc || "";
            content = merged;
            desc = merged;
        }
        const payload: any = {
            title: task.title,
            content,
            desc
        };
        if (task.projectId && !this.isInboxProjectId(task.projectId)) payload.projectId = await this.resolveRemoteProjectId(task.projectId);
        if (remoteParentId) payload.parentId = remoteParentId;
        if (task.items && Array.isArray(task.items)) payload.items = task.items;
        if (Array.isArray(task.tags)) payload.tags = task.tags.slice();
        applyTaskScheduleToPayload(payload, task, this.getUserTimeZone());
        if (task.priority !== undefined) payload.priority = task.priority;
        if (isTaskAbandoned(task)) payload.status = DIDA_TASK_STATUS_ABANDONED;
        if (typeof task.repeatFlag === "string") {
            const rf = task.repeatFlag.trim();
            payload.repeatFlag = rf === "" ? "" : rf;
            if (isStatutoryRepeatFlag(rf)) payload.repeatFrom = "2";
        }
        try {
            const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl("/task"), {
                method: "POST",
                body: JSON.stringify(payload)
            } as any);
            if (res.ok) {
                const data = await res.json();
                task.didaId = data.id;
                task.updatedAt = new Date().toISOString();
                task.etag = data.etag || null;
                task.status = typeof data.status === "number" ? data.status : task.status;
                task.abandoned = task.status === DIDA_TASK_STATUS_ABANDONED;
                task.completedTime = normalizeRemoteCompletedTime(data.completedTime);
                if (wasCompleted && task.status !== 2) {
                    task.status = 2;
                    task.completedTime = previousCompletedTime || task.completedTime || null;
                    ensureTaskCompletedTime(task);
                    await this.completeTaskInDida(task);
                } else if (task.status === 2) {
                    ensureTaskCompletedTime(task);
                }
                const createdSchedule = mergeOwnTaskScheduleResponse(task, data);
                task.dueDate = createdSchedule.dueDate || null;
                task.startDate = createdSchedule.startDate || null;
                task.isAllDay = data.isAllDay || false;
                task.timeZone = data.timeZone || task.timeZone;
                task.modifiedTime = data.modifiedTime || task.modifiedTime;
                task.kind = data.kind || "TEXT";
                task.projectViewMode = data.projectViewMode || "list";
                task.projectKind = data.projectKind || "TASK";
                task.parentId = data.parentId || task.parentId || null;
                if (task.didaId) this.normalizeChildrenParentId(task);
                if (data.items && Array.isArray(data.items) && data.items.length > 0) task.items = data.items;
                task.reminders = data.reminders || [];
                task.repeatFlag = data.repeatFlag || null;
                task.priority = data.priority || 0;
                const createdSortOrder = normalizeRemoteSortOrder(data.sortOrder);
                if (createdSortOrder !== undefined) task.sortOrder = createdSortOrder;
                await this.plugin.saveSettings();
                if (clearOnSuccess) await this.clearOperation(task);
                return data;
            }
            const errorText = await res.text();
            throw new Error(this.plugin.t("error.createTaskFailed", { status: res.status, detail: errorText }));
        } catch (e) {
            if (trackPending) await this.markOperationFailed(task, e);
            throw e;
        }
    }

    async updateTaskInDidaList(task: DidaTask, trackPending: boolean = true, clearOnSuccess: boolean = true, includeParent: boolean = true) {
        if (task.didaId) {
            if (trackPending) await this.queueOperation(task, "upsert");
            let content = task.content || task.desc || "";
            const remoteParentId = await this.resolveRemoteParentId(task);
            // 滴答的更新接口要求 projectId 必须是非空字符串，收集箱任务也要带上
            const remoteProjectId = await this.resolveRemoteProjectId(task.projectId || "inbox");
            const payload: any = {
                id: task.didaId,
                projectId: remoteProjectId,
                title: task.title,
                content,
                desc: content
            };
            if (task.status !== 2) payload.status = task.status;
            applyTaskScheduleToPayload(payload, task, this.getUserTimeZone());
            if (task.priority !== undefined) payload.priority = task.priority;
            if (includeParent && remoteParentId !== undefined) payload.parentId = this.encodeParentIdForTaskUpdate(remoteParentId);
            if (task.items && Array.isArray(task.items)) payload.items = task.items;
            if (Array.isArray(task.tags)) payload.tags = task.tags.slice();
            if (task.reminders && Array.isArray(task.reminders)) payload.reminders = task.reminders;
            if (typeof task.repeatFlag === "string") {
                const rf = task.repeatFlag.trim();
                payload.repeatFlag = rf === "" ? "" : rf;
                if (isStatutoryRepeatFlag(rf)) payload.repeatFrom = "2";
            }
            if (task.status === 2) ensureTaskCompletedTime(task);
            try {
                const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl("/task/" + task.didaId), {
                    method: "POST",
                    body: JSON.stringify(payload)
                } as any);
                if (!res.ok) {
                    const errorBody = await this.readResponseText(res);
                    console.error("[DidaSync] update task failed", { taskId: task.didaId, status: res.status, body: errorBody, payload });
                    throw new Error(this.plugin.t("error.updateTaskFailed", { status: res.status }) + this.formatErrorBody(errorBody));
                }
                const data = await this.readResponseJson<any>(res, {});
                // 用响应里的 etag 合并，避免服务端把时间段折叠成单日期时抹掉本地范围。
                const updatedSchedule = mergeOwnTaskScheduleResponse(task, data);
                task.dueDate = updatedSchedule.dueDate;
                task.startDate = updatedSchedule.startDate;
                if (data.timeZone !== undefined) task.timeZone = data.timeZone;
                if (data.modifiedTime !== undefined) task.modifiedTime = data.modifiedTime;
                task.updatedAt = new Date().toISOString();
                if (data.etag !== undefined) task.etag = data.etag;
                if (data.priority !== undefined) task.priority = data.priority;
                const updatedSortOrder = normalizeRemoteSortOrder(data.sortOrder);
                if (updatedSortOrder !== undefined) task.sortOrder = updatedSortOrder;
                if (task.status === 2) await this.completeTaskInDida(task);
                await this.plugin.saveSettings();
                if (clearOnSuccess) await this.clearOperation(task);
            } catch (e) {
                if (trackPending) await this.markOperationFailed(task, e);
                throw e;
            }
        }
    }

    private async completeTaskInDida(task: DidaTask) {
        if (!task.didaId) throw new Error(this.plugin.t("error.completeTaskFailedNoId"));
        const projectId = await this.resolveRemoteProjectId(task.projectId || "inbox");
        const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(`/project/${projectId}/task/${task.didaId}/complete`), {
            method: "POST"
        } as any);
        if (!res.ok) throw new Error(this.plugin.t("error.completeTaskFailed", { status: res.status }) + await this.describeErrorResponse(res));
        task.status = 2;
        ensureTaskCompletedTime(task);
    }

    private async readResponseText(res: { text?: () => Promise<string> }): Promise<string> {
        try {
            const text = typeof res.text === "function" ? await res.text() : "";
            return (text || "").trim();
        } catch (e) {
            return "";
        }
    }

    private formatErrorBody(text: string): string {
        return text ? ` - ${text.slice(0, 300)}` : "";
    }

    /** 把接口返回的错误内容截断后附到异常里，400 之类的失败才能看出原因。 */
    private async describeErrorResponse(res: { text?: () => Promise<string> }): Promise<string> {
        return this.formatErrorBody(await this.readResponseText(res));
    }

    private async readResponseJson<T>(res: { text?: () => Promise<string>; json?: () => Promise<any> }, fallback: T): Promise<T> {
        if (typeof res.text === "function") {
            const text = await res.text();
            if (!text) return fallback;
            try {
                return JSON.parse(text) as T;
            } catch (_error) {
                if (typeof res.json === "function") {
                    try {
                        return await res.json();
                    } catch (_jsonError) {
                        return fallback;
                    }
                }
                return fallback;
            }
        }
        if (typeof res.json === "function") {
            try {
                return await res.json();
            } catch (_error) {
                return fallback;
            }
        }
        return fallback;
    }

    async deleteTaskInDidaList(taskId: string, projectId: string = "inbox", trackPending: boolean = true) {
        const remoteProjectId = await this.resolveRemoteProjectId(projectId);
        const task = this.plugin.settings.tasks.find(item => item.didaId === taskId) || {
            id: taskId,
            didaId: taskId,
            projectId,
            title: "",
            content: "",
            status: 0
        } as DidaTask;
        if (trackPending) await this.queueOperation(task, "delete");
        try {
            const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(`/project/${remoteProjectId}/task/${taskId}`), {
                method: "DELETE"
            } as any);
            if (!res.ok) throw new Error(this.plugin.t("error.deleteTaskFailed", { status: res.status }) + await this.describeErrorResponse(res));
            await this.clearOperation(task);
        } catch (e) {
            if (trackPending) await this.markOperationFailed(task, e);
            throw e;
        }
    }

    normalizeTaskDateForMatch(value: any): string {
        if (!value || typeof value !== "string") return "";
        const match = value.match(/\d{4}-\d{2}-\d{2}/);
        return match ? match[0] : value;
    }

    normalizeProjectIdForMatch(value: any): string {
        return this.normalizeRemoteProjectId(value);
    }

    findLocalRepeatTaskCopyIndex(remote: any): number {
        if (!remote || !remote.repeatFlag || !remote.title) return -1;
        const remoteProjectId = this.normalizeProjectIdForMatch(remote.projectId);
        const remoteDueDate = this.normalizeTaskDateForMatch(remote.dueDate || remote.startDate);
        if (!remoteDueDate) return -1;

        return this.plugin.settings.tasks.findIndex((local: DidaTask) => {
            if (!local || local.didaId || local.status === DIDA_TASK_STATUS_COMPLETED || isTaskAbandoned(local)) return false;
            if (!local.repeatFlag || local.repeatFlag !== remote.repeatFlag) return false;
            if ((local.title || "").trim() !== String(remote.title || "").trim()) return false;
            if (this.normalizeProjectIdForMatch(local.projectId) !== remoteProjectId) return false;
            const localDueDate = this.normalizeTaskDateForMatch(local.dueDate || local.startDate);
            return !!localDueDate && localDueDate === remoteDueDate;
        });
    }

    async mergeRemoteRepeatTaskIntoLocalCopy(index: number, remote: any, project: any = null) {
        const local = this.plugin.settings.tasks[index];
        if (!local) return null;

        local.didaId = remote.id;
        local.projectId = this.normalizeRemoteProjectId(remote.projectId);
        local.projectName = project ? project.name : remote.projectName || local.projectName;
        local.createdAt = remote.createdTime || local.createdAt || new Date().toISOString();
        local.updatedAt = new Date().toISOString();
        const remoteSchedule = normalizeRemoteScheduleDates(remote);
        local.dueDate = (remoteSchedule.dueDate as any) || null;
        local.startDate = (remoteSchedule.startDate as any) || null;
        local.timeZone = remote.timeZone || local.timeZone;
        local.modifiedTime = remote.modifiedTime || local.modifiedTime;
        local.etag = remote.etag || null;
        local.isAllDay = remote.isAllDay || false;
        local.kind = remote.kind || local.kind || "TEXT";
        local.reminders = remote.reminders || [];
        local.repeatFlag = remote.repeatFlag || local.repeatFlag || null;
        local.priority = remote.priority || 0;
        const remoteSortOrder = normalizeRemoteSortOrder(remote.sortOrder);
        if (remoteSortOrder !== undefined) local.sortOrder = remoteSortOrder;
        local.status = remote.status || 0;
        local.abandoned = local.status === DIDA_TASK_STATUS_ABANDONED;
        local.completedTime = normalizeRemoteCompletedTime(remote.completedTime);
        if (local.status === 2) ensureTaskCompletedTime(local);
        local.projectColor = remote.projectColor || project?.color;
        local.projectClosed = remote.projectClosed || project?.closed;
        local.projectViewMode = remote.projectViewMode || project?.viewMode;
        local.projectKind = remote.projectKind || project?.kind;
        local.projectPermission = remote.projectPermission || project?.permission;
        local.parentId = remote.parentId || null;
        if (remote.content !== undefined) local.content = remote.content || "";
        if (remote.desc !== undefined) local.desc = remote.desc || "";
        if (remote.items && Array.isArray(remote.items)) local.items = remote.items;

        await this.plugin.saveSettings();
        await this.clearOperation(local);
        return local;
    }

    async createTaskFromDida(task: any, project: any = null) {
        if (task?.kind === "NOTE") return;
        const remoteSchedule = normalizeRemoteScheduleDates(task);
        let content = task.content || "";
        let desc = task.desc || "";
        if (task.items && Array.isArray(task.items) && task.items.length > 0) {
            const merged = content || desc || "";
            content = merged;
            desc = merged;
        }
        const newTask: DidaTask = {
            id: Date.now().toString() + Math.random().toString(36).substr(2, 9),
            title: task.title,
            content,
            desc,
            didaId: task.id,
            projectId: this.normalizeRemoteProjectId(task.projectId),
            projectName: project ? project.name : task.projectName || INBOX_PROJECT_NAME,
            createdAt: task.createdTime || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            dueDate: (remoteSchedule.dueDate as any) || null,
            startDate: (remoteSchedule.startDate as any) || null,
            timeZone: task.timeZone,
            modifiedTime: task.modifiedTime,
            etag: task.etag || null,
            isAllDay: task.isAllDay || false,
            kind: task.kind || "TEXT",
            reminders: task.reminders || [],
            repeatFlag: task.repeatFlag || null,
            priority: task.priority || 0,
            sortOrder: normalizeRemoteSortOrder(task.sortOrder),
            status: task.status || 0,
            abandoned: task.status === DIDA_TASK_STATUS_ABANDONED,
            completedTime: normalizeRemoteCompletedTime(task.completedTime),
            projectColor: task.projectColor || project?.color,
            projectClosed: task.projectClosed || project?.closed,
            projectViewMode: task.projectViewMode || project?.viewMode,
            projectKind: task.projectKind || project?.kind,
            projectPermission: task.projectPermission || project?.permission,
            parentId: task.parentId || null,
            items: task.items && Array.isArray(task.items) ? task.items.map((item: any) => {
                const completedTime = normalizeRemoteCompletedTime(item.completedTime);
                return completedTime ? { ...item, completedTime } : item;
            }) : []
        };
        if (newTask.status === 2) ensureTaskCompletedTime(newTask);
        this.plugin.settings.tasks.push(newTask);
        await this.plugin.saveSettings();
        return newTask;
    }

    async toggleTaskInDidaList(task: DidaTask, trackPending: boolean = true) {
        if (task.didaId) {
            if (trackPending) await this.queueOperation(task, task.status === 2 ? "complete" : "upsert");
            try {
                const projectId = await this.resolveRemoteProjectId(task.projectId || "inbox");
                if (task.status !== 2) {
                    await this.updateTaskInDidaList(task);
                } else {
                    const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(`/project/${projectId}/task/${task.didaId}/complete`), {
                        method: "POST"
                    } as any);
                    if (!res.ok) throw new Error(this.plugin.t("error.completeTaskFailed", { status: res.status }) + await this.describeErrorResponse(res));
                }
                await this.clearOperation(task);
            } catch (e) {
                if (trackPending) await this.markOperationFailed(task, e);
                throw e;
            }
        }
    }

    dispose() {
        this.syncRunCoordinator.dispose();
        this.unifiedSyncEngine?.dispose();
        if (this._syncConsistencyFollowUpTimer) {
            window.clearTimeout(this._syncConsistencyFollowUpTimer);
            this._syncConsistencyFollowUpTimer = null;
        }
        this._syncConsistencyFollowUpInProgress = false;
        this.isSyncing = false;
    }

    private async flushPendingProjections() {
        for (const operation of [...this.projectionQueue.list()]) {
            const task = this.plugin.settings.tasks.find(item => item.didaId === operation.remoteId);
            if (!task) {
                await this.projectionQueue.remove(operation);
                continue;
            }
            try {
                this.plugin.isReverseUpdating = true;
                const payload = operation.payload || {};
                for (const leaf of this.plugin.app.workspace.getLeavesOfType(TASK_VIEW_TYPE)) {
                    if (!(leaf.view instanceof TaskView)) continue;
                    if ("title" in payload && (leaf.view as any).updateNativeTaskTitle) {
                        await Promise.resolve((leaf.view as any).updateNativeTaskTitle(task, payload.oldTitle, payload.title));
                    }
                    if (("dueDate" in payload || payload.refreshSchedule) && (leaf.view as any).updateNativeTaskDueDate) {
                        await Promise.resolve((leaf.view as any).updateNativeTaskDueDate(task, payload.oldDue ?? task.dueDate, payload.dueDate ?? task.dueDate));
                    }
                }
                await this.projectionQueue.remove(operation);
            } catch (error) {
                await this.projectionQueue.markFailed(operation, error);
            } finally {
                this.plugin.isReverseUpdating = false;
            }
        }
    }

    // ==================== Reverse Completion Verification ====================

    _getReverseCompletionMeta(didaId: string) {
        if (!this.plugin.settings.reverseCompletionMeta || typeof this.plugin.settings.reverseCompletionMeta !== "object") {
            this.plugin.settings.reverseCompletionMeta = {};
        }
        let meta = this.plugin.settings.reverseCompletionMeta[didaId];
        if (!meta) {
            meta = { missingStreak: 0, lastSeenAt: null, lastMissingAt: null };
            this.plugin.settings.reverseCompletionMeta[didaId] = meta;
        }
        return meta;
    }

    _refreshReverseCompletionSeenMeta(tasks: any[]) {
        if (!Array.isArray(tasks) || tasks.length === 0) return;
        const now = new Date().toISOString();
        for (const task of tasks) {
            if (task && task.id) {
                const meta = this._getReverseCompletionMeta(task.id);
                meta.lastSeenAt = now;
                meta.missingStreak = 0;
            }
        }
    }

    async _verifySingleDidaTaskStatus(projectId: string, didaId: string): Promise<RemoteTaskVerification> {
        if (!didaId) return { kind: "uncertain" };
        try {
            const remoteProjectId = await this.resolveRemoteProjectId(projectId || "inbox");
            const url = this.plugin.apiClient.buildApiUrl(`/project/${remoteProjectId}/task/${didaId}`);
            const res = await this.plugin.apiClient.makeAuthenticatedRequest(url);
            if (res.status === 404) return { kind: "not_found" };
            if (res.ok) {
                let data = null;
                try {
                    data = await res.json();
                } catch (e) {
                    data = null;
                }
                if (!data || typeof data !== "object") return { kind: "uncertain" };
                if (data.status === DIDA_TASK_STATUS_COMPLETED) return { kind: "completed", data };
                if (data.status === DIDA_TASK_STATUS_ABANDONED) return { kind: "abandoned", data };
                // 滴答的“删除”是软删除：任务会从所有清单里消失，但按 id 直查仍可能返回旧对象。
                // 因此不能只靠这个接口判断，必须回查项目活动列表里是否还有它。
                const stillListed = await this._isTaskInRemoteProjectList(remoteProjectId, didaId);
                if (stillListed === false) return { kind: "not_found" };
                return { kind: "still_active", data };
            }
            return { kind: "uncertain", httpStatus: res.status };
        } catch (e) {
            return { kind: "uncertain", error: e };
        }
    }

    /** 返回 true=仍在项目活动列表，false=明确不在，null=无法判断（网络/异常/响应异常时不误删）。 */
    private async _isTaskInRemoteProjectList(remoteProjectId: string, didaId: string): Promise<boolean | null> {
        const ids = await this._fetchRemoteProjectTaskIds(remoteProjectId);
        if (!ids) return null;
        return ids.has(didaId);
    }

    /**
     * 拉取项目“活动任务列表”的 id 集合（与快照同一个接口顺序），并在一个同步周期内缓存，
     * 避免同一项目里多个待核实任务重复拉整份列表。返回 null 表示无法判断。
     */
    private async _fetchRemoteProjectTaskIds(remoteProjectId: string): Promise<Set<string> | null> {
        const cached = this._remoteProjectListCache.get(remoteProjectId);
        if (cached && Date.now() - cached.at < REMOTE_PROJECT_LIST_CACHE_TTL) return cached.ids;
        let ids: Set<string> | null = null;
        let sawList = false;
        let onlyNotFound = true;
        for (const path of [`/project/${remoteProjectId}/task`, `/project/${remoteProjectId}/data`]) {
            try {
                const res = await this.plugin.apiClient.makeAuthenticatedRequest(this.plugin.apiClient.buildApiUrl(path));
                if (res.status !== 404) onlyNotFound = false;
                if (!res.ok) continue;
                const payload = await res.json();
                const tasks = Array.isArray(payload)
                    ? payload
                    : (Array.isArray(payload?.tasks) ? payload.tasks : (Array.isArray(payload?.data) ? payload.data : null));
                if (!tasks) continue;
                ids = new Set<string>();
                for (const task of tasks) {
                    const id = String(task?.id || "").trim();
                    if (id) ids.add(id);
                }
                sawList = true;
                break;
            } catch (e) {
                onlyNotFound = false;
            }
        }
        if (!sawList && onlyNotFound) ids = new Set<string>();
        this._remoteProjectListCache.set(remoteProjectId, { at: Date.now(), ids });
        return ids;
    }

    async _decideReverseCompletion(task: any, context?: { verifyBudget?: { value: number }; decisionCache?: Map<string, boolean> }) {
        if (context && context.decisionCache && context.decisionCache.has(task.didaId)) {
            return context.decisionCache.get(task.didaId);
        }
        const result = await verifyMissingRemoteTask(task, {
            getMeta: didaId => this._getReverseCompletionMeta(didaId),
            verifyTask: candidate => this._verifySingleDidaTaskStatus(candidate.projectId, candidate.didaId as string),
            verifyBudget: context?.verifyBudget || { value: 0 }
        });
        context?.decisionCache?.set(task.didaId, result);
        return result;
    }

    _isPluginAliveForFollowUp(): boolean {
        return !!(this && this.plugin && this.plugin.settings && Array.isArray(this.plugin.settings.tasks));
    }

    // ==================== Sync Consistency Follow-up ====================

    _scheduleSyncConsistencyFollowUp() {
        if (this._syncConsistencyFollowUpInProgress) return;
        const meta = this.plugin.settings && this.plugin.settings.syncConsistencyMeta;
        if (!meta || Object.keys(meta).length === 0) return;
        if (this._syncConsistencyFollowUpTimer) {
            clearTimeout(this._syncConsistencyFollowUpTimer);
            this._syncConsistencyFollowUpTimer = null;
        }
        const verifyBudget = { value: 20 };
        const runPass = async () => {
            if (!this._isPluginAliveForFollowUp()) return;
            this._syncConsistencyFollowUpTimer = null;
            this._syncConsistencyFollowUpInProgress = true;
            try {
                await this._runSyncConsistencyFollowUpPass(verifyBudget);
            } catch (e) {
            } finally {
                this._syncConsistencyFollowUpInProgress = false;
            }
        };
        this._syncConsistencyFollowUpTimer = window.setTimeout(runPass, 2000);
    }

    async _runSyncConsistencyFollowUpPass(verifyBudget: { value: number }): Promise<boolean> {
        const meta = this.plugin.settings && this.plugin.settings.syncConsistencyMeta;
        if (!meta) return false;
        const keys = Object.keys(meta);
        if (keys.length === 0) return false;
        let needsRetry = false;
        let madeChanges = false;
        for (const didaId of keys) {
            if (verifyBudget.value <= 0) {
                needsRetry = true;
                continue;
            }
            const record = meta[didaId];
            if (!record || (!record.title && !record.date)) {
                delete meta[didaId];
                madeChanges = true;
                continue;
            }
            const task = this.plugin.settings.tasks.find((t: any) => t && t.didaId === didaId);
            if (task) {
                verifyBudget.value--;
                let result: RemoteTaskVerification = { kind: "uncertain" };
                try {
                    result = await this._verifySingleDidaTaskStatus(task.projectId, didaId);
                } catch (e) {
                    result = { kind: "uncertain", error: e };
                }
                if (result.kind === "uncertain") {
                    needsRetry = true;
                } else if (result.kind === "not_found") {
                    delete meta[didaId];
                    madeChanges = true;
                } else {
                    const data = result.data || {};
                    if (record.title) {
                        const titleSettled = await this._reconcileTitleConsistency(task, record.title, data);
                        if (titleSettled === "settled") {
                            delete record.title;
                            madeChanges = true;
                        } else {
                            needsRetry = true;
                        }
                    }
                    if (record.date) {
                        const dateSettled = await this._reconcileDateConsistency(task, record.date, data);
                        if (dateSettled === "settled") {
                            delete record.date;
                            madeChanges = true;
                        } else {
                            needsRetry = true;
                        }
                    }
                    if (!record.title && !record.date) {
                        delete meta[didaId];
                        madeChanges = true;
                    }
                }
            } else {
                delete meta[didaId];
                madeChanges = true;
            }
        }
        if (madeChanges) {
            await this.plugin.saveSettings();
        }
        return !needsRetry;
    }

    async _reconcileTitleConsistency(task: any, expectedTitle: string, remoteData: any): Promise<"settled" | "retry" | "uncertain"> {
        if (!task || !expectedTitle) return "settled";
        const localTitle = (task.title || "").trim();
        const normalizedLocal = localTitle.replace(/\s+/g, " ");
        const normalizedExpected = expectedTitle.replace(/\s+/g, " ");
        if (normalizedLocal === normalizedExpected) return "settled";
        return "retry";
    }

    async _reconcileDateConsistency(task: any, expectedDate: string, remoteData: any): Promise<"settled" | "retry" | "uncertain"> {
        if (!task || !expectedDate) return "settled";
        const localDue = task.dueDate || "";
        if (localDue && localDue.includes(expectedDate)) return "settled";
        return "retry";
    }

    _recordTitleConsistencyExpectation(didaId: string, title: string, direction: "forward" | "reverse") {
        if (!this.plugin.settings.syncConsistencyMeta) {
            this.plugin.settings.syncConsistencyMeta = {};
        }
        if (!this.plugin.settings.syncConsistencyMeta[didaId]) {
            this.plugin.settings.syncConsistencyMeta[didaId] = {};
        }
        this.plugin.settings.syncConsistencyMeta[didaId].title = title;
    }

    _recordDateConsistencyExpectation(didaId: string, task: any, direction: "forward" | "reverse") {
        if (!this.plugin.settings.syncConsistencyMeta) {
            this.plugin.settings.syncConsistencyMeta = {};
        }
        if (!this.plugin.settings.syncConsistencyMeta[didaId]) {
            this.plugin.settings.syncConsistencyMeta[didaId] = {};
        }
        const date = task.dueDate || task.startDate;
        if (date) {
            const dateMatch = date.match(/\d{4}-\d{2}-\d{2}/);
            if (dateMatch) {
                this.plugin.settings.syncConsistencyMeta[didaId].date = dateMatch[0];
            }
        }
    }
}
