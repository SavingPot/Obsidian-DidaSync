import { Extension, RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { setIcon } from "obsidian";
import { parseTaskLine } from "../taskLineFormat";
import { Translator } from "../i18n";

interface NativeTaskActionDom {
    wrapper: HTMLElement;
    button: HTMLButtonElement;
}

interface ArmedAddState extends NativeTaskActionDom {
    lineNumber: number;
    expiresAt: number;
    timer: number;
    bubble: HTMLElement;
    reposition: () => void;
}

type BubblePlacement = "top" | "bottom";

function positionBubble(bubble: HTMLElement, button: HTMLElement): void {
    try {
        const margin = 8;
        const gap = 6;
        const rect = button.getBoundingClientRect();
        const bw = bubble.offsetWidth;
        const bh = bubble.offsetHeight;
        const left = Math.min(
            Math.max(margin, rect.left + rect.width / 2 - bw / 2),
            Math.max(margin, window.innerWidth - bw - margin)
        );
        let placement: BubblePlacement = "bottom";
        let top = rect.bottom + gap;
        if (top + bh > window.innerHeight - margin) {
            placement = "top";
            top = rect.top - bh - gap;
            if (top < margin) {
                placement = "bottom";
                top = Math.max(margin, window.innerHeight - bh - margin);
            }
        }
        bubble.dataset.placement = placement;
        bubble.style.left = `${Math.round(left)}px`;
        bubble.style.top = `${Math.round(top)}px`;
    } catch (t) { }
}

class NativeTaskActionWidget extends WidgetType {
    constructor(
        private lineNumber: number,
        private linked: boolean,
        private onOpen: (lineNumber: number) => void,
        private onUnlinkedClick: (lineNumber: number, dom: NativeTaskActionDom) => void,
        private isArmed: (lineNumber: number) => boolean,
        private onDomAttachedWhileArmed: (lineNumber: number, dom: NativeTaskActionDom) => void,
        private t: Translator
    ) {
        super();
    }

    eq(other: NativeTaskActionWidget) {
        return other.lineNumber === this.lineNumber && other.linked === this.linked;
    }

    toDOM() {
        const wrapper = document.createElement("span");
        wrapper.className = "dida-native-task-action-widget-wrap";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dida-native-task-action-widget";
        button.setAttribute("aria-label", this.t(this.linked ? "nativeTask.openActions" : "nativeTask.addToDida"));
        setIcon(button, this.linked ? "circle-check" : "circle-plus");
        wrapper.appendChild(button);
        const dom: NativeTaskActionDom = { wrapper, button };
        if (!this.linked && this.isArmed(this.lineNumber)) {
            wrapper.classList.add("is-confirming");
            button.classList.add("is-confirming");
            this.onDomAttachedWhileArmed(this.lineNumber, dom);
        }
        button.onclick = event => {
            event.preventDefault();
            event.stopPropagation();
            if (this.linked) {
                this.onOpen(this.lineNumber);
            } else {
                this.onUnlinkedClick(this.lineNumber, dom);
            }
        };
        return wrapper;
    }

    ignoreEvent() {
        return true;
    }
}

function buildDecorations(
    view: EditorView,
    onOpen: (lineNumber: number) => void,
    onUnlinkedClick: (lineNumber: number, dom: NativeTaskActionDom) => void,
    isArmed: (lineNumber: number) => boolean,
    onDomAttachedWhileArmed: (lineNumber: number, dom: NativeTaskActionDom) => void,
    enabled: () => boolean,
    t: Translator
): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>();
    if (!enabled()) return builder.finish();
    const seen = new Set<number>();
    for (const range of view.visibleRanges) {
        let position = range.from;
        while (position <= range.to) {
            const line = view.state.doc.lineAt(position);
            if (!seen.has(line.number)) {
                seen.add(line.number);
                const parsed = parseTaskLine(line.text);
                if (parsed?.checkbox === " ") {
                    builder.add(line.to, line.to, Decoration.widget({
                        widget: new NativeTaskActionWidget(
                            line.number - 1,
                            !!parsed.didaId,
                            onOpen,
                            onUnlinkedClick,
                            isArmed,
                            onDomAttachedWhileArmed,
                            t
                        ),
                        side: 1
                    }));
                }
            }
            if (line.to >= range.to) break;
            position = line.to + 1;
        }
    }
    return builder.finish();
}

export function createNativeTaskActionExtension(
    onOpen: (lineNumber: number) => void,
    enabled: () => boolean,
    t: Translator,
    onAddToDida?: (lineNumber: number) => void | Promise<void>
): Extension {
    let armed: ArmedAddState | null = null;
    let addInFlight = false;

    const resetArmed = () => {
        if (!armed) return;
        const current = armed;
        armed = null;
        window.clearTimeout(current.timer);
        window.removeEventListener("scroll", current.reposition, true);
        window.removeEventListener("resize", current.reposition);
        current.bubble.remove();
        current.wrapper.classList.remove("is-confirming");
        current.button.classList.remove("is-confirming");
    };

    const arm = (lineNumber: number, dom: NativeTaskActionDom) => {
        resetArmed();
        const bubble = document.createElement("div");
        bubble.className = "dida-native-task-add-bubble";
        bubble.setAttribute("role", "tooltip");
        bubble.textContent = t("nativeTask.addToDidaConfirm");
        bubble.style.visibility = "hidden";
        document.body.appendChild(bubble);
        const reposition = () => {
            if (!armed || armed.bubble !== bubble) return;
            positionBubble(bubble, armed.button);
        };
        const timer = window.setTimeout(() => {
            if (armed && armed.lineNumber === lineNumber) resetArmed();
        }, 3000);
        armed = {
            lineNumber,
            expiresAt: Date.now() + 3000,
            timer,
            bubble,
            reposition,
            ...dom
        };
        dom.wrapper.classList.add("is-confirming");
        dom.button.classList.add("is-confirming");
        positionBubble(bubble, dom.button);
        bubble.style.visibility = "";
        window.addEventListener("scroll", reposition, true);
        window.addEventListener("resize", reposition);
    };

    const handleUnlinkedClick = (lineNumber: number, dom: NativeTaskActionDom) => {
        if (addInFlight) return;
        if (armed && armed.lineNumber === lineNumber && Date.now() <= armed.expiresAt) {
            resetArmed();
            const result = onAddToDida?.(lineNumber);
            if (result && typeof (result as Promise<void>).finally === "function") {
                addInFlight = true;
                void (result as Promise<void>).finally(() => {
                    addInFlight = false;
                });
            }
            return;
        }
        arm(lineNumber, dom);
    };

    const isArmed = (lineNumber: number) => !!armed && armed.lineNumber === lineNumber && Date.now() <= armed.expiresAt;
    const onDomAttachedWhileArmed = (lineNumber: number, dom: NativeTaskActionDom) => {
        if (!armed || armed.lineNumber !== lineNumber) return;
        armed.wrapper = dom.wrapper;
        armed.button = dom.button;
        armed.reposition();
    };

    return ViewPlugin.fromClass(class {
        decorations: DecorationSet;

        constructor(view: EditorView) {
            this.decorations = buildDecorations(view, onOpen, handleUnlinkedClick, isArmed, onDomAttachedWhileArmed, enabled, t);
        }

        update(update: ViewUpdate) {
            if (update.docChanged || update.viewportChanged) {
                this.decorations = buildDecorations(update.view, onOpen, handleUnlinkedClick, isArmed, onDomAttachedWhileArmed, enabled, t);
            }
        }
    }, {
        decorations: value => value.decorations
    });
}
