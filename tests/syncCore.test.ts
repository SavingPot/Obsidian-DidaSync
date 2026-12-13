import assert from "node:assert/strict";
import { reconcileMissingRemoteTasks } from "../src/sync/RemoteTaskReconciler";
import { SyncRunCoordinator } from "../src/sync/SyncRunCoordinator";
import { shouldPreferPendingLocalChange } from "../src/sync/TaskConflictPolicy";
import { resolvePendingTaskConflict } from "../src/sync/TaskConflictPolicy";
import { resolveWholeEntityConflict } from "../src/sync/WholeEntityConflictPolicy";
import { UnifiedSyncEngine } from "../src/sync/UnifiedSyncEngine";
import { SyncOutbox } from "../src/sync/SyncOutbox";
import { archiveDeletedTaskInto, DELETED_TASK_ARCHIVE_LIMIT } from "../src/taskStatus";

type Result = { outcome: "success" | "failed" | "skipped"; runs: number; errors: string[] };

async function testRunCoordinator() {
    let releaseFirstRun: (() => void) | null = null;
    const firstRunGate = new Promise<void>(resolve => { releaseFirstRun = resolve; });
    let runCount = 0;
    const coordinator = new SyncRunCoordinator<Result>({
        timeoutMs: 1000,
        createSkippedResult: () => ({ outcome: "skipped", runs: 0, errors: [] }),
        createFailureResult: error => ({ outcome: "failed", runs: 0, errors: [String(error)] }),
        mergeResults: (current, next) => ({
            outcome: current.outcome === "failed" || next.outcome === "failed" ? "failed" : "success",
            runs: current.runs + next.runs,
            errors: [...current.errors, ...next.errors]
        }),
        runOnce: async context => {
            runCount++;
            context.setPhase("downloading", "pull");
            if (runCount === 1) await firstRunGate;
            return { outcome: "success", runs: 1, errors: [] };
        }
    });

    const first = coordinator.run();
    await Promise.resolve();
    const queued = coordinator.run();
    assert.equal(coordinator.getState().queued, true);
    releaseFirstRun?.();
    const [firstResult, queuedResult] = await Promise.all([first, queued]);
    assert.equal(runCount, 2);
    assert.equal(firstResult.runs, 2);
    assert.equal(queuedResult.runs, 2);
    assert.equal(coordinator.getState().isRunning, false);

    const timeoutCoordinator = new SyncRunCoordinator<Result>({
        timeoutMs: 10,
        createSkippedResult: () => ({ outcome: "skipped", runs: 0, errors: [] }),
        createFailureResult: error => ({ outcome: "failed", runs: 0, errors: [(error as Error).message] }),
        mergeResults: (_current, next) => next,
        runOnce: async () => await new Promise<Result>(() => { })
    });
    const timedOut = await timeoutCoordinator.run();
    assert.equal(timedOut.outcome, "failed");
    assert.match(timedOut.errors[0], /(?:Sync run timed out|同步运行超时)/);
    assert.equal(timeoutCoordinator.getState().isRunning, false);
}

async function testConflictPolicy() {
    const operation = {
        localTaskId: "local",
        type: "upsert" as const,
        createdAt: "2026-08-29T10:00:00Z",
        modifiedAt: "2026-08-29T12:00:00Z",
        attempts: 0
    };
    assert.equal(shouldPreferPendingLocalChange(operation, { modifiedTime: "2026-08-29T11:00:00Z" }), true);
    assert.equal(shouldPreferPendingLocalChange(operation, { modifiedTime: "2026-08-29T13:00:00Z" }), false);
    assert.equal(resolvePendingTaskConflict(operation, {}), "unresolvable");
    assert.equal(resolveWholeEntityConflict({ localModifiedAt: operation.modifiedAt, remoteModifiedAt: operation.modifiedAt }), "remote");
}

async function testUnifiedEngineScopeIsolation() {
    let taskRuns = 0;
    let noteRuns = 0;
    const engine = new UnifiedSyncEngine({
        taskScope: {
            runTaskScope: async () => {
                taskRuns++;
                return { outcome: "success", uploaded: 1, downloaded: 2, failedScopes: [], failedOperations: [], cleanupPerformed: true };
            }
        },
        noteScope: {
            syncNow: async () => {
                noteRuns++;
                throw new Error("note scope failed");
            }
        },
        shouldRunNotes: () => true
    });
    const all = await engine.run({ source: "manual", scope: "all" });
    assert.equal(all.outcome, "partial");
    assert.equal(all.uploaded, 1);
    assert.equal(all.downloaded, 2);
    assert.deepEqual(all.scopeResults?.map(scope => scope.key), ["tasks", "notes"]);
    const tasksOnly = await engine.run({ source: "manual", scope: "tasks" });
    assert.equal(tasksOnly.outcome, "success");
    assert.equal(taskRuns, 2);
    assert.equal(noteRuns, 1);
}

