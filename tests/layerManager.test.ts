import { strict as assert } from "assert";

import {
    HOST_LAYER_Z,
    LAYER_OPEN_BODY_CLASS,
    LAYER_TOP_Z_CSS_VAR,
    LAYER_Z,
    LayerManager,
    isHostOverlayTarget
} from "../src/layerManager";

class FakeClassList {
    private set = new Set<string>();

    add(...names: string[]) {
        names.forEach((name) => {
            name.split(/\s+/).filter(Boolean).forEach((item) => this.set.add(item));
        });
    }

    remove(...names: string[]) {
        names.forEach((name) => this.set.delete(name));
    }

    contains(name: string) {
        return this.set.has(name);
    }

    toString() {
        return Array.from(this.set).join(" ");
    }
}

class FakeStyle {
    zIndex = "";
    private props = new Map<string, string>();

    setProperty(name: string, value: string) {
        this.props.set(name, value);
    }

    removeProperty(name: string) {
        this.props.delete(name);
    }

    getPropertyValue(name: string) {
        return this.props.get(name) || "";
    }
}

class FakeElement {
    children: FakeElement[] = [];
    parent: FakeElement | null = null;
    className = "";
    classList = new FakeClassList();
    style = new FakeStyle();
    attributes = new Map<string, string>();
    listeners = new Map<string, Set<(event: any) => void>>();

    constructor(className = "") {
        this.className = className;
    }

    get previousElementSibling(): FakeElement | null {
        if (!this.parent) return null;
        const siblings = this.parent.children;
        const index = siblings.indexOf(this);
        return index > 0 ? siblings[index - 1] : null;
    }

    appendChild(child: FakeElement) {
        child.parent = this;
        this.children.push(child);
        return child;
    }

    remove() {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter((child) => child !== this);
        this.parent = null;
    }

    contains(target: FakeElement | null): boolean {
        let current: FakeElement | null = target;
        while (current) {
            if (current === this) return true;
            current = current.parent;
        }
        return false;
    }

    matchesSelector(selector: string): boolean {
        const trimmed = selector.trim();
        if (!trimmed) return false;
        if (trimmed.startsWith(".")) {
            return trimmed
                .slice(1)
                .split(".")
                .every((cls) => cls.split(/\s+/).every((part) => this.className.split(/\s+/).includes(part)));
        }
        return this.className.split(/\s+/).includes(trimmed);
    }

    closest(selector: string): FakeElement | null {
        const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
        let current: FakeElement | null = this;
        while (current) {
            if (parts.some((part) => current!.matchesSelector(part))) return current;
            current = current.parent;
        }
        return null;
    }

    querySelector(selector: string): FakeElement | null {
        const parts = selector.split(",").map((part) => part.trim()).filter(Boolean);
        const walk = (node: FakeElement): FakeElement | null => {
            if (parts.some((part) => node.matchesSelector(part))) return node;
            for (const child of node.children) {
                const found = walk(child);
                if (found) return found;
            }
            return null;
        };
        for (const child of this.children) {
            const found = walk(child);
            if (found) return found;
        }
        return null;
    }

    addEventListener(type: string, listener: (event: any) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
    }

    removeEventListener(type: string, listener: (event: any) => void) {
        this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string, event: any = {}) {
        const target = event.target ?? this;
        event.target = target;
        for (const listener of Array.from(this.listeners.get(type) || [])) listener(event);
    }

    listenerCount(type: string) {
        return this.listeners.get(type)?.size || 0;
    }
}

class FakeDocument {
    body = new FakeElement("body");
    visibilityState = "visible";
    defaultView: FakeWindow | null = null;
    listeners = new Map<string, Set<(event: any) => void>>();

    addEventListener(type: string, listener: (event: any) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
    }

    removeEventListener(type: string, listener: (event: any) => void) {
        this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string, event: any = {}) {
        for (const listener of Array.from(this.listeners.get(type) || [])) listener(event);
    }

    querySelector(selector: string) {
        return this.body.querySelector(selector);
    }

    listenerCount(type: string) {
        return this.listeners.get(type)?.size || 0;
    }
}

