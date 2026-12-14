import assert from "node:assert/strict";
import Module from "node:module";

// TaskSchedulePicker 现在会间接引入 ../utils（其中运行时 import 了 obsidian），
// 因此这里和 TimeBlock/DateView 等测试一样，先给 obsidian 打桩再 require。
const originalLoad = (Module as any)._load;
const obsidianMock = {
    App: class { },
    ItemView: class { },
    WorkspaceLeaf: class { },
    Notice: class { },
    Platform: { isMobileApp: false, isMobile: false },
    setIcon: () => { },
    setTooltip: () => { }
};
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") return obsidianMock;
    return originalLoad.call(this, request, parent, isMain);
};

const { ScopedPopup, TaskSchedulePicker } = require("../src/modals/TaskSchedulePicker");

class FakeElement {
    tagName = "DIV";
    children: FakeElement[] = [];
    parent: FakeElement | null = null;
    className = "";
    textContent = "";
    value = "";
    disabled = false;
    offsetHeight = 0;
    offsetTop = 0;
    scrollTop = 0;
    styles: Record<string, string> = {};
    attrs: Record<string, string> = {};
    onclick: ((event?: unknown) => void) | null = null;
    listeners = new Map<string, Set<(event?: unknown) => void>>();

    get firstChild() {
        return this.children[0] || null;
    }

    addEventListener(type: string, listener: (event?: unknown) => void, _options?: unknown) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
    }

    removeEventListener(type: string, listener: (event?: unknown) => void) {
        this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string, event: unknown = {}) {
        for (const listener of this.listeners.get(type) || []) listener(event);
    }

    addClass(...classes: string[]) {
        const list = this.className.split(/\s+/).filter(Boolean);
        for (const cls of classes) if (cls && !list.includes(cls)) list.push(cls);
        this.className = list.join(" ");
    }

    removeClass(...classes: string[]) {
        this.className = this.className.split(/\s+/).filter(cls => cls && !classes.includes(cls)).join(" ");
    }

    toggleClass(cls: string, force?: boolean) {
        const has = this.className.split(/\s+/).includes(cls);
        const next = force === undefined ? !has : force;
        if (next) this.addClass(cls);
        else this.removeClass(cls);
    }

    setText(text: string) {
        this.textContent = text;
        this.children.forEach(child => { child.parent = null; });
        this.children = [];
    }

    setAttribute(name: string, value: string) {
        this.attrs[name] = String(value);
    }

    empty() {
        this.setText("");
    }

    removeChild(child: FakeElement) {
        this.children = this.children.filter(item => item !== child);
        if (child.parent === this) child.parent = null;
    }

    focus() { }
    select() { }
    blur() { }

    createEl(tag: string, options?: string | { cls?: string; text?: string; attr?: Record<string, string | number | boolean | null | undefined> }) {
        const child = new FakeElement();
        child.tagName = tag.toUpperCase();
        child.parent = this;
        this.children.push(child);
        if (typeof options === "string") {
            child.addClass(...options.split(/\s+/).filter(Boolean));
        } else if (options) {
            if (options.cls) child.addClass(...options.cls.split(/\s+/).filter(Boolean));
            if (options.text !== undefined && options.text !== null) child.textContent = String(options.text);
            if (options.attr) {
                for (const [key, value] of Object.entries(options.attr)) {
                    if (value !== null && value !== undefined) child.attrs[key] = String(value);
                }
            }
        }
        return child;
    }

    createDiv(options?: string | { cls?: string; text?: string; attr?: Record<string, string | number | boolean | null | undefined> }) {
        return this.createEl("div", options);
    }

    createSpan(options?: string | { cls?: string; text?: string; attr?: Record<string, string | number | boolean | null | undefined> }) {
        return this.createEl("span", options);
    }

    querySelectorAll(selector: string) {
        const classes = selector.split(".").filter(Boolean);
        const results: FakeElement[] = [];
        const visit = (node: FakeElement) => {
            for (const child of node.children) {
                const childClasses = child.className.split(/\s+/).filter(Boolean);
                if (classes.length && classes.every(cls => childClasses.includes(cls))) results.push(child);
                visit(child);
            }
        };
        visit(this);
        return results;
    }

    querySelector(selector: string) {
        return this.querySelectorAll(selector)[0] || null;
    }

    setCssStyles(styles: Record<string, string>) {
        Object.assign(this.styles, styles);
    }

    getBoundingClientRect() {
        return { top: 0, left: 0, right: 400, bottom: 600, width: 400, height: 600 };
    }

    contains(target: FakeElement) {
        let current: FakeElement | null = target;
        while (current) {
            if (current === this) return true;
            current = current.parent;
        }
        return false;
    }

    closest(selector: string) {
        let current: FakeElement | null = this;
        const className = selector.startsWith(".") ? selector.slice(1) : selector;
        while (current) {
            if (current.className.split(/\s+/).includes(className)) return current;
            current = current.parent;
        }
        return null;
    }
    stopPropagation() { }

    remove() {
        if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
        this.parent = null;
    }
}

