/**
 * 按 key 的轻量 DOM 增量协调：视图把「本轮期望的 key + 节点」交给它，
 * 已有节点按顺序复用（只移动位置，不销毁重建），不在期望集合里的节点被移除，
 * 新 key 使用新节点。用于替代 container.empty() 整树重画。
 */
export interface KeyedNodeEntry {
    key: string;
    element: Element;
    /** 同一 key 可能同时对应多个节点（例如分组头 + 任务容器），靠 kind 区分。 */
    kind?: string;
}

export function reconcileKeyedChildren(
    container: Element,
    entries: KeyedNodeEntry[],
    options: { managedAttribute?: string } = {}
): void {
    const managedAttribute = options.managedAttribute || "data-keyed-managed";
    const existing = new Map<string, Element>();
    const existingAll: Element[] = [];
    for (const child of Array.from(container.children || []) as Element[]) {
        if (!child.hasAttribute(managedAttribute)) continue;
        existingAll.push(child);
        const composite = child.getAttribute("data-keyed-key") || "";
        if (composite) existing.set(composite, child);
    }

    const desired = new Set<Element>();
    const ordered: Element[] = [];
    for (const entry of entries) {
        const composite = entry.kind ? `${entry.kind}::${entry.key}` : entry.key;
        const existingEl = existing.get(composite);
        const element = existingEl || entry.element;
        if (!element.hasAttribute(managedAttribute)) element.setAttribute(managedAttribute, "1");
        element.setAttribute("data-keyed-key", composite);
        desired.add(element);
        if (!ordered.includes(element)) ordered.push(element);
    }

    let anchor: Element | null = container.firstElementChild;
    for (const element of ordered) {
        if (anchor === element) {
            anchor = anchor.nextElementSibling;
            continue;
        }
        container.insertBefore(element, anchor);
    }

    for (const child of existingAll) {
        if (!desired.has(child)) child.remove();
    }
}

/** 提取元素在当前容器里的 keyed 标记，用于调试/测试。 */
export function getKeyedChildren(container: Element): Element[] {
    return Array.from(container.children || []).filter((child) => child.hasAttribute("data-keyed-managed")) as Element[];
}
