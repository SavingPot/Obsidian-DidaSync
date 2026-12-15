import { MessageKey, MessageParams } from "../i18n";
import { INBOX_PROJECT_NAME } from "../types";

const INBOX_PROBE_TIMEOUT_MS = 12000;

export interface ProjectTaskSnapshot {
    tasks: any[];
    successfulProjectIds: string[];
    failures: string[];
}

export interface InboxTaskSnapshot {
    tasks: any[];
    succeeded: boolean;
    failure?: string;
    /** 收集箱项目元数据（名称、归档状态等；颜色不取，开放 API 不提供收集箱颜色）。 */
    project?: any;
    /** 从收集箱响应或任务里发现的真实远端收集箱 id。 */
    discoveredInboxProjectId?: string;
}

interface TaskRemoteSnapshotLoaderHost {
    apiClient: {
        buildApiUrl(path: string): string;
        makeAuthenticatedRequest(url: string): Promise<any>;
    };
    t(key: MessageKey, params?: MessageParams): string;
}

export class TaskRemoteSnapshotLoader {
    constructor(private host: TaskRemoteSnapshotLoaderHost) { }

    async fetchProjects(
        projects: any[],
        projectMap: Map<string, any>,
        normalizeProjectId: (projectId: string) => string
    ): Promise<ProjectTaskSnapshot> {
        const tasks: any[] = [];
        const successfulProjectIds: string[] = [];
        const failures: string[] = [];
        let cursor = 0;
        const workers = Array.from({ length: Math.min(4, projects.length) }, async () => {
            while (cursor < projects.length) {
                const project = projects[cursor++];
                const projectId = normalizeProjectId(project.id);
                const fetched = await this.fetchFirstValid([
                    `/project/${project.id}/task`,
                    `/project/${project.id}/data`,
                    `/task?projectId=${project.id}`
                ]);
                if (!fetched.succeeded) {
                    failures.push(`project:${project.id}：${fetched.failure}`);
                    continue;
                }
                const display = projectMap.get(projectId);
                for (const task of fetched.tasks) {
                    task.projectId = projectId;
                    task.projectName = projectId === "inbox" ? INBOX_PROJECT_NAME : project.name;
                    task.projectColor = display?.color;
                    task.projectClosed = display?.closed;
                    task.projectViewMode = display?.viewMode;
                    task.projectKind = display?.kind;
                    task.projectPermission = display?.permission;
                    tasks.push(task);
                }
                successfulProjectIds.push(projectId);
            }
        });
        await Promise.all(workers);
        return { tasks, successfulProjectIds, failures };
    }

    async fetchInbox(
        remoteInboxProjectId: string,
        project: any,
        normalizeProjectId: (projectId: string) => string,
        isInboxProjectId: (projectId: string | undefined) => boolean
    ): Promise<InboxTaskSnapshot> {
        // TickTick/Dida 的 /project 列表通常不包含收集箱，且真实 id（inbox<userId>）
        // 不一定能走 /project/{id}/data；官方路径必须优先尝试 /project/inbox/data。
        // 收集箱颜色不从云端获取（开放 API 不提供，界面用设置里的手动颜色），
        // 所以拿到任务即停止，不再为颜色继续探测。
        const ids: string[] = [];
        const addId = (value: unknown) => {
            const id = typeof value === "string" ? value.trim() : "";
            if (!id || !isInboxProjectId(id)) return;
            if (!ids.some(existing => existing.toLowerCase() === id.toLowerCase())) ids.push(id);
        };
        addId("inbox");
        addId(remoteInboxProjectId);

        const paths: string[] = [];
        ids.forEach(id => {
            const encoded = this.encodePathSegment(id);
            paths.push(
                `/project/${encoded}/data`,
                `/project/${encoded}`,
                `/project/${encoded}/task`,
                `/task?projectId=${encoded}`
            );
        });
        paths.push("/task");

        let tasks: any[] | null = null;
        let metadata: any = project ? { ...project } : null;
        let discoveredInboxProjectId = "";
        let lastFailure = this.host.t("error.snapshotFetchFailed");

        for (const path of paths) {
            const probe = await this.probeInboxEndpoint(path, isInboxProjectId);
            if (probe.discoveredInboxProjectId) discoveredInboxProjectId = probe.discoveredInboxProjectId;
            metadata = this.mergeProjectInfo(metadata, probe.project);
            if (tasks === null && probe.tasks !== null) tasks = probe.tasks;
            if (probe.succeeded) lastFailure = "";
            else if (probe.failure) lastFailure = probe.failure;

            if (probe.networkFailure) break;
            if (tasks !== null) break;
        }

        if (tasks === null) {
            return { tasks: [], succeeded: false, failure: `inbox：${lastFailure || this.host.t("error.snapshotFetchFailed")}` };
        }

        if (!discoveredInboxProjectId) {
            for (const task of tasks) {
                const projectId = typeof task?.projectId === "string" ? task.projectId.trim() : "";
                if (projectId && projectId !== "inbox" && isInboxProjectId(projectId)) {
                    discoveredInboxProjectId = projectId;
                    break;
                }
            }
        }

        const safeTasks = tasks.filter(task => !!task && typeof task === "object");
        const effectiveProject = this.mergeProjectInfo(metadata, {
            id: "inbox",
            name: INBOX_PROJECT_NAME
        }) || { id: "inbox", name: INBOX_PROJECT_NAME };

        for (const task of safeTasks) {
            task.projectId = normalizeProjectId(task.projectId);
            task.projectName = INBOX_PROJECT_NAME;
            task.projectClosed = effectiveProject?.closed;
            task.projectViewMode = effectiveProject?.viewMode;
            task.projectKind = effectiveProject?.kind;
            task.projectPermission = effectiveProject?.permission;
        }

        return {
            tasks: safeTasks,
            succeeded: true,
            project: { ...effectiveProject, id: "inbox" },
            discoveredInboxProjectId
        };
    }