const body = new FakeElement();
const listeners = new Map<string, Set<unknown>>();
const windowListeners = new Map<string, Set<unknown>>();
(globalThis as any).document = {
    body,
    visibilityState: "visible",
    addEventListener(type: string, listener: unknown) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: unknown) {
        listeners.get(type)?.delete(listener);
    }
};
(globalThis as any).window = {
    innerWidth: 400,
    innerHeight: 600,
    addEventListener(type: string, listener: unknown) {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: unknown) {
        windowListeners.get(type)?.delete(listener);
    }
};
(globalThis as any).Element = FakeElement;
(globalThis as any).Node = FakeElement;

function emitDocument(type: string, event: unknown = {}) {
    for (const listener of listeners.get(type) || []) (listener as (event: unknown) => void)(event);
}

function emitWindow(type: string, event: unknown = { type }) {
    for (const listener of windowListeners.get(type) || []) (listener as (event: unknown) => void)(event);
}

const scope = new FakeElement();
const popup = new ScopedPopup(null, scope as any);
popup.open(container => {
    container.createDiv("calendar-content");
});
assert.ok(popup.container, "popup container should remain mounted after a successful render");
assert.equal(body.children.length, 2, "overlay and popup should both be mounted");
const inside = popup.container!.children[0];
emitDocument("pointerdown", { target: inside });
assert.ok(popup.container, "clicking inside the popup should keep it open");
const repeatOverlay = body.createDiv("dida-compact-repeat-overlay");
emitDocument("pointerdown", { target: repeatOverlay });
assert.ok(popup.container, "clicking the related repeat popup should keep the schedule popup open");
repeatOverlay.remove();
emitDocument("pointerdown", { target: new FakeElement() });
assert.equal(body.children.length, 0, "clicking elsewhere in Obsidian should close both popup layers");

const overlayFreePopup = new ScopedPopup(null, scope as any, "", false);
overlayFreePopup.open(container => container.createDiv("calendar-content"));
assert.ok(overlayFreePopup.container, "an overlay-free popup should remain mounted after rendering");
assert.equal(body.children.length, 1, "an overlay-free popup should only mount its content layer");
emitDocument("pointerdown", { target: new FakeElement() });
assert.equal(body.children.length, 0, "an overlay-free popup should close when clicking elsewhere");

const blurredPopup = new ScopedPopup(null, scope as any);
blurredPopup.open(container => container.createDiv("calendar-content"));
emitWindow("blur");
assert.equal(body.children.length, 0, "clicking outside Obsidian should close the popup on window blur");

const hiddenPopup = new ScopedPopup(null, scope as any);
hiddenPopup.open(container => container.createDiv("calendar-content"));
(globalThis as any).document.visibilityState = "hidden";
emitDocument("visibilitychange");
assert.equal(body.children.length, 0, "hiding the Obsidian window should close the popup");
(globalThis as any).document.visibilityState = "visible";

const failingPopup = new ScopedPopup(null, scope as any);
assert.throws(() => failingPopup.open(() => {
    throw new Error("render failed");
}), /render failed/);
assert.equal(body.children.length, 0, "a failed render must not leave an overlay behind");
assert.equal(ScopedPopup.activePopup, null);
assert.equal(listeners.get("pointerdown")?.size || 0, 0, "outside-click listeners should be removed after close");
assert.equal(listeners.get("visibilitychange")?.size || 0, 0, "visibility listeners should be removed after close");
assert.equal(windowListeners.get("blur")?.size || 0, 0, "window blur listeners should be removed after close");

// 遮罩点按关闭（attachBackdropDismiss：touchstart 先 preventDefault 再关闭）
const backdropPopup = new ScopedPopup(null, scope as any);
backdropPopup.open(container => container.createDiv("calendar-content"));
const backdropEl = body.children[0] as FakeElement;
backdropEl.dispatch("touchstart", { preventDefault() { } });
assert.equal(body.children.length, 0, "tapping the overlay should close the popup");