class FakeWindow {
    listeners = new Map<string, Set<(event: any) => void>>();

    addEventListener(type: string, listener: (event: any) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
    }

    removeEventListener(type: string, listener: (event: any) => void) {
        this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string, event: any = {}) {
        for (const listener of Array.from(this.listeners.get(type) || [])) listener(event);
    }

    listenerCount(type: string) {
        return this.listeners.get(type)?.size || 0;
    }
}

function createEnv() {
    const doc = new FakeDocument();
    const win = new FakeWindow();
    doc.defaultView = win;
    const manager = new LayerManager(() => ({
        document: doc as unknown as Document,
        window: win as unknown as Window
    }));
    return { doc, win, manager };
}

function createEvent(extra: Record<string, any> = {}) {
    const flags = {
        stopped: false,
        immediateStopped: false,
        defaultPrevented: false
    };
    const event: any = {
        ...extra,
        stopPropagation() {
            flags.stopped = true;
        },
        stopImmediatePropagation() {
            flags.immediateStopped = true;
        },
        preventDefault() {
            flags.defaultPrevented = true;
        }
    };
    return { event, flags };
}

function testEscOnlyTopLayer() {
    const { doc, manager } = createEnv();
    const dismissed: string[] = [];
    const elA = new FakeElement("a");
    const elB = new FakeElement("b");
    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [elA as unknown as Element],
        onDismiss: (reason) => dismissed.push(`A:${reason}`)
    });
    manager.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [elB as unknown as Element],
        escapePreventDefault: true,
        onDismiss: (reason) => dismissed.push(`B:${reason}`)
    });

    const first = createEvent({ key: "Escape" });
    doc.dispatch("keydown", first.event);
    assert.deepEqual(dismissed, ["B:escape"]);
    assert.equal(first.flags.stopped, true);
    assert.equal(first.flags.immediateStopped, true);
    assert.equal(first.flags.defaultPrevented, true);
}

function testEscIgnoreAndHostOwnership() {
    const { doc, manager } = createEnv();
    const dismissed: string[] = [];
    const elA = new FakeElement("a");
    const elB = new FakeElement("b");
    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [elA as unknown as Element],
        onDismiss: () => dismissed.push("A")
    });
    manager.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [elB as unknown as Element],
        escape: "ignore",
        onDismiss: () => dismissed.push("B")
    });

    const ignored = createEvent({ key: "Escape" });
    doc.dispatch("keydown", ignored.event);
    assert.deepEqual(dismissed, []);
    assert.equal(ignored.flags.stopped, false);

    // 原生菜单打开时把 Esc 让给 Obsidian
    const hostMenu = doc.body.appendChild(new FakeElement("menu"));
    const yielded = createEvent({ key: "Escape" });
    doc.dispatch("keydown", yielded.event);
    assert.deepEqual(dismissed, []);
    assert.equal(yielded.flags.stopped, false);
    hostMenu.remove();

    // 非 Escape 键与非 composing 判断不处理
    const otherKey = createEvent({ key: "Enter" });
    doc.dispatch("keydown", otherKey.event);
    assert.equal(otherKey.flags.stopped, false);
    const composing = createEvent({ key: "Escape", isComposing: true });
    doc.dispatch("keydown", composing.event);
    assert.equal(composing.flags.stopped, false);
}

