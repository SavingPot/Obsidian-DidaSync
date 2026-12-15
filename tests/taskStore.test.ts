const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = (Module as any)._load;
const obsidianMock = {
    Platform: { isMobile: false },
    setIcon: () => { },
    Notice: class { },
    Menu: class { },
    setTooltip: () => { }
};
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") return obsidianMock;
    return originalLoad.call(this, request, parent, isMain);
};

class FakeNode {
    parent: FakeElement | null = null;
    constructor(public nodeType: number, public content = "") { }
    get textContent(): string { return this.content; }
    set textContent(value: string) { this.content = String(value ?? ""); }
}

class FakeElement extends FakeNode {
    attrs = new Map<string, string>();
    children: FakeNode[] = [];
    className = "";
    style = { setProperty: () => { } };
    constructor(public tagName = "div") { super(1); }
    get firstChild(): FakeNode | null { return this.children[0] || null; }
    get firstElementChild(): FakeElement | null {
        return (this.children.find(c => c instanceof FakeElement) as FakeElement | undefined) || null;
    }
    get nextElementSibling(): FakeElement | null {
        if (!this.parent) return null;
        const siblings = this.parent.children.filter(c => c instanceof FakeElement) as FakeElement[];
        const index = siblings.indexOf(this);
        return index >= 0 ? siblings[index + 1] || null : null;
    }
    get childrenElements(): FakeElement[] { return this.children.filter(c => c instanceof FakeElement) as FakeElement[]; }
    hasAttribute(name: string): boolean { return this.attrs.has(name); }
    getAttribute(name: string): string | null { return this.attrs.has(name) ? this.attrs.get(name)! : null; }
    setAttribute(name: string, value: string): void { this.attrs.set(name, String(value)); }
    removeAttribute(name: string): void { this.attrs.delete(name); }
    appendChild<T extends FakeNode>(node: T): T {
        if (node.parent) node.parent.removeChild(node);
        node.parent = this;
        this.children.push(node);
        return node;
    }
    insertBefore<T extends FakeNode>(node: T, ref: FakeNode | null): T {
        if (node.parent) node.parent.removeChild(node);
        node.parent = this;
        if (!ref) { this.children.push(node); return node; }
        const index = this.children.indexOf(ref);
        if (index === -1) this.children.push(node);
        else this.children.splice(index, 0, node);
        return node;
    }
    removeChild(node: FakeNode): void {
        const index = this.children.indexOf(node);
        if (index >= 0) this.children.splice(index, 1);
        node.parent = null;
    }
    remove(): void { this.parent?.removeChild(this); }
    addClass(...names: string[]): void {
        const set = new Set((this.className || "").split(/\s+/).filter(Boolean));
        names.forEach(name => name.split(/\s+/).filter(Boolean).forEach(item => set.add(item)));
        this.className = Array.from(set).join(" ");
    }
    removeClass(...names: string[]): void {
        const set = new Set((this.className || "").split(/\s+/).filter(Boolean));
        names.forEach(name => set.delete(name));
        this.className = Array.from(set).join(" ");
    }
    classList = {
        contains: (name: string) => (this.className || "").split(/\s+/).includes(name),
        add: (...names: string[]) => this.addClass(...names),
        remove: (...names: string[]) => this.removeClass(...names),
        toggle: (name: string, force?: boolean) => {
            const has = this.classList.contains(name);
            const next = force === undefined ? !has : force;
            if (next) this.addClass(name); else this.removeClass(name);
            return next;
        }
    };
    createSpan(options?: any): FakeElement {
        const el = new FakeElement("span");
        if (options?.cls) el.className = options.cls;
        if (options?.text !== undefined) el.textContent = options.text;
        this.appendChild(el);
        return el;
    }
    createEl(tag: string, options?: any): FakeElement {
        const el = new FakeElement(tag);
        if (options?.cls) el.className = options.cls;
        if (options?.text !== undefined) el.textContent = options.text;
        this.appendChild(el);
        return el;
    }
    get textContent(): string {
        if (!this.children.length) return this._text || "";
        return this.children.map(c => c.textContent).join("");
    }
    set textContent(value: string) {
        this.children.forEach(c => { c.parent = null; });
        this.children = [];
        this._text = String(value ?? "");
        if (this._text) this.appendChild(new FakeNode(3, this._text));
    }
    _text = "";
}