// ---- 时间浮层：键入时刻未按回车，点确定 / 点外面关闭时也不能丢 ----
// 复现：日期开始 05:00，任务原来 04:15~05:30；在结束时刻输入框键入 05:50 后直接点确定/点外面，
// 旧实现只在回车时提交，键入值被静默丢弃，任务仍是 04:15~05:30，网格裁剪后显示 05:00 - 05:30。
function createRangePicker() {
    const container = body.createDiv("dida-calendar-popup");
    const picker = new TaskSchedulePicker({} as any, {
        startDate: new Date(2026, 11, 14, 4, 15).toISOString(),
        dueDate: new Date(2026, 11, 14, 5, 30).toISOString(),
        isAllDay: false,
        isScheduled: true
    });
    picker.render(container);
    const submitted: any[] = [];
    picker.renderActions(container, {
        primaryLabel: "OK",
        onCancel: () => { },
        onSubmit: value => { submitted.push(value); }
    });
    return { container, picker, submitted };
}

function openEndTimePopover(picker: any) {
    picker.endTimeButton.onclick();
    const input = picker.popoverEl.querySelector(".dida-schedule-time-input") as FakeElement;
    assert.ok(input, "time popover should contain a manual time input");
    return input;
}

// 1) 键入 05:50 后点浮层外面关闭：值写回状态，结束时刻变 05:50
{
    const { container, picker } = createRangePicker();
    const input = openEndTimePopover(picker);
    input.value = "0550";
    input.dispatch("input");
    emitDocument("pointerdown", { target: new FakeElement() });
    assert.equal(picker.popoverEl, null, "clicking outside should close the time popover");
    assert.equal(picker.state.endMinutes, 5 * 60 + 50, "typed end time should commit when closing by clicking outside");
    assert.equal(picker.endTimeButton.textContent, "05:50", "end time button should show the committed time");
    container.remove();
}

// 2) 键入 05:50 后直接点「确定」（即使没经过 pointerdown 关闭浮层）：提交值带上 05:50
async function runPickerTimeInputTests() {
{
    const { container, picker, submitted } = createRangePicker();
    const input = openEndTimePopover(picker);
    input.value = "05:50";
    input.dispatch("input");
    const primary = container.querySelector(".dida-task-schedule-primary") as FakeElement;
    assert.ok(primary, "primary action button should exist");
    await (primary.onclick as () => Promise<void>)();
    assert.equal(submitted.length, 1, "primary button should submit once");
    const value = submitted[0];
    assert.equal(value.startDate.getHours(), 4, "start hour stays 04");
    assert.equal(value.startDate.getMinutes(), 15, "start minutes stay 15");
    assert.equal(value.dueDate.getHours(), 5, "submitted due hour should be 05");
    assert.equal(value.dueDate.getMinutes(), 50, "typed end time must be submitted even without pressing Enter");
    container.remove();
}

// 3) 回车提交仍然生效并关闭浮层
{
    const { container, picker } = createRangePicker();
    const input = openEndTimePopover(picker);
    input.value = "0550";
    input.dispatch("input");
    input.dispatch("keydown", { key: "Enter", preventDefault() { } });
    assert.equal(picker.state.endMinutes, 5 * 60 + 50, "pressing Enter should commit the typed time");
    assert.equal(picker.popoverEl, null, "pressing Enter should close the time popover");
    container.remove();
}

// 4) Esc 取消输入，不把键入值写回状态
{
    const { container, picker } = createRangePicker();
    const input = openEndTimePopover(picker);
    input.value = "0550";
    input.dispatch("input");
    emitDocument("keydown", { key: "Escape", stopPropagation() { } });
    assert.equal(picker.popoverEl, null, "pressing Escape should close the time popover");
    assert.equal(picker.state.endMinutes, 5 * 60 + 30, "pressing Escape should discard the typed time");
    container.remove();
}

// 5) 移动端软键盘弹出触发 resize：输入框聚焦时关闭 resize 不关浮层，失焦后才按原逻辑关闭
{
    const { container, picker } = createRangePicker();
    const input = openEndTimePopover(picker);
    (globalThis as any).document.activeElement = input;
    emitWindow("resize");
    assert.ok(picker.popoverEl, "resize caused by the mobile keyboard should not close the time popover while the input is focused");
    (globalThis as any).document.activeElement = null;
    emitWindow("resize");
    assert.equal(picker.popoverEl, null, "resize after the input loses focus should close the time popover as before");
    container.remove();
}
}

runPickerTimeInputTests().then(
    () => console.log("Task schedule popup tests passed"),
    error => {
        console.error(error);
        process.exitCode = 1;
    }
);