function testPointerOwnershipAndOrder() {
    const { doc, manager } = createEnv();
    const dismissed: string[] = [];
    const detailsEl = new FakeElement("details");
    const detailsAnchor = new FakeElement("row");
    const menuEl = new FakeElement("menu");
    const menuAnchor = new FakeElement("more-btn");
    const child = detailsEl.appendChild(new FakeElement("inner"));
    detailsAnchor.appendChild(child);
    doc.body.appendChild(detailsEl);
    doc.body.appendChild(menuEl);
    doc.body.appendChild(menuAnchor);
    doc.body.appendChild(detailsAnchor);

    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [detailsEl as unknown as Element],
        anchors: () => [detailsAnchor as unknown as Element],
        onDismiss: () => dismissed.push("details")
    });
    manager.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [menuEl as unknown as Element],
        anchors: () => [menuAnchor as unknown as Element],
        onDismiss: () => dismissed.push("menu")
    });

    // 点在菜单自身或其锚点内：什么都不关
    doc.dispatch("pointerdown", { target: menuEl });
    doc.dispatch("pointerdown", { target: menuAnchor });
    assert.deepEqual(dismissed, []);

    // 点详情层（含锚点）内：只关上面的菜单，详情保持
    doc.dispatch("pointerdown", { target: child });
    assert.deepEqual(dismissed, ["menu"]);
    dismissed.length = 0;
    doc.dispatch("pointerdown", { target: detailsAnchor });
    assert.deepEqual(dismissed, ["menu"]);
    dismissed.length = 0;

    // 点所有层之外：从栈顶向下逐层派发
    const outside = doc.body.appendChild(new FakeElement("outside"));
    doc.dispatch("pointerdown", { target: outside });
    assert.deepEqual(dismissed, ["menu", "details"]);

    // 上层在回调里 dispose 后，下层仍收到本次外部点按
    dismissed.length = 0;
    const { manager: m2, doc: d2 } = createEnv();
    const a2 = new FakeElement("a");
    const b2 = new FakeElement("b");
    m2.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [a2 as unknown as Element],
        onDismiss: () => dismissed.push("details")
    });
    let handleB: any;
    handleB = m2.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [b2 as unknown as Element],
        onDismiss: () => {
            dismissed.push("menu");
            handleB.dispose();
        }
    });
    d2.dispatch("pointerdown", { target: new FakeElement("outside") });
    assert.deepEqual(dismissed, ["menu", "details"]);
}

function testIgnoreHostOverlayTargetsAndIgnoreOutsideTarget() {
    const { doc, manager } = createEnv();
    const dismissed: string[] = [];
    const el = new FakeElement("details");
    doc.body.appendChild(el);
    const hostMenu = doc.body.appendChild(new FakeElement("menu"));
    const hostMenuBg = doc.body.appendChild(new FakeElement("suggestion-bg"));
    const header = doc.body.appendChild(new FakeElement("dida-task-header"));
    const other = doc.body.appendChild(new FakeElement("other"));

    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [el as unknown as Element],
        ignoreHostOverlayTargets: true,
        ignoreOutsideTarget: (target) => !!target.closest(".dida-task-header"),
        onDismiss: () => dismissed.push("details")
    });

    assert.equal(isHostOverlayTarget(hostMenu as unknown as Element), true);
    assert.equal(isHostOverlayTarget(hostMenuBg as unknown as Element), true);
    assert.equal(isHostOverlayTarget(other as unknown as Element), false);

    doc.dispatch("pointerdown", { target: hostMenu });
    doc.dispatch("pointerdown", { target: hostMenuBg });
    doc.dispatch("pointerdown", { target: header });
    assert.deepEqual(dismissed, []);

    doc.dispatch("pointerdown", { target: other });
    assert.deepEqual(dismissed, ["details"]);
}

function testCustomPointerPolicyAndIgnore() {
    const { doc, manager } = createEnv();
    const events: string[] = [];
    const el = new FakeElement("a");
    manager.open({
        kind: "repeat",
        zIndex: LAYER_Z.repeatOverlay,
        elements: () => [el as unknown as Element],
        outsidePointer: "ignore",
        onDismiss: () => events.push("repeat-dismiss")
    });
    manager.open({
        kind: "picker",
        zIndex: LAYER_Z.picker,
        elements: () => [new FakeElement("b") as unknown as Element],
        outsidePointer: (_event, layer) => events.push(`picker:${layer.kind}:${layer.zIndex}`),
        onDismiss: () => events.push("picker-dismiss")
    });
    const outside = doc.body.appendChild(new FakeElement("outside"));
    doc.dispatch("pointerdown", { target: outside });
    // 顶层是 picker 自定义策略；repeat 为 ignore
    assert.deepEqual(events, ["picker:picker:1000"]);
}