async function testPersistentOutboxState() {
    const host: any = { settings: { pendingSyncOperations: [] }, saveSettings: async () => { } };
    const outbox = new SyncOutbox(host);
    const task: any = { id: "local-1", didaId: "remote-1", projectId: "p1", title: "Task" };
    await outbox.enqueue(task, "upsert", { title: "Task" });
    const operation = outbox.list()[0];
    assert.equal(operation.state, "pending");
    assert.ok(operation.fingerprint);
    await outbox.markStarted(operation);
    assert.equal(operation.state, "uncertain");
    await outbox.markFailed(operation, new Error("network"));
    assert.equal(operation.state, "uncertain");
    assert.equal(operation.attempts, 1);
    assert.ok(operation.nextRetryAt);
}

async function testRemoteReconciler() {
    const completed: any = { id: "local-completed", didaId: "remote-completed", projectId: "p1", title: "completed", content: "", status: 0 };
    const deleted: any = { id: "local-deleted", didaId: "remote-deleted", projectId: "p1", title: "deleted", content: "", status: 0 };
    const active: any = { id: "local-active", didaId: "remote-active", projectId: "p1", title: "active", content: "", status: 0 };
    const abandoned: any = { id: "local-abandoned", didaId: "remote-abandoned", projectId: "p1", title: "abandoned", content: "", status: 0 };
    const alreadyAbandoned: any = { id: "local-already-abandoned", didaId: "remote-already-abandoned", projectId: "p1", title: "already abandoned", content: "", status: -1, abandoned: true };
    const metadata: Record<string, any> = {};
    const verifiedIds: string[] = [];
    const changed = await reconcileMissingRemoteTasks({
        localTasks: [completed, deleted, active, abandoned, alreadyAbandoned],
        activeRemoteTasks: [],
        hasPendingOperation: () => false,
        isNoteTask: () => false,
        getMeta: didaId => metadata[didaId] ||= { missingStreak: 0, lastSeenAt: null, lastMissingAt: null },
        fetchCompletedTasks: async () => [{ id: "remote-completed", completedTime: "2026-08-29T12:00:00Z" }],
        verifyTask: async task => {
            verifiedIds.push(String(task.didaId));
            if (task.didaId === "remote-deleted") return { kind: "not_found" };
            if (task.didaId === "remote-abandoned") return { kind: "abandoned", data: { id: task.didaId, status: -1 } };
            return { kind: "still_active", data: { id: task.didaId } };
        },
        verifyBudget: { value: 20 },
        now: new Date("2026-08-29T14:00:00Z")
    });
    assert.equal(changed, 3);
    assert.equal(completed.status, 2);
    assert.equal(completed.remoteDeleted, false);
    assert.equal(deleted.remoteDeleted, true);
    assert.equal(active.remoteDeleted, false);
    assert.equal(abandoned.status, -1);
    assert.equal(abandoned.abandoned, true);
    assert.equal(abandoned.remoteDeleted, false);
    assert.equal(alreadyAbandoned.remoteDeleted, undefined);
    assert.equal(verifiedIds.includes("remote-already-abandoned"), false);
    assert.equal(metadata["remote-active"].missingStreak, 0);
}

async function testDeletedTaskArchive() {
    const task: any = { id: "local-1", didaId: "remote-1", projectId: "p1", title: "gone", content: "", status: 0 };
    const now = new Date("2026-08-29T10:00:00Z");
    const archived = archiveDeletedTaskInto([], task, "local", now);
    assert.equal(archived.length, 1);
    assert.equal(archived[0].didaId, "remote-1");
    assert.equal(archived[0].deletedFrom, "local");
    assert.equal(archived[0].deletedAt, now.toISOString());
    // 同一 didaId 重复删除只保留一条，并且最新的一条在最前面。
    const again = archiveDeletedTaskInto(archived, task, "remote", new Date("2026-08-29T11:00:00Z"));
    assert.equal(again.length, 1);
    assert.equal(again[0].deletedFrom, "remote");
    // 超出上限时丢弃最旧的记录。
    let list: any[] = [];
    for (let i = 0; i < DELETED_TASK_ARCHIVE_LIMIT + 5; i++) {
        list = archiveDeletedTaskInto(list, { id: `local-${i}`, didaId: `remote-${i}`, title: `${i}` } as any, "local", now);
    }
    assert.equal(list.length, DELETED_TASK_ARCHIVE_LIMIT);
    assert.equal(list[0].didaId, `remote-${DELETED_TASK_ARCHIVE_LIMIT + 4}`);
}

async function run() {
    await testRunCoordinator();
    await testConflictPolicy();
    await testUnifiedEngineScopeIsolation();
    await testPersistentOutboxState();
    await testRemoteReconciler();
    await testDeletedTaskArchive();
    console.log("sync core module tests passed");
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
