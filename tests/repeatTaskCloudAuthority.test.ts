import assert from "node:assert/strict";
import Module from "node:module";
import { MessageKey, MessageParams, ResolvedLanguage, translate } from "../src/i18n";

function withTestTranslator<T extends object>(plugin: T, language: ResolvedLanguage = "en"): T & { t: (key: MessageKey, params?: MessageParams) => string } {
    return Object.assign(plugin, {
        t: (key: MessageKey, params?: MessageParams) => translate(language, key, params)
    });
}

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        return {
            Notice: class Notice {
                constructor(_message?: string) { }
            }
        };
    }
    if (request === "../main" || request.endsWith("/main")) {
        return class DidaSyncPlugin { };
    }
    if (request === "../views/TaskView" || request.endsWith("/views/TaskView")) {
        return {
            TASK_VIEW_TYPE: "dida-task-view",
            TaskView: class TaskView { }
        };
    }
    return originalLoad.call(this, request, parent, isMain);
};

async function run() {
    const { SyncManager } = require("../src/managers/SyncManager");
    const buildApiUrl = (path: string) => `https://api.dida365.com/open/v1${path}`;
    const pluginClassifiers = {
        isNoteProjectLike(project: any) {
            const kind = typeof project?.kind === "string" ? project.kind.trim().toUpperCase() : "";
            const viewMode = typeof project?.viewMode === "string" ? project.viewMode.trim().toLowerCase() : "";
            return kind === "NOTE" || viewMode === "note";
        },
        isNoteSyncTaskLike(task: any) {
            if (!task || typeof task !== "object") return false;
            if (task.kind === "NOTE" || task.projectKind === "NOTE") return true;
            if (typeof task.projectViewMode === "string" && task.projectViewMode.trim().toLowerCase() === "note") return true;
            return false;
        },
        isTaskListItem(task: any) {
            return !this.isNoteSyncTaskLike(task);
        }
    };

    const localRepeatCopy = {
        id: "local-repeat-copy",
        title: "每日任务",
        content: "",
        desc: "",
        didaId: undefined,
        projectId: "inbox",
        dueDate: "2026-06-15T00:00:00+0800",
        startDate: "2026-06-15T00:00:00+0800",
        repeatFlag: "RRULE:FREQ=DAILY;INTERVAL=1",
        status: 0,
        updatedAt: "2026-06-14T08:00:00+0800",
        items: []
    };

    const remoteRepeatTask = {
        id: "remote-repeat-next",
        title: "每日任务",
        content: "",
        desc: "",
        projectId: "inbox",
        dueDate: "2026-06-15T00:00:00+0800",
        startDate: "2026-06-15T00:00:00+0800",
        repeatFlag: "RRULE:FREQ=DAILY;INTERVAL=1",
        status: 0,
        etag: "remote-etag",
        isAllDay: true,
        kind: "TEXT",
        reminders: [],
        priority: 0,
        createdTime: "2026-06-14T08:01:00+0800"
    };

    let saveCount = 0;
    const plugin = {
        settings: {
            tasks: [localRepeatCopy]
        },
        async saveSettings() {
            saveCount++;
        }
    };

    const manager = new SyncManager(withTestTranslator(plugin, "zh") as any);
    const matchIndex = manager.findLocalRepeatTaskCopyIndex(remoteRepeatTask);
    assert.equal(matchIndex, 0, "remote repeat instance should match the old local optimistic copy");

    const merged = await manager.mergeRemoteRepeatTaskIntoLocalCopy(matchIndex, remoteRepeatTask, {
        id: "inbox",
        name: "收集箱"
    });

    assert.equal(plugin.settings.tasks.length, 1, "merge must not append a second task");
    assert.equal(merged.didaId, "remote-repeat-next");
    assert.equal(merged.etag, "remote-etag");
    assert.equal(merged.projectName, "收集箱");
    assert.equal(saveCount, 1, "merge should persist the remote id binding");

    const statuses: string[] = [];
    const syncPlugin = {
        settings: {
            accessToken: "access-token",
            tasks: [],
            reverseCompletionMeta: {},
            syncConsistencyMeta: {}
        },
        apiClient: {
            buildApiUrl,
            async getCompletedTasks() {
                return [];
            },
            async makeAuthenticatedRequest() {
                return { ok: true, status: 200, async json(): Promise<any> { return []; } };
            }
        },
        mergeRemoteProjectsIntoCatalog() {
            return false;
        },
        ...pluginClassifiers,
        updateStatusBar(status: string) {
            statuses.push(status);
        },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const syncManager = new SyncManager(withTestTranslator(syncPlugin, "zh") as any);

    await syncManager.syncFromDidaList();
    assert.deepEqual(statuses, ["同步中...", "已连接"], "a no-op sync should restore the connected status");
    assert.equal(syncManager.isSyncing, false, "a successful sync should release the sync lock");

    statuses.length = 0;
    let cleanupCalled = false;
    syncPlugin.apiClient.makeAuthenticatedRequest = async () => {
        return { ok: false, status: 503, async json() { return {}; } };
    };
    syncManager.syncDeletedTasks = async () => {
        cleanupCalled = true;
        return 0;
    };
    await syncManager.syncFromDidaList();
    assert.deepEqual(statuses, ["同步中...", "同步失败"], "failed remote pulls should expose the failure status");
    assert.equal(cleanupCalled, false, "failed remote pulls should not run missing-task cleanup");
    assert.equal(syncManager.isSyncing, false, "a failed sync should release the sync lock");

    const partialTask = {
        id: "local-b",
        didaId: "remote-b",
        title: "Keep me",
        content: "",
        status: 0,
        projectId: "b",
        updatedAt: "2026-06-20T00:00:00+0800"
    };
    const partialStatuses: string[] = [];
    const partialPlugin = {
        settings: { accessToken: "token", tasks: [partialTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/project")) return { ok: true, status: 200, async json() { return [{ id: "a", name: "A" }, { id: "b", name: "B" }]; } };
                if (url.includes("/project/a/")) return { ok: true, status: 200, async json() { return []; } };
                if (url.includes("/project/b/")) return { ok: false, status: 503, async json() { return {}; } };
                if (url.includes("inbox") || url.endsWith("/task")) return { ok: true, status: 200, async json() { return []; } };
                return { ok: false, status: 503, async json() { return {}; } };
            }
        },
        mergeRemoteProjectsIntoCatalog() { return false; },
        ...pluginClassifiers,
        updateStatusBar(status: string) { partialStatuses.push(status); },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const partialManager = new SyncManager(withTestTranslator(partialPlugin, "zh") as any);
    const partialResult = await partialManager.syncFromDidaList();
    assert.equal(partialResult.outcome, "partial", "one failed project should make the sync partial");
    assert.equal(partialResult.cleanupPerformed, false, "partial snapshots must not run missing-task cleanup");
    assert.equal(partialTask.status, 0, "tasks from a failed project must remain unchanged");
    assert.equal(partialStatuses.at(-1), "部分同步失败");

    const dirtyTask = {
        id: "dirty-local",
        didaId: "dirty-remote",
        title: "Local pending title",
        content: "local",
        status: 0,
        projectId: "p1",
        updatedAt: "2026-06-24T00:00:00+0800"
    };
    let uploadShouldFail = true;
    const dirtyPlugin = {
        settings: { accessToken: "token", tasks: [dirtyTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                if (uploadShouldFail) return { ok: false, status: 503, async json() { return {}; }, async text() { return "unavailable"; } };
                if (url.endsWith("/project")) return { ok: true, status: 200, async json() { return [{ id: "p1", name: "P1" }]; } };
                if (url.includes("/project/p1/")) return { ok: true, status: 200, async json() { return [{ id: "dirty-remote", title: "Remote old title", content: "", projectId: "p1", status: 0 }]; } };
                return { ok: true, status: 200, async json() { return []; } };
            }
        },
        mergeRemoteProjectsIntoCatalog() { return false; },
        ...pluginClassifiers,
        app: { workspace: { getLeavesOfType() { return []; } } },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const dirtyManager = new SyncManager(withTestTranslator(dirtyPlugin, "zh") as any);
    await assert.rejects(() => dirtyManager.updateTaskInDidaList(dirtyTask as any), /更新任务失败/);
    assert.equal(dirtyPlugin.settings.pendingSyncOperations.length, 1, "failed uploads must remain in the outbox");
    uploadShouldFail = false;
    await dirtyManager.syncFromDidaList();
    assert.equal(dirtyTask.title, "Local pending title", "remote pulls must not overwrite a task with pending local changes");
    await dirtyManager.updateTaskInDidaList(dirtyTask as any);
    assert.equal(dirtyPlugin.settings.pendingSyncOperations.length, 0, "successful uploads must clear the outbox");
    await dirtyManager.syncFromDidaList();
    assert.equal(dirtyTask.title, "Remote old title", "clean local tasks should accept remote edits");
    assert.equal(dirtyTask.content, "", "remote empty content should clear stale local content");

    const emptyResponsePlugin = {
        settings: { accessToken: "token", tasks: [], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest() {
                return {
                    ok: true,
                    status: 200,
                    async text() { return ""; },
                    async json() { throw new Error("should not parse empty body"); }
                };
            }
        },
        mergeRemoteProjectsIntoCatalog() { return false; },
        app: { workspace: { getLeavesOfType() { return []; } } },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const emptyResponseTask = { id: "t1", didaId: "r1", title: "Task", content: "", status: 0, projectId: "p1" };
    const emptyResponseManager = new SyncManager(withTestTranslator(emptyResponsePlugin, "zh") as any);
    await emptyResponseManager.updateTaskInDidaList(emptyResponseTask as any);

    const placementTask: any = {
        id: "place-local",
        didaId: "place-remote",
        title: "Move me",
        content: "",
        status: 0,
        projectId: "p2",
        projectName: "P2",
        parentId: "parent-remote",
        updatedAt: "2026-06-24T00:00:00+0800",
        syncPlacementPending: true
    };
    let placementMoveCount = 0;
    const placementPlugin = {
        settings: {
            accessToken: "token",
            tasks: [placementTask],
            pendingSyncOperations: [{
                localTaskId: "place-local",
                didaId: "place-remote",
                projectId: "p2",
                type: "placement",
                payload: {
                    fromProjectId: "p1",
                    fromProjectName: "P1",
                    fromParentId: null,
                    toProjectId: "p2",
                    toProjectName: "P2",
                    toParentId: "parent-remote",
                    parentDidaId: "parent-remote"
                },
                createdAt: "2026-06-24T00:00:00+0800",
                attempts: 0
            }],
            reverseCompletionMeta: {},
            syncConsistencyMeta: {}
        },
        apiClient: {
            buildApiUrl,
            async moveTask() {
                placementMoveCount++;
            },
            async makeAuthenticatedRequest(url: string) {
                if (url.includes("/task/place-remote")) {
                    return { ok: false, status: 503, async text() { return "placement failed"; } };
                }
                return { ok: true, status: 200, async json() { return []; } };
            }
        },
        getProjectDisplayInfo(projectId: string, fallbackName?: string) {
            return { id: projectId, name: fallbackName || projectId };
        },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const placementManager = new SyncManager(withTestTranslator(placementPlugin, "zh") as any);
    const placementResult = await placementManager.flushPendingOperations();
    assert.equal(placementResult.uploaded, 0);
    assert.equal(placementResult.failed.length, 1);
    assert.match(placementResult.failed[0], /更新任务失败/);
    assert.equal(placementMoveCount, 2, "failed reparent after cross-project move should trigger remote compensation");
    assert.equal(placementTask.projectId, "p1", "successful compensation should restore local project");
    assert.equal(placementTask.parentId, null, "successful compensation should restore local parent");
    assert.equal(placementTask.syncPlacementPending, false);
    assert.ok(placementTask.syncPlacementError, "rollback should still leave a visible placement error");
    assert.equal(placementPlugin.settings.pendingSyncOperations.length, 0, "compensated placement failures should leave no retry item");

    statuses.length = 0;
    syncManager.isSyncing = true;
    await syncManager.syncFromDidaList();
    assert.deepEqual(statuses, [], "a skipped overlapping sync should not overwrite the active status");

    const lifecyclePlugin = {
        settings: { accessToken: "token", tasks: [], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        updateStatusBar() { },
        refreshTaskView() { },
        isReverseUpdating: false
    };
    const lifecycleManager = new SyncManager(withTestTranslator(lifecyclePlugin, "zh") as any);
    let releaseFirstUpload: (() => void) | null = null;
    const firstUploadGate = new Promise<void>(resolve => { releaseFirstUpload = resolve; });
    let uploadRuns = 0;
    let downloadRuns = 0;
    lifecycleManager.syncNewTasksToDidaList = async () => {
        uploadRuns++;
        if (uploadRuns === 1) await firstUploadGate;
        return { outcome: "success", uploaded: 1, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
    };
    lifecycleManager.syncFromDidaList = async () => {
        downloadRuns++;
        return { outcome: "success", uploaded: 0, downloaded: 1, failedScopes: [], failedOperations: [], cleanupPerformed: true };
    };
    const firstRun = lifecycleManager.runBidirectionalSync();
    await Promise.resolve();
    const queuedRun = lifecycleManager.runBidirectionalSync();
    assert.equal(lifecycleManager.getSyncState().queued, true, "an overlapping trigger should request one trailing run");
    releaseFirstUpload?.();
    const [firstResult, queuedResult] = await Promise.all([firstRun, queuedRun]);
    assert.equal(uploadRuns, 2, "overlapping triggers should be coalesced into one trailing upload pass");
    assert.equal(downloadRuns, 2, "the trailing pass should also pull remote changes");
    assert.equal(firstResult.uploaded, 2);
    assert.equal(queuedResult.downloaded, 2);
    assert.equal(lifecycleManager.getSyncState().isRunning, false, "the lifecycle must leave the running state");

    let verifyCalls = 0;
    const deletedTask: any = { id: "local-deleted", didaId: "remote-deleted", projectId: "p1", status: 0 };
    const deletionPlugin = {
        settings: { accessToken: "token", tasks: [deletedTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest() {
                verifyCalls++;
                return { ok: false, status: 404 };
            }
        },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const deletionManager = new SyncManager(withTestTranslator(deletionPlugin, "zh") as any);
    const deleted = await deletionManager._decideReverseCompletion(deletedTask, {
        verifyBudget: { value: 20 },
        decisionCache: new Map()
    });
    assert.equal(deleted, true, "a missing task should be verified during the first complete snapshot");
    assert.equal(deletedTask.remoteDeleted, true, "a verified 404 should be classified as a remote deletion");
    assert.equal(verifyCalls, 1);

    // 滴答的删除是软删除：任务从清单里消失，但 GET task 仍可能返回旧对象。
    const trashedTask: any = { id: "local-trashed", didaId: "remote-trashed", projectId: "p1", status: 0 };
    const trashPlugin = {
        settings: { accessToken: "token", tasks: [trashedTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/task/remote-trashed")) {
                    return { ok: true, status: 200, async json() { return { id: "remote-trashed", projectId: "p1", status: 0 }; } };
                }
                if (url.endsWith("/project/p1/data")) {
                    return { ok: true, status: 200, async json() { return { tasks: [{ id: "other-task", projectId: "p1", status: 0 }] }; } };
                }
                return { ok: false, status: 404 };
            }
        },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const trashManager = new SyncManager(withTestTranslator(trashPlugin, "zh") as any);
    const trashed = await trashManager._decideReverseCompletion(trashedTask, { verifyBudget: { value: 20 }, decisionCache: new Map() });
    assert.equal(trashed, true, "a task missing from the project list is deleted even if GET still returns it");
    assert.equal(trashedTask.remoteDeleted, true);

    const listedTask: any = { id: "local-listed", didaId: "remote-listed", projectId: "p1", status: 0 };
    const listedPlugin = {
        settings: { accessToken: "token", tasks: [listedTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/task/remote-listed")) {
                    return { ok: true, status: 200, async json() { return { id: "remote-listed", projectId: "p1", status: 0 }; } };
                }
                if (url.endsWith("/project/p1/data")) {
                    return { ok: true, status: 200, async json() { return { tasks: [{ id: "remote-listed", projectId: "p1", status: 0 }] }; } };
                }
                return { ok: false, status: 404 };
            }
        },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const listedManager = new SyncManager(withTestTranslator(listedPlugin, "zh") as any);
    const listed = await listedManager._decideReverseCompletion(listedTask, { verifyBudget: { value: 20 }, decisionCache: new Map() });
    assert.equal(listed, false, "a task still present in the project list must not be classified as deleted");
    assert.equal(listedTask.remoteDeleted, false);

    const uncertainTask: any = { id: "local-uncertain", didaId: "remote-uncertain", projectId: "p1", status: 0 };
    const uncertainPlugin = {
        settings: { accessToken: "token", tasks: [uncertainTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/task/remote-uncertain")) {
                    return { ok: true, status: 200, async json() { return { id: "remote-uncertain", projectId: "p1", status: 0 }; } };
                }
                return { ok: false, status: 503 };
            }
        },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const uncertainManager = new SyncManager(withTestTranslator(uncertainPlugin, "zh") as any);
    const uncertain = await uncertainManager._decideReverseCompletion(uncertainTask, { verifyBudget: { value: 20 }, decisionCache: new Map() });
    assert.equal(uncertain, false, "a failed project-list check must not delete the task");
    assert.equal(uncertainTask.remoteDeleted, false);

    const remotelyCompletedTask: any = {
        id: "local-completed",
        didaId: "remote-completed",
        projectId: "p1",
        status: 0,
        updatedAt: new Date().toISOString()
    };
    let completedVerificationCalls = 0;
    const completedPlugin = {
        settings: { accessToken: "token", tasks: [remotelyCompletedTask], pendingSyncOperations: [], reverseCompletionMeta: {}, syncConsistencyMeta: {} },
        apiClient: {
            async getCompletedTasks() {
                completedVerificationCalls++;
                return [{ id: "remote-completed", completedTime: "2026-08-29T12:00:00+0800" }];
            }
        },
        isNoteSyncTaskLike() { return false; },
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const completedManager = new SyncManager(withTestTranslator(completedPlugin, "zh") as any);
    await completedManager.markExtraTasksAsCompleted([]);
    assert.equal(remotelyCompletedTask.status, 2, "completed history should win over deletion classification");
    assert.equal(remotelyCompletedTask.remoteDeleted, false);
    assert.ok(completedVerificationCalls > 0);

    // 收集箱颜色：/project 列表不含收集箱，且真实 id 未必能走 /project/{id}/data；必须优先走 /project/inbox/data。
    const { TaskRemoteSnapshotLoader } = require("../src/sync/TaskRemoteSnapshotLoader");
    const loaderCalls: string[] = [];
    const inboxLoader = new TaskRemoteSnapshotLoader(withTestTranslator({
        apiClient: {
            buildApiUrl,
            async makeAuthenticatedRequest(url: string) {
                loaderCalls.push(url);
                if (url.endsWith("/project/inbox/data") || url.endsWith("/project/inbox999/data")) {
                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                project: { id: "inbox999", name: "收集箱", color: "#3B82F6", closed: false },
                                tasks: [{ id: "inbox-task-1", title: "收集箱任务", projectId: "inbox999", status: 0 }]
                            };
                        }
                    };
                }
                return { ok: false, status: 404 };
            }
        }
    }, "zh") as any);
    const inboxSnapshot = await inboxLoader.fetchInbox(
        "inbox999",
        { id: "inbox", name: "收集箱" },
        (projectId: string) => projectId.startsWith("inbox") ? "inbox" : projectId,
        (projectId?: string) => !!projectId && projectId.startsWith("inbox")
    );
    assert.ok(loaderCalls[0].endsWith("/project/inbox/data"), "inbox snapshot must try the literal inbox endpoint before its real id");
    assert.equal(inboxSnapshot.project?.color, undefined, "inbox metadata must not carry a cloud-fetched color");
    assert.equal(inboxSnapshot.discoveredInboxProjectId, "inbox999");
    assert.equal(inboxSnapshot.tasks[0].projectId, "inbox");
    assert.equal(inboxSnapshot.tasks[0].projectColor, undefined, "inbox tasks must not carry a cloud-fetched color");

    let capturedProjectMap: Map<string, any> | null = null;
    const inboxColorPlugin = {
        settings: {
            accessToken: "token",
            tasks: [],
            pendingSyncOperations: [],
            reverseCompletionMeta: {},
            syncConsistencyMeta: {},
            remoteInboxProjectId: "inbox999"
        },
        apiClient: {
            buildApiUrl,
            async getCompletedTasks() { return []; },
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/project")) return { ok: true, status: 200, async json() { return [{ id: "p1", name: "P1", color: "#F18181" }]; } };
                if (url.endsWith("/tag")) return { ok: true, status: 200, async json() { return []; } };
                if (url.includes("/project/p1/")) return { ok: true, status: 200, async json() { return []; } };
                if (url.endsWith("/project/inbox999/data")) {
                    return { ok: true, status: 200, async json() { return { project: { id: "inbox999", name: "收集箱", color: "#3B82F6" }, tasks: [] }; } };
                }
                return { ok: false, status: 404 };
            }
        },
        mergeRemoteProjectsIntoCatalog(projectMap: Map<string, any>) {
            capturedProjectMap = new Map(projectMap);
            return true;
        },
        mergeRemoteTagsIntoSettings() { return false; },
        ...pluginClassifiers,
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const inboxColorManager = new SyncManager(withTestTranslator(inboxColorPlugin, "zh") as any);
    const inboxColorResult = await inboxColorManager.syncFromDidaList();
    assert.equal(inboxColorResult.outcome, "success");
    assert.equal(capturedProjectMap?.get("inbox")?.color, undefined, "cloud inbox color must be ignored (manual setting only)");

    // /project 超时仍能通过 /project/inbox/data 拿到收集箱任务；收集箱颜色不从云端获取，缓存清单颜色不能被抹掉。
    const timeoutLoaderCalls: string[] = [];
    let timeoutCapturedProjectMap: Map<string, any> | null = null;
    const projectTimeoutPlugin = {
        settings: {
            accessToken: "token",
            tasks: [],
            projects: [{ id: "cached-project", name: "缓存清单", color: "#10B981" }],
            pendingSyncOperations: [],
            reverseCompletionMeta: {},
            syncConsistencyMeta: {},
            remoteInboxProjectId: "inbox999"
        },
        getProjectCatalog() {
            return [{ id: "inbox999", name: "收集箱", isArchived: false, isLocalOnly: false }];
        },
        apiClient: {
            buildApiUrl,
            async getCompletedTasks() { return []; },
            async makeAuthenticatedRequest(url: string) {
                timeoutLoaderCalls.push(url);
                if (url.endsWith("/project")) throw new Error("网络请求错误: 请求超时（20 秒）");
                if (url.endsWith("/tag")) return { ok: true, status: 200, async json() { return []; } };
                if (url.endsWith("/project/inbox/data")) {
                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                project: { id: "inbox999", name: "收集箱", color: "#4D8CF5", closed: false },
                                tasks: [{ id: "inbox-timeout-task", title: "超时同步任务", projectId: "inbox999", status: 0 }]
                            };
                        }
                    };
                }
                return { ok: false, status: 404 };
            }
        },
        mergeRemoteProjectsIntoCatalog(projectMap: Map<string, any>) {
            timeoutCapturedProjectMap = new Map(projectMap);
            return true;
        },
        mergeRemoteTagsIntoSettings() { return false; },
        ...pluginClassifiers,
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const projectTimeoutManager = new SyncManager(withTestTranslator(projectTimeoutPlugin, "zh") as any);
    const projectTimeoutResult = await projectTimeoutManager.syncFromDidaList();
    assert.equal(projectTimeoutResult.outcome, "partial", "/project timeout should remain visible");
    assert.equal(timeoutCapturedProjectMap?.get("inbox")?.color, undefined, "cloud inbox color must be ignored");
    assert.equal(timeoutCapturedProjectMap?.get("cached-project")?.color, "#10B981", "cached project colors should not be wiped by /project timeout");
    assert.ok(!timeoutLoaderCalls.some(url => url.endsWith("/project/inbox")), "inbox probing must stop once tasks are fetched (no cloud color fetching)");

    // 清单 / 标签颜色接口失败：同步结果带上具体报错，而不是只弹一次性 Notice
    const colorFailurePlugin = {
        settings: {
            accessToken: "token",
            tasks: [],
            pendingSyncOperations: [],
            reverseCompletionMeta: {},
            syncConsistencyMeta: {},
            remoteInboxProjectId: "inbox999"
        },
        apiClient: {
            buildApiUrl,
            async getCompletedTasks() { return []; },
            async makeAuthenticatedRequest(url: string) {
                if (url.endsWith("/project")) {
                    return { ok: false, status: 500, async text() { return "upstream project timeout"; } };
                }
                if (url.endsWith("/tag")) {
                    return { ok: false, status: 403, async text() { return "missing tag scope"; } };
                }
                if (url.endsWith("/project/inbox999/data")) return { ok: true, status: 200, async json() { return []; } };
                return { ok: false, status: 404 };
            }
        },
        mergeRemoteProjectsIntoCatalog() { return false; },
        mergeRemoteTagsIntoSettings() { return false; },
        ...pluginClassifiers,
        updateStatusBar() { },
        refreshTaskView() { },
        async saveSettings() { },
        isReverseUpdating: false
    };
    const colorFailureManager = new SyncManager(withTestTranslator(colorFailurePlugin, "zh") as any);
    const colorFailureResult = await colorFailureManager.syncFromDidaList();
    assert.equal(colorFailureResult.outcome, "partial", "color fetch failures should mark sync as partial");
    assert.equal(colorFailureResult.colorFetchFailures?.length, 2);
    const projectFailure = colorFailureResult.colorFetchFailures?.find(failure => failure.target === "projects");
    assert.equal(projectFailure?.endpoint, "/project");
    assert.match(projectFailure?.reason || "", /HTTP 500/);
    assert.match(projectFailure?.reason || "", /upstream project timeout/);
    const tagFailure = colorFailureResult.colorFetchFailures?.find(failure => failure.target === "tags");
    assert.equal(tagFailure?.endpoint, "/tag");
    assert.match(tagFailure?.reason || "", /HTTP 403/);
    assert.match(tagFailure?.reason || "", /missing tag scope/);

    // 仅标签颜色接口失败（清单列表正常）也应标记 partial 并带具体原因
    colorFailurePlugin.apiClient.makeAuthenticatedRequest = async (url: string) => {
        if (url.endsWith("/project")) return { ok: true, status: 200, async json() { return []; } };
        if (url.endsWith("/tag")) return { ok: false, status: 502, async text() { return "bad gateway"; } };
        if (url.endsWith("/project/inbox999/data")) return { ok: true, status: 200, async json() { return []; } };
        return { ok: false, status: 404 };
    };
    const tagOnlyManager = new SyncManager(withTestTranslator(colorFailurePlugin, "zh") as any);
    const tagOnlyResult = await tagOnlyManager.syncFromDidaList();
    assert.equal(tagOnlyResult.outcome, "partial");
    assert.equal(tagOnlyResult.failedScopes.includes("projects"), false);
    assert.equal(tagOnlyResult.colorFetchFailures?.length, 1);
    assert.equal(tagOnlyResult.colorFetchFailures?.[0].target, "tags");
    assert.match(tagOnlyResult.colorFetchFailures?.[0].reason || "", /HTTP 502/);
    assert.match(tagOnlyResult.colorFetchFailures?.[0].reason || "", /bad gateway/);

    console.log("repeat task cloud authority regression test passed");
}

run()
    .finally(() => {
        (Module as any)._load = originalLoad;
    })
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