function testBackdropOwnership() {
    const { doc, manager } = createEnv();
    const closed: string[] = [];
    const root = new FakeElement("dida-task-context-menu");
    const backdrop = new FakeElement("dida-task-menu-backdrop");
    doc.body.appendChild(backdrop);
    doc.body.appendChild(root);
    manager.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [root as unknown as Element, backdrop as unknown as Element],
        onDismiss: () => closed.push("root")
    });
    manager.open({
        kind: "backdrop",
        zIndex: LAYER_Z.backdrop,
        elements: () => [backdrop as unknown as Element],
        onDismiss: () => closed.push("backdrop")
    });
    doc.dispatch("pointerdown", { target: backdrop });
    assert.deepEqual(closed, []);
    // 主元素写 zIndex；菜单层附加的遮罩元素不被主元素的 zIndex 覆盖，保留遮罩层自己的槽位
    assert.equal(root.style.zIndex, String(LAYER_Z.menu));
    assert.equal(backdrop.style.zIndex, String(LAYER_Z.backdrop));
}

function testScrollResizeAndLifecycle() {
    const { doc, win, manager } = createEnv();
    const events: string[] = [];
    const el = new FakeElement("a");
    const anchor = new FakeElement("anchor");
    const outside = doc.body.appendChild(new FakeElement("outside"));
    const reposition = new FakeElement("reposition");
    doc.body.appendChild(el);
    doc.body.appendChild(anchor);
    doc.body.appendChild(reposition);

    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [el as unknown as Element],
        anchors: () => [anchor as unknown as Element],
        scroll: "dismiss",
        resize: "ignore",
        onDismiss: (reason) => events.push(`details:${reason}`)
    });
    let ignoreScroll = false;
    manager.open({
        kind: "picker",
        zIndex: LAYER_Z.picker,
        elements: () => [reposition as unknown as Element],
        scroll: (_event, layer) => events.push(`picker-scroll:${layer.kind}`),
        shouldIgnoreScroll: () => ignoreScroll,
        resize: "dismiss",
        closeOnWindowBlur: true,
        closeOnVisibilityHidden: true,
        onDismiss: (reason) => events.push(`picker:${reason}`)
    });

    // 滚动是否忽略按各层自己的命中范围判断：
    // 在 details 自身元素或锚点内滚动 → details 忽略，但 picker 仍收到自己的策略回调
    win.dispatch("scroll", { target: el });
    assert.deepEqual(events, ["picker-scroll:picker"]);
    events.length = 0;
    win.dispatch("scroll", { target: anchor });
    assert.deepEqual(events, ["picker-scroll:picker"]);
    events.length = 0;
    // 在 picker 自身元素内滚动 → picker 回调不触发，details dismiss
    win.dispatch("scroll", { target: reposition });
    assert.deepEqual(events, ["details:scroll"]);
    events.length = 0;

    // 层外滚动：picker 自定义重定位、details dismiss；ignoreScroll 生效时跳过该层
    win.dispatch("scroll", { target: outside });
    assert.deepEqual(events, ["picker-scroll:picker", "details:scroll"]);
    events.length = 0;

    ignoreScroll = true;
    const { manager: m2, win: w2, doc: d2 } = createEnv();
    const a2 = new FakeElement("a");
    const b2 = new FakeElement("b");
    m2.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [a2 as unknown as Element],
        scroll: "dismiss",
        onDismiss: () => events.push("a:scroll")
    });
    m2.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [b2 as unknown as Element],
        scroll: "dismiss",
        shouldIgnoreScroll: () => true,
        onDismiss: () => events.push("b:scroll")
    });
    w2.dispatch("scroll", { target: d2.body });
    assert.deepEqual(events, ["a:scroll"]);
    events.length = 0;

    // resize：只有策略不是 ignore 的层收到
    win.dispatch("resize", { target: outside });
    assert.deepEqual(events, ["picker:resize"]);
    events.length = 0;

    // blur / visibility 只派发给显式声明的层
    win.dispatch("blur");
    assert.deepEqual(events, ["picker:blur"]);
    events.length = 0;
    doc.visibilityState = "visible";
    doc.dispatch("visibilitychange");
    assert.deepEqual(events, []);
    doc.visibilityState = "hidden";
    doc.dispatch("visibilitychange");
    assert.deepEqual(events, ["picker:hidden"]);
}