function createDocumentStub() {
    return {
        createTextNode: (text: string) => new FakeNode(3, text),
        createElement: (tag: string) => new FakeElement(tag)
    };
}

async function run() {
    try {
        (globalThis as any).document = createDocumentStub();
        const { TaskStore, buildTaskSignature } = require("../src/taskStore");
        const { reconcileKeyedChildren } = require("../src/domReconciler");
        const viewModel = require("../src/taskViewModel");
        const { renderTaskTitleContent, clearElement } = require("../src/taskCardRenderer");

        // ---- TaskStore: 首次同步 / 无变化不通知 / 原地修改检测 ----
        const store = new TaskStore();
        const deltas: any[] = [];
        const keyEvents: Array<{ key: string; status: number }> = [];
        const unsubscribe = store.subscribe((delta: any) => deltas.push(delta));
        const t1: any = { id: "id-1", didaId: "dida-1", title: "任务一", status: 0, tags: ["a"] };
        const t2: any = { id: "id-2", didaId: null, title: "任务二", status: 0 };

        let delta = store.syncTasks([t1, t2]);
        assert.equal(delta.revision, 1);
        assert.deepEqual(delta.order, ["dida-1", "id-2"]);
        assert.equal(delta.changes.length, 2);
        assert.ok(delta.changes.every((c: any) => c.kind === "added"));
        assert.equal(store.getTaskCount(), 2);
        assert.equal(store.getTask("dida-1"), t1);
        assert.equal(store.hasTask("id-2"), true);

        delta = store.syncTasks([t1, t2]);
        assert.equal(delta.revision, 1);
        assert.equal(delta.changes.length, 0);
        assert.equal(delta.orderChanged, false);
        assert.equal(deltas.length, 1);
        store.subscribeTask("dida-1", (task: any) => keyEvents.push({ key: "dida-1", status: task ? task.status : -1 }));

        t1.title = "任务一（改）";
        t1.originalIndex = 99; // 运行时临时字段不计入签名
        delta = store.syncTasks([t1, t2]);
        assert.equal(delta.revision, 2);
        assert.equal(delta.changes.length, 1);
        assert.equal(delta.changes[0].key, "dida-1");
        assert.equal(delta.changes[0].kind, "updated");
        assert.equal(delta.changedKeys.size, 1);
        assert.equal(deltas.length, 2);
        assert.deepEqual(keyEvents, [{ key: "dida-1", status: 0 }]);
        assert.equal(keyEvents.length, 1);
        assert.equal(buildTaskSignature({ a: 1, b: 2 }), buildTaskSignature({ b: 2, a: 1 }));

        // 仅顺序变化：只标记 orderChanged
        delta = store.syncTasks([t2, t1]);
        assert.equal(delta.changes.length, 0);
        assert.equal(delta.orderChanged, true);
        assert.deepEqual(delta.order, ["id-2", "dida-1"]);

        // 删除：previous 保留
        delta = store.syncTasks([t2]);
        assert.equal(delta.changes.length, 1);
        assert.equal(delta.changes[0].kind, "removed");
        assert.equal(delta.changes[0].previous, t1);
        assert.equal(delta.changes[0].task, null);

        // notifyTaskChanged：原地改字段后手动发布，只通知该 key；未变不通知
        t2.priority = 5;
        const notified = store.notifyTaskChanged("id-2");
        assert.ok(notified);
        assert.equal(notified.changedKeys.has("id-2"), true);
        assert.equal(store.notifyTaskChanged("id-2"), null);

        unsubscribe();
        const before = deltas.length;
        t2.title = "不再通知";
        store.syncTasks([t2]);
        assert.equal(deltas.length, before);

        // ---- 共享视图模型 ----
        assert.equal(viewModel.getTaskPriorityBucket(5), 5);
        assert.equal(viewModel.getTaskPriorityBucket(4), 3);
        assert.equal(viewModel.getTaskPriorityBucket(1), 1);
        assert.equal(viewModel.getTaskPriorityBucket(undefined), 0);
        assert.equal(viewModel.getTaskPriorityClassName(5), "dida-priority-high");
        const withItems: any = {
            id: "p", didaId: "p", status: 0, title: "父任务", tags: ["x", " ", "y"],
            items: [{ status: 1 }, { status: 0 }, { status: 1 }],
            startDate: "2026-06-26T09:00:00.000Z", dueDate: "2026-06-28T09:00:00.000Z"
        };
        assert.deepEqual(viewModel.getTaskCheckItemsProgress(withItems), { done: 2, total: 3, ratio: 2 / 3 });
        assert.deepEqual(viewModel.getVisibleTaskTags(withItems), ["x", "y"]);
        const children: any[] = [
            { id: "c1", didaId: "c1", parentId: "p", status: 2, title: "子1" },
            { id: "c2", didaId: "c2", parentId: "p", status: 0, title: "子2" },
            { id: "c3", didaId: "c3", parentId: "p", status: 0, title: "子3", abandoned: true, deletedAt: "2026-01-01" }
        ];
        const summary = viewModel.getTaskChildSummary(withItems, [withItems, ...children], {});
        assert.equal(summary.total, 2);
        assert.equal(summary.completed, 1);
        assert.equal(summary.children.length, 2);
        const span = viewModel.getTaskDateSpan(withItems);
        assert.ok(span);
        assert.equal(span.dueTime - span.startTime, 2 * 24 * 60 * 60 * 1000);
        const localTime = new Date(2026, 5, 26, 10, 30).toISOString();
        const sameDay: any = { id: "s", dueDate: localTime, startDate: localTime };
        assert.equal(viewModel.getTaskRowTimeLabel(sameDay, { allDayLabel: "全天" }), "10:30");
        assert.equal(viewModel.taskMatchesSearchQuery(withItems, "父任务", "清单"), true);
        assert.equal(viewModel.taskMatchesSearchQuery(withItems, "不存在", "清单"), false);
        const sorted = viewModel.sortTasksForQuadrant([
            { id: "late", priority: 1, dueDate: "2026-06-30T00:00:00.000Z" },
            { id: "none", priority: 0 },
            { id: "early", priority: 5, dueDate: "2026-06-20T00:00:00.000Z" }
        ] as any[]);
        assert.deepEqual(sorted.map((t: any) => t.id), ["early", "late", "none"]);

        // ---- 按 key 增量协调 ----
        const container = new FakeElement("div");
        const a = new FakeElement("div");
        const b = new FakeElement("div");
        reconcileKeyedChildren(container, [
            { key: "a", kind: "row", element: a },
            { key: "b", kind: "row", element: b }
        ]);
        assert.deepEqual(container.childrenElements, [a, b]);
        assert.equal(a.getAttribute("data-keyed-managed"), "1");
        assert.equal(a.getAttribute("data-keyed-key"), "row::a");
        const c = new FakeElement("div");
        reconcileKeyedChildren(container, [
            { key: "b", kind: "row", element: new FakeElement("div") },
            { key: "c", kind: "row", element: c }
        ]);
        // 已有 key 复用旧节点（ignore 新传入的 element），顺序按期望更新，多余节点移除
        assert.deepEqual(container.childrenElements, [b, c]);
        assert.equal(container.childrenElements[0], b);
        assert.equal(a.parent, null);

        // ---- 公共标题渲染 ----
        const title = new FakeElement("span");
        title.appendChild(new FakeElement("em"));
        renderTaskTitleContent(title, "看 #标签 [^1] 完");
        assert.ok(!title.childrenElements.some(el => el.tagName === "em"));
        const tagEl = title.childrenElements.find(el => el.className === "dida-task-tag");
        const footnoteEl = title.childrenElements.find(el => el.tagName === "sup");
        assert.equal(tagEl?.textContent, "#标签");
        assert.equal(footnoteEl?.textContent, "[1]");
        assert.equal(title.textContent, "看 #标签 [1] 完");
        clearElement(title);
        assert.equal(title.children.length, 0);

        console.log("TaskStore architecture tests passed");
    } finally {
        (Module as any)._load = originalLoad;
    }
}

run().catch((error: any) => {
    console.error(error);
    process.exitCode = 1;
});

export { };