    private async probeInboxEndpoint(
        path: string,
        isInboxProjectId: (projectId: string | undefined) => boolean
    ): Promise<{ tasks: any[] | null; project: any | null; discoveredInboxProjectId: string; succeeded: boolean; failure: string; networkFailure: boolean }> {
        const empty = { tasks: null, project: null, discoveredInboxProjectId: "", succeeded: false, failure: "", networkFailure: false };
        try {
            const response = await this.withProbeTimeout(this.host.apiClient.makeAuthenticatedRequest(this.host.apiClient.buildApiUrl(path)));
            if (!response?.ok) {
                return { ...empty, failure: `HTTP ${response?.status || "?"}` };
            }
            const payload = await this.withProbeTimeout(response.json());
            const tasks = this.extractTasksFromPayload(payload);
            const project = this.extractProjectInfo(payload, path, isInboxProjectId);
            if (!tasks && !project) {
                return { ...empty, failure: this.host.t("error.snapshotInvalidResponse", { status: response.status }) };
            }
            const discoveredInboxProjectId = this.extractInboxProjectId(project, tasks, isInboxProjectId);
            return {
                tasks,
                project,
                discoveredInboxProjectId,
                succeeded: true,
                failure: "",
                networkFailure: false
            };
        } catch (error) {
            const failure = error instanceof Error ? error.message : String(error);
            return { ...empty, failure, networkFailure: this.isNetworkLikeFailure(failure) };
        }
    }

    private async withProbeTimeout<T>(promise: Promise<T>): Promise<T> {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
            return await Promise.race([
                promise,
                new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(() => reject(new Error(this.host.t("error.requestTimeout", {
                        seconds: Math.round(INBOX_PROBE_TIMEOUT_MS / 1000)
                    }))), INBOX_PROBE_TIMEOUT_MS);
                })
            ]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private encodePathSegment(value: string): string {
        try {
            return encodeURIComponent(value);
        } catch (_error) {
            return value;
        }
    }

    private isNetworkLikeFailure(message: string): boolean {
        return /timeout|timed out|network|aborted|dns|econn|fetch failed|请求超时|网络请求错误/i.test(message || "");
    }

    private extractTasksFromPayload(payload: any): any[] | null {
        if (Array.isArray(payload)) return payload;
        const sources = [payload, payload?.data, payload?.result, payload?.payload];
        for (const source of sources) {
            if (!source || typeof source !== "object" || Array.isArray(source)) continue;
            if (Array.isArray(source.tasks)) return source.tasks;
            if (Array.isArray(source.data)) return source.data;
        }
        return null;
    }