function testZIndexBodyStateAndListenerLifecycle() {
    const { doc, win, manager } = createEnv();
    const a = new FakeElement("a");
    const b = new FakeElement("b");
    const c = new FakeElement("c");

    assert.equal(doc.listenerCount("pointerdown"), 0);
    assert.equal(win.listenerCount("scroll"), 0);

    let primaryEl: Element = a as unknown as Element;
    const handleA = manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [primaryEl],
        onDismiss: () => { }
    });
    assert.equal(a.style.zIndex, "900");
    assert.equal(doc.body.classList.contains(LAYER_OPEN_BODY_CLASS), true);
    assert.equal(doc.body.style.getPropertyValue(LAYER_TOP_Z_CSS_VAR), String(LAYER_Z.details));
    assert.equal(doc.listenerCount("pointerdown"), 1);
    assert.equal(doc.listenerCount("keydown"), 1);
    assert.equal(doc.listenerCount("visibilitychange"), 1);
    assert.equal(win.listenerCount("scroll"), 1);
    assert.equal(win.listenerCount("resize"), 1);
    assert.equal(win.listenerCount("blur"), 1);

    // 主元素替换后 refresh 重新写入 z-index
    primaryEl = b as unknown as Element;
    handleA.refresh();
    assert.equal(b.style.zIndex, String(LAYER_Z.details));
    assert.equal(a.style.zIndex, "900");

    const handleB = manager.open({
        kind: "repeat",
        zIndex: LAYER_Z.repeatOverlay,
        elements: () => [c as unknown as Element],
        onDismiss: () => { }
    });
    assert.equal(c.style.zIndex, String(LAYER_Z.repeatOverlay));
    assert.equal(doc.body.style.getPropertyValue(LAYER_TOP_Z_CSS_VAR), String(LAYER_Z.repeatOverlay));
    // 全局监听仍只有一份
    assert.equal(doc.listenerCount("pointerdown"), 1);
    assert.equal(win.listenerCount("scroll"), 1);

    handleB.dispose();
    assert.equal(doc.body.style.getPropertyValue(LAYER_TOP_Z_CSS_VAR), String(LAYER_Z.details));
    assert.equal(doc.body.classList.contains(LAYER_OPEN_BODY_CLASS), true);

    handleA.dispose();
    assert.equal(doc.body.classList.contains(LAYER_OPEN_BODY_CLASS), false);
    assert.equal(doc.body.style.getPropertyValue(LAYER_TOP_Z_CSS_VAR), "");
    assert.equal(doc.listenerCount("pointerdown"), 0);
    assert.equal(doc.listenerCount("keydown"), 0);
    assert.equal(doc.listenerCount("visibilitychange"), 0);
    assert.equal(win.listenerCount("scroll"), 0);
    assert.equal(win.listenerCount("resize"), 0);
    assert.equal(win.listenerCount("blur"), 0);

    // 没有层时事件不再派发
    handleA.dispose();
    const { doc: d2, manager: m2 } = createEnv();
    let dismissed = 0;
    const el = new FakeElement("x");
    const h = m2.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [el as unknown as Element],
        onDismiss: () => dismissed++
    });
    h.dispose();
    d2.dispatch("keydown", { key: "Escape" });
    d2.dispatch("pointerdown", { target: new FakeElement("outside") });
    assert.equal(dismissed, 0);
}

