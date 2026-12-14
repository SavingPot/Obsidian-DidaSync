import { strict as assert } from "assert";
import { buildDidaTaskDragPayload, buildDidaTaskFilterSets, buildDidaTaskTreeNodes, buildDidaTaskVisibleTaskKeys, getDidaTaskPath, normalizeDidaTaskCollapsedStates, orderDidaTaskChildrenUnderParents, resolveDidaTaskCollapsedState, sortDidaTasksForTree } from "../src/taskTree";
import { DidaTask } from "../src/types";

function task(id: string, title: string, parentId: string | null = null): DidaTask {
    return {
        id,
        didaId: id,
        title,
        content: "",
        status: 0,
        projectId: "p1",
        projectName: "项目",
        parentId
    };
}

{
    const tasks = [
        task("root", "主任务"),
        task("child-a", "子任务 A", "root"),
        task("child-b", "子任务 B", "root"),
        task("grand", "孙任务", "child-a")
    ];
    const tree = buildDidaTaskTreeNodes(tasks);
    assert.equal(tree.length, 1);
    assert.equal(tree[0].children.length, 2);
    assert.equal(tree[0].children[0].children[0].task.title, "孙任务");
}

{
    const tasks = [
        task("root", "主任务"),
        task("child", "子任务", "root"),
        task("grand", "孙任务", "child")
    ];
    const payload = buildDidaTaskDragPayload(tasks[1], tasks);
    const lines = payload.split("\n");
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith("- [ ] 子任务 "));
    assert.ok(lines[1].startsWith("\t- [ ] 孙任务 "));
    assert.ok(!payload.includes("主任务"));
}

{
    const tasks = [
        task("root", "主任务"),
        task("child", "子任务", "root"),
        task("grand", "孙任务", "child")
    ];
    assert.equal(getDidaTaskPath(tasks[2], tasks), "主任务 / 子任务 / 孙任务");
}

{
    const parent = task("local-parent", "父任务");
    parent.didaId = "remote-parent";
    const child = task("child", "旧子任务", "local-parent");
    const tasks = [parent, child];
    const tree = buildDidaTaskTreeNodes(tasks);
    assert.equal(tree.length, 1);
    assert.equal(tree[0].task.title, "父任务");
    assert.equal(tree[0].children.length, 1);
    assert.equal(tree[0].children[0].task.title, "旧子任务");
    assert.equal(getDidaTaskPath(child, tasks), "父任务 / 旧子任务");
}

{
    const parent = task("local-parent", "父任务");
    parent.didaId = "remote-parent";
    const child = task("child", "旧子任务", "local-parent");
    const payload = buildDidaTaskDragPayload(parent, [parent, child]);
    assert.ok(payload.includes("父任务"));
    assert.ok(payload.includes("旧子任务"));
    assert.equal(payload.split("\n").length, 2);
}

{
    const a = task("a", "A", "b");
    const b = task("b", "B", "a");
    const payload = buildDidaTaskDragPayload(a, [a, b]);
    assert.equal(payload.split("\n").length, 2);
}

{
    const tasks = [
        task("a", "A"),
        task("b", "B", "a"),
        task("c", "C", "b")
    ];
    const sets = buildDidaTaskFilterSets(tasks, [tasks[2]]);
    assert.deepEqual(Array.from(sets.matchedTaskKeys), ["c"]);
    assert.deepEqual(Array.from(sets.renderableTaskKeys), ["c", "b", "a"]);
}

{
    const tasks = [
        task("root", "主任务"),
        task("child", "子任务", "root"),
        task("grand", "孙任务", "child")
    ];
    const visible = buildDidaTaskVisibleTaskKeys(tasks, {
        collapsedTaskKeys: new Set(["root"])
    });
    assert.deepEqual(Array.from(visible), ["root"]);
}

{
    const tasks = [
        task("root", "主任务"),
        task("child", "子任务", "root"),
        task("grand", "孙任务", "child")
    ];
    const visible = buildDidaTaskVisibleTaskKeys(tasks, {
        collapsedTaskKeys: new Set(["root"]),
        forceExpandedTaskKeys: new Set(["root", "child", "grand"])
    });
    assert.deepEqual(Array.from(visible), ["root", "child", "grand"]);
}

{
    const parent = task("root", "主任务");
    const child = task("child", "子任务", "root");
    assert.equal(resolveDidaTaskCollapsedState(parent, 1, {}), true);
    assert.equal(resolveDidaTaskCollapsedState(parent, 1, { root: false }), false);
    assert.equal(resolveDidaTaskCollapsedState(child, 0, { child: true }), false);
}

{
    const tasks = [
        task("root", "主任务"),
        task("child", "子任务", "root"),
        task("leaf", "叶子任务")
    ];
    const normalized = normalizeDidaTaskCollapsedStates(tasks, {
        root: false,
        child: true,
        ghost: true,
        leaf: true
    });
    assert.deepEqual(normalized, { root: false });
}