    private extractProjectInfo(payload: any, path: string, isInboxProjectId: (projectId: string | undefined) => boolean): any | null {
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
        const candidates: any[] = [];
        const addCandidate = (value: any) => {
            if (Array.isArray(value)) {
                value.forEach(item => this.isProjectShape(item) && candidates.push(item));
                return;
            }
            if (this.isProjectShape(value)) candidates.push(value);
        };

        addCandidate(payload.project);
        addCandidate(payload.inbox);
        addCandidate(payload.projects);
        addCandidate(payload.projectList);
        addCandidate(payload.data?.project);
        addCandidate(payload.data?.inbox);
        addCandidate(payload.data?.projects);
        addCandidate(payload.data?.projectList);

        if (/^\/project\/[^/?]+$/.test(path)) {
            addCandidate(payload.data);
            addCandidate(payload);
        }

        const inboxCandidate = candidates.find(candidate => this.isInboxProjectEntry(candidate, isInboxProjectId));
        if (inboxCandidate) return inboxCandidate;
        return candidates.length === 1 ? candidates[0] : null;
    }

    private isProjectShape(value: any): boolean {
        if (!value || typeof value !== "object" || Array.isArray(value)) return false;
        if (value.title !== undefined || value.tasks !== undefined || value.items !== undefined || value.columns !== undefined) return false;
        const hasName = typeof value.name === "string" && value.name.trim() !== "";
        const hasColor = typeof value.color === "string" && value.color.trim() !== "";
        const hasProjectMetadata = value.kind !== undefined || value.viewMode !== undefined || value.closed !== undefined;
        return hasName || hasColor || (typeof value.id === "string" && value.id.trim() !== "" && hasProjectMetadata);
    }

    private isInboxProjectEntry(value: any, isInboxProjectId: (projectId: string | undefined) => boolean): boolean {
        if (!value || typeof value !== "object") return false;
        const id = typeof value.id === "string" ? value.id.trim() : "";
        if (id && isInboxProjectId(id)) return true;
        const name = typeof value.name === "string" ? value.name.trim() : "";
        return name === INBOX_PROJECT_NAME || name.toLowerCase() === "inbox";
    }

    private extractInboxProjectId(project: any, tasks: any[] | null, isInboxProjectId: (projectId: string | undefined) => boolean): string {
        const projectId = typeof project?.id === "string" ? project.id.trim() : "";
        if (projectId && projectId !== "inbox" && isInboxProjectId(projectId)) return projectId;
        for (const task of tasks || []) {
            const taskProjectId = typeof task?.projectId === "string" ? task.projectId.trim() : "";
            if (taskProjectId && taskProjectId !== "inbox" && isInboxProjectId(taskProjectId)) return taskProjectId;
        }
        return "";
    }

    private mergeProjectInfo(base: any, incoming: any): any {
        if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
            return base ? { ...base } : null;
        }
        const result: any = base && typeof base === "object" && !Array.isArray(base) ? { ...base } : {};
        const textKeys = ["id", "name", "groupId", "viewMode", "permission", "kind"];
        for (const key of textKeys) {
            const value = typeof incoming[key] === "string" ? incoming[key].trim() : "";
            if (value) result[key] = value;
        }
        if (typeof incoming.closed === "boolean") result.closed = incoming.closed;
        return result;
    }

    private async fetchFirstValid(paths: string[], filterTask?: (projectId: string | undefined) => boolean) {
        let failure = this.host.t("error.snapshotFetchFailed");
        for (const path of paths) {
            try {
                const response = await this.host.apiClient.makeAuthenticatedRequest(this.host.apiClient.buildApiUrl(path));
                if (!response.ok) {
                    failure = `HTTP ${response.status}`;
                    continue;
                }
                const payload = await response.json();
                let tasks: any[] | null = null;
                if (Array.isArray(payload)) tasks = payload;
                else if (Array.isArray(payload?.tasks)) tasks = payload.tasks;
                else if (Array.isArray(payload?.data)) tasks = payload.data;
                if (!tasks) {
                    failure = this.host.t("error.snapshotInvalidResponse", { status: response.status });
                    continue;
                }
                const project = payload && typeof payload === "object" && !Array.isArray(payload)
                    ? (payload.project && typeof payload.project === "object"
                        ? payload.project
                        : (payload.data?.project && typeof payload.data.project === "object" ? payload.data.project : null))
                    : null;
                if (path === "/task" && filterTask) tasks = tasks.filter(task => filterTask(task.projectId));
                return { tasks, succeeded: true, failure: "", project };
            } catch (error) {
                failure = error instanceof Error ? error.message : String(error);
            }
        }
        return { tasks: [] as any[], succeeded: false, failure };
    }
}