function testDismissTopAndDisposeAllAndLowZ() {
    const { doc, manager } = createEnv();
    const reasons: string[] = [];
    const el = new FakeElement("a");
    const lowEl = new FakeElement("low");
    manager.open({
        kind: "details",
        zIndex: HOST_LAYER_Z.tooltip,
        elements: () => [lowEl as unknown as Element],
        onDismiss: () => { }
    });
    assert.equal(doc.body.classList.contains(LAYER_OPEN_BODY_CLASS), false);
    manager.disposeAll();

    manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [el as unknown as Element],
        onDismiss: (reason) => reasons.push(`a:${reason}`)
    });
    manager.open({
        kind: "menu",
        zIndex: LAYER_Z.menu,
        elements: () => [new FakeElement("b") as unknown as Element],
        onDismiss: (reason) => reasons.push(`b:${reason}`)
    });
    assert.equal(manager.size(), 2);
    assert.equal(manager.topZIndex(), LAYER_Z.menu);
    assert.equal(manager.hasOpenLayers(), true);

    assert.equal(manager.dismissTop(), true);
    assert.deepEqual(reasons, ["b:api"]);

    // disposeAll 不触发 onDismiss
    reasons.length = 0;
    manager.disposeAll();
    assert.deepEqual(reasons, []);
    assert.equal(manager.hasOpenLayers(), false);
    assert.equal(manager.dismissTop(), false);
    assert.equal(doc.body.classList.contains(LAYER_OPEN_BODY_CLASS), false);
}

function testElevateHostMenuElement() {
    const { doc, manager } = createEnv();
    const bg = doc.body.appendChild(new FakeElement("suggestion-bg"));
    bg.classList.add("suggestion-bg");
    const menu = doc.body.appendChild(new FakeElement("menu"));

    // 没有 DidaFocus 层打开时不动宿主菜单自己的层级
    manager.elevateHostMenuElement(menu as unknown as HTMLElement);
    assert.equal(menu.style.zIndex, "");
    assert.equal(bg.style.zIndex, "");

    const handle = manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [new FakeElement("details") as unknown as Element],
        onDismiss: () => { }
    });
    manager.elevateHostMenuElement(menu as unknown as HTMLElement);
    assert.equal(menu.style.zIndex, String(LAYER_Z.details + 1));
    assert.equal(bg.style.zIndex, String(LAYER_Z.details));

    handle.dispose();
    const menu2 = doc.body.appendChild(new FakeElement("menu"));
    manager.elevateHostMenuElement(menu2 as unknown as HTMLElement);
    assert.equal(menu2.style.zIndex, "");
}

function testElevatedHostMenuFollowsTopLayer() {
    const { doc, manager } = createEnv();
    const bg = doc.body.appendChild(new FakeElement());
    bg.classList.add("suggestion-bg");
    const menu = doc.body.appendChild(new FakeElement("menu"));

    const details = manager.open({
        kind: "details",
        zIndex: LAYER_Z.details,
        elements: () => [new FakeElement("details") as unknown as Element],
        onDismiss: () => { }
    });
    manager.elevateHostMenuElement(menu as unknown as HTMLElement);
    assert.equal(menu.style.zIndex, String(LAYER_Z.details + 1));
    assert.equal(bg.style.zIndex, String(LAYER_Z.details));

    // 更高层打开后，已打开的原生菜单必须跟着提到新栈顶之上（手机端原生菜单被详情盖住的回归）
    const picker = manager.open({
        kind: "picker",
        zIndex: LAYER_Z.picker,
        elements: () => [new FakeElement("picker") as unknown as Element],
        onDismiss: () => { }
    });
    assert.equal(menu.style.zIndex, String(LAYER_Z.picker + 1));
    assert.equal(bg.style.zIndex, String(LAYER_Z.picker));

    // 高层关闭后回落到详情层之上
    picker.dispose();
    assert.equal(menu.style.zIndex, String(LAYER_Z.details + 1));
    assert.equal(bg.style.zIndex, String(LAYER_Z.details));

    // 所有层关闭后清掉内联层级，交还宿主默认值
    details.dispose();
    assert.equal(menu.style.zIndex, "");
    assert.equal(bg.style.zIndex, "");
}

testEscOnlyTopLayer();
testEscIgnoreAndHostOwnership();
testPointerOwnershipAndOrder();
testIgnoreHostOverlayTargetsAndIgnoreOutsideTarget();
testCustomPointerPolicyAndIgnore();
testBackdropOwnership();
testScrollResizeAndLifecycle();
testZIndexBodyStateAndListenerLifecycle();
testDismissTopAndDisposeAllAndLowZ();
testElevateHostMenuElement();
testElevatedHostMenuFollowsTopLayer();

console.log("layerManager tests passed");