{
    const parent = task("local-parent", "父任务");
    parent.didaId = "remote-parent";
    const child = task("child", "子任务", "local-parent");
    const normalized = normalizeDidaTaskCollapsedStates([parent, child], {
        "local-parent": false
    });
    assert.deepEqual(normalized, { "remote-parent": false });
}

{
    // 无日期任务按 sortOrder 升序（滴答手动顺序），缺失的排在最后
    const a = task("a", "A");
    const b = task("b", "B");
    const c = task("c", "C");
    const local = task("d", "D");
    a.sortOrder = -8647467291534950338;
    b.sortOrder = -8647467291534900000;
    c.sortOrder = -8647467291534000000;
    const sorted = sortDidaTasksForTree([b, local, c, a]);
    assert.deepEqual(sorted.map(t => t.title), ["A", "B", "C", "D"]);
}

{
    // 时间顺序优先：即使 sortOrder 相反，有日期的任务按开始/到期时间升序，无日期的排最后
    const later = task("later", "Later", null);
    const earlier = task("earlier", "Earlier", null);
    const undated = task("undated", "Undated", null);
    later.startDate = "2026-12-14T09:00:00";
    later.sortOrder = -10;
    earlier.dueDate = "2026-12-14T08:00:00";
    earlier.sortOrder = 10;
    const sortedByTime = sortDidaTasksForTree([later, undated, earlier]);
    assert.deepEqual(sortedByTime.map(t => t.title), ["Earlier", "Later", "Undated"]);

    // 同一时间点再看 sortOrder
    const x = task("x", "X", null);
    const y = task("y", "Y", null);
    x.startDate = "2026-12-14";
    y.startDate = "2026-12-14";
    x.sortOrder = 5;
    y.sortOrder = 1;
    assert.deepEqual(sortDidaTasksForTree([x, y]).map(t => t.title), ["Y", "X"]);
}

{
    // 官方按日期排序：同一天里定时任务排在全天任务之前（即使全天是 0 点）
    const allDay = task("all-day", "All day", null);
    const timed = task("timed", "Timed", null);
    allDay.startDate = "2026-12-14";
    allDay.dueDate = "2026-12-14";
    allDay.isAllDay = true;
    allDay.sortOrder = -100;
    timed.startDate = "2026-12-14T09:00:00";
    timed.dueDate = "2026-12-14T10:00:00";
    timed.isAllDay = false;
    assert.deepEqual(sortDidaTasksForTree([allDay, timed]).map(t => t.title), ["Timed", "All day"]);

    // 同起点的全天任务再按截止日期（跨多天的范围排在单天后面）
    const single = task("single", "Single", null);
    const span = task("span", "Span", null);
    single.startDate = "2026-12-15";
    single.dueDate = "2026-12-15";
    single.isAllDay = true;
    span.startDate = "2026-12-15";
    span.dueDate = "2026-12-17";
    span.isAllDay = true;
    assert.deepEqual(sortDidaTasksForTree([span, single]).map(t => t.title), ["Single", "Span"]);
}

{
    // 子任务紧跟父任务：父任务按它在原数组里的根位置提前，子任务跟随（含多层）
    const root = task("root", "Root");
    const childA = task("child-a", "Child A", "root");
    const grand = task("grand", "Grand", "child-a");
    const other = task("other", "Other");
    const ordered = orderDidaTaskChildrenUnderParents([childA, root, grand, other]);
    assert.deepEqual(ordered.map(t => t.title), ["Root", "Child A", "Grand", "Other"]);

    // 父任务不在列表里时子任务保持原位
    const lonely = task("lonely", "Lonely", "missing-parent");
    const after = task("after", "After");
    assert.deepEqual(orderDidaTaskChildrenUnderParents([lonely, after]).map(t => t.title), ["Lonely", "After"]);

    // 兄弟子任务保持原顺序；无父子关系时直接返回原数组
    const siblingB = task("sibling-b", "Sibling B", "root");
    const orderedSiblings = orderDidaTaskChildrenUnderParents([root, siblingB, childA]);
    assert.deepEqual(orderedSiblings.map(t => t.title), ["Root", "Sibling B", "Child A"]);
    const plain = [task("x1", "X1"), task("x2", "X2")];
    assert.equal(orderDidaTaskChildrenUnderParents(plain), plain);

    // 父子关系成环时按原顺序兜底，不丢任务
    const cycleA = task("cycle-a", "Cycle A", "cycle-b");
    const cycleB = task("cycle-b", "Cycle B", "cycle-a");
    assert.deepEqual(orderDidaTaskChildrenUnderParents([cycleA, cycleB]).map(t => t.title), ["Cycle A", "Cycle B"]);
}

console.log("taskTree tests passed");
