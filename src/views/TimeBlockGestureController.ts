import DidaFocusPlugin from "../main";
import { MessageKey, MessageParams } from "../i18n";
import {
    clampMinutes,
    computeTimeGridResizeDates,
    getTimeGridRange,
    getTimeGridTaskRange,
    getTimeGridTaskRangeLabel,
    gridStartMinutes,
    isPointTimeGridTask,
    snapMinutes,
    TIME_GRID_STEP_MINUTES
} from "../timeGrid";

export interface TimeBlockGestureHost {
    plugin: DidaFocusPlugin;
    getContainerEl(): HTMLElement;
    getSelectedDate(): Date | null;
    getRelativeDayLabelOptions(): any;
    formatClockMinutes(minutes: number): string;
    t(key: MessageKey, params?: MessageParams): string;
    renderTaskList(): void | Promise<any>;
}

/** 时间块手势控制器：鼠标/触摸双通道拖拽、缩放把手、落点辅助线、取消时间提示。 */
export class TimeBlockGestureController {
    private timeDropGuideStart: HTMLElement | null = null;
    private timeDropGuideEnd: HTMLElement | null = null;
    private timeDropGuideStartLabel: HTMLElement | null = null;
    private timeDropGuideEndLabel: HTMLElement | null = null;

    constructor(private host: TimeBlockGestureHost) {}

    private get plugin(): DidaFocusPlugin { return this.host.plugin; }
    private get containerEl(): HTMLElement { return this.host.getContainerEl(); }
    private get selectedDate(): Date | null { return this.host.getSelectedDate(); }

    private getRelativeDayLabelOptions(): any {
        return this.host.getRelativeDayLabelOptions();
    }

    private formatClockMinutes(minutes: number): string {
        return this.host.formatClockMinutes(minutes);
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.host.t(key, params);
    }

    private renderTaskList(): void {
        void this.host.renderTaskList();
    }

    /** 拖拽/缩放松手后的合成 click 吞掉，避免顺带触发块的点击行为。 */
    suppressNextClickAfterDrag() {
        const handler = (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            document.removeEventListener("click", handler, true);
        };
        document.addEventListener("click", handler, true);
        window.setTimeout(() => document.removeEventListener("click", handler, true), 400);
    }

    /**
     * 时间块拖动 / 缩放的统一手势：
     * - 鼠标：mousedown 立即开始（位移超过 threshold 才视为拖拽）。
     * - 触摸：长按 longPressMs 后进入拖拽（震动 + 描边高亮作为「可拖」反馈），之后的
     *   touchmove 才 preventDefault 阻止页面滚动；长按生效前先滑动视为页面滚动，本次手势取消。
     *   长按期间吞掉 contextmenu 并靠样式禁用文本选择，避免系统长按（约 500ms）选字/弹菜单
     *   抢走手势，导致「长按太久了反而拖不动」。
     * 回调坐标统一为视口坐标 { x, y }。
     */
    attachBlockDrag(
        el: HTMLElement,
        handlers: {
            allow: (target: HTMLElement, event: Event) => boolean;
            down: (point: { x: number; y: number }) => void;
            move: (point: { x: number; y: number }) => void;
            up: (point: { x: number; y: number }, dragged: boolean) => void;
            cancel: () => void;
            threshold?: number;
            longPressMs?: number;
            touchSlop?: number;
        },
        signal?: AbortSignal
    ): void {
        const threshold = handlers.threshold ?? 5;
        const longPressMs = handlers.longPressMs ?? 280;
        const touchSlop = handlers.touchSlop ?? 10;

        let mouseActive = false;
        let mouseDragged = false;
        let mouseStartX = 0;
        let mouseStartY = 0;
        let lastTouchAt = 0;

        const on = (type: string, listener: (event: any) => void, options?: AddEventListenerOptions) => {
            el.addEventListener(type, listener, { ...(options || {}), signal });
        };

        const onMouseMove = (event: MouseEvent) => {
            if (!mouseActive) return;
            if (!mouseDragged) {
                if (Math.abs(event.clientX - mouseStartX) + Math.abs(event.clientY - mouseStartY) < threshold) return;
                mouseDragged = true;
            }
            handlers.move({ x: event.clientX, y: event.clientY });
        };
        const endMouse = () => {
            mouseActive = false;
            document.removeEventListener("mousemove", onMouseMove);
            document.removeEventListener("mouseup", onMouseUp);
        };
        const onMouseUp = (event: MouseEvent) => {
            if (!mouseActive) return;
            const wasDragged = mouseDragged;
            endMouse();
            handlers.up({ x: event.clientX, y: event.clientY }, wasDragged);
            if (wasDragged) this.suppressNextClickAfterDrag();
        };
        on("mousedown", (event) => {
            if (mouseActive || event.button !== 0) return;
            // 触摸设备 tap 之后浏览器会补发一轮合成鼠标事件（mousedown/mouseup/click）：
            // 它会把鼠标拖拽路径整套走一遍——时间块的 up 会保存设置并重建列表，把随后
            // 长按要用的块节点在激活前换掉，表现为「点过之后（阴影还在时）长按拖不动」。
            // 触摸拖拽由下方 touch 分支负责，忽略紧跟触摸的合成鼠标事件。
            if (Date.now() - lastTouchAt < 800) return;
            const target = event.target as HTMLElement | null;
            if (!target || !handlers.allow(target, event)) return;
            event.preventDefault();
            mouseActive = true;
            mouseDragged = false;
            mouseStartX = event.clientX;
            mouseStartY = event.clientY;
            handlers.down({ x: event.clientX, y: event.clientY });
            document.addEventListener("mousemove", onMouseMove);
            document.addEventListener("mouseup", onMouseUp);
        });

        let touchTracking = false;
        let touchDragging = false;
        let touchStartX = 0;
        let touchStartY = 0;
        let longPressTimer: number | null = null;

        const clearLongPress = () => {
            if (longPressTimer !== null) {
                window.clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        };
        // 手势期间在 window 捕获阶段拦截 contextmenu：Obsidian 核心监听在捕获阶段，
        // 元素上的 bubble 拦截挡不住它；这里同时 preventDefault + stopImmediatePropagation，
        // 阻止系统长按弹菜单 / 进入选字流程把手势从拖拽里抢走。桌面右键不受影响。
        const touchContextMenuBlocker = (event: Event) => {
            if (!el.isConnected) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        const activateTouch = () => {
            longPressTimer = null;
            if (!touchTracking) return;
            touchDragging = true;
            el.classList.add("is-block-drag-armed");
            // 长按即拖动：块内正在编辑的标题先失焦提交，否则它会长期保持聚焦
            // （点按标题进入编辑后焦点不会自己释放），后续长按全被当成编辑手势拖不动。
            const activeEl = document.activeElement as HTMLElement | null;
            if (activeEl && activeEl !== el && el.contains(activeEl) && activeEl.isContentEditable) {
                activeEl.blur();
            }
            // 长按达标立即给触感反馈，用户不必继续等系统长按（约 500ms 后系统开始选字/弹菜单，
            // 反而会把手势抢走）。不支持 Vibration API 时静默跳过，视觉高亮兜底。
            try { navigator.vibrate?.(8); } catch (e) { }
            // 部分 WebView 无视 user-select，长按仍可能起选；激活时顺手清掉已有选区
            try { window.getSelection()?.removeAllRanges(); } catch (e) { }
            window.addEventListener("contextmenu", touchContextMenuBlocker, true);
            handlers.down({ x: touchStartX, y: touchStartY });
        };
        const resetTouch = () => {
            clearLongPress();
            touchTracking = false;
            touchDragging = false;
            el.classList.remove("is-block-drag-armed");
            window.removeEventListener("contextmenu", touchContextMenuBlocker, true);
        };

        // 触摸手势进行中（含刚进入拖拽）吞掉系统 contextmenu：Android 长按约 500ms 弹菜单/
        // 选字并震动，会打断拖拽。桌面右键不受影响。
        on("contextmenu", (event) => {
            if (!touchTracking) return;
            event.preventDefault();
            event.stopPropagation();
        });

        // 长按拖拽期间禁止起选：个别 WebView 对 contenteditable / 文本节点会无视
        // 父级 user-select，仍启动系统选字并打断手势。
        on("selectstart", (event) => {
            if (!touchTracking) return;
            event.preventDefault();
        });

        on("touchstart", (event) => {
            lastTouchAt = Date.now();
            if (touchTracking || event.touches.length !== 1) return;
            const target = event.target as HTMLElement | null;
            if (!target || !handlers.allow(target, event)) return;
            const touch = event.touches[0];
            touchTracking = true;
            touchDragging = false;
            touchStartX = touch.clientX;
            touchStartY = touch.clientY;
            if (longPressMs <= 0) activateTouch();
            else longPressTimer = window.setTimeout(activateTouch, longPressMs);
        }, { passive: true });

        on("touchmove", (event) => {
            if (!touchTracking) return;
            const touch = event.touches[0];
            if (!touch) return;
            if (!touchDragging) {
                if (Math.abs(touch.clientX - touchStartX) + Math.abs(touch.clientY - touchStartY) > touchSlop) {
                    // 长按未生效先滑动 = 用户在滚动页面，本次不拖拽。
                    resetTouch();
                }
                return;
            }
            event.preventDefault();
            handlers.move({ x: touch.clientX, y: touch.clientY });
        }, { passive: false });

        on("touchend", (event) => {
            if (!touchTracking) return;
            const wasDragging = touchDragging;
            const touch = event.changedTouches[0];
            const point = touch
                ? { x: touch.clientX, y: touch.clientY }
                : { x: touchStartX, y: touchStartY };
            resetTouch();
            if (!wasDragging) return;
            event.preventDefault();
            handlers.up(point, true);
            this.suppressNextClickAfterDrag();
        }, { passive: false });

        on("touchcancel", () => {
            if (!touchTracking) return;
            const wasDragging = touchDragging;
            resetTouch();
            if (wasDragging) handlers.cancel();
        });
    }

    calculateMinutesFromY(clientY: number, gridRect: DOMRect, startHour: number = 0): number {
        const topY = Math.max(gridRect.top, Math.min(gridRect.bottom, clientY));
        const relativeTop = topY - gridRect.top;
        const topPct = (relativeTop / gridRect.height) * 100;
        return gridStartMinutes((topPct / 100) * 1440, startHour);
    }

    /**
     * 拖动 / 缩放任务时，在时间网格上画出起点与终点的水平辅助线（带时刻标签），
     * 明确显示松手后时间会被设成多少。startY / endY 为视口坐标；
     * 线跨越整个网格宽度，超出网格可见范围时单独隐藏；任务真实边界超出当前
     * 显示窗口（跨逻辑日被裁剪）时，该端边界不是可设置的时刻，也不显示。
     */
    updateTimeDropGuides(
        grid: HTMLElement | null,
        startY: number,
        endY: number,
        startMinutes: number,
        endMinutes: number,
        boundaryVisibility?: { hideStart?: boolean; hideEnd?: boolean }
    ): void {
        if (!grid) {
            this.hideTimeDropGuides();
            return;
        }
        const rect = grid.getBoundingClientRect();
        if (!rect.height) {
            this.hideTimeDropGuides();
            return;
        }
        if (!this.timeDropGuideStart || !this.timeDropGuideEnd) {
            this.hideTimeDropGuides();
            this.timeDropGuideStart = document.body.createDiv("dida-time-block-drop-guide dida-time-block-drop-guide-start");
            this.timeDropGuideStartLabel = this.timeDropGuideStart.createSpan("dida-time-block-drop-guide-label is-above");
            this.timeDropGuideEnd = document.body.createDiv("dida-time-block-drop-guide dida-time-block-drop-guide-end");
            this.timeDropGuideEndLabel = this.timeDropGuideEnd.createSpan("dida-time-block-drop-guide-label is-below");
        }
        const viewTop = Math.max(rect.top, 0);
        const viewBottom = Math.min(rect.bottom, window.innerHeight);
        const place = (line: HTMLElement | null, label: HTMLElement | null, y: number, minutes: number, hide?: boolean) => {
            if (!line || !label) return;
            const visible = !hide && y >= viewTop && y <= viewBottom;
            line.classList.toggle("is-hidden", !visible);
            if (!visible) return;
            line.setCssStyles({ left: `${rect.left}px`, width: `${rect.width}px`, top: `${y}px` });
            label.textContent = this.formatClockMinutes(minutes);
        };
        place(this.timeDropGuideStart, this.timeDropGuideStartLabel, startY, startMinutes, boundaryVisibility?.hideStart);
        place(this.timeDropGuideEnd, this.timeDropGuideEndLabel, endY, endMinutes, boundaryVisibility?.hideEnd);
    }

    hideTimeDropGuides(): void {
        if (this.timeDropGuideStart) this.timeDropGuideStart.remove();
        if (this.timeDropGuideEnd) this.timeDropGuideEnd.remove();
        this.timeDropGuideStart = null;
        this.timeDropGuideEnd = null;
        this.timeDropGuideStartLabel = null;
        this.timeDropGuideEndLabel = null;
    }

    /** 已设置时间的任务拖到时间网格上方的「未设置时间」区域即取消时间设置。 */
    isTimeBlockCancelDropPoint(grid: HTMLElement | null, clientX: number, clientY: number): boolean {
        if (!grid) return false;
        const rect = grid.getBoundingClientRect();
        if (rect.width <= 0) return false;
        const toleranceX = Math.min(24, rect.width * 0.1);
        return clientY <= rect.top
            && clientX >= rect.left - toleranceX
            && clientX <= rect.right + toleranceX;
    }

    /** 时间网格上方的取消时间落点提示：松手后任务转为全天（未设置时间）。 */
    createTimeBlockCancelDropHint(): HTMLElement {
        const hint = document.body.createDiv("dida-time-block-cancel-drop-hint");
        hint.createSpan({
            cls: "dida-time-block-cancel-drop-hint-text",
            text: this.t("taskView.timeBlockCancelTimeHint")
        });
        return hint;
    }

    /** 让取消提示贴着指针移动（优先显示在指针右上方，贴近视口边缘时自动翻转并夹在视口内）。 */
    positionTimeBlockCancelDropHint(hint: HTMLElement, clientX: number, clientY: number): void {
        hint.addClass("is-visible");
        const margin = 8;
        const gap = 14;
        const viewportWidth = (typeof window !== "undefined" && window.innerWidth) || 0;
        const viewportHeight = (typeof window !== "undefined" && window.innerHeight) || 0;
        const hintWidth = hint.offsetWidth || 210;
        const hintHeight = hint.offsetHeight || 42;
        let left = clientX + gap;
        if (viewportWidth > 0 && left + hintWidth > viewportWidth - margin) {
            left = clientX - gap - hintWidth;
        }
        left = viewportWidth > 0
            ? Math.min(Math.max(margin, left), Math.max(margin, viewportWidth - margin - hintWidth))
            : Math.max(margin, left);
        let top = clientY - gap - hintHeight;
        if (top < margin) top = clientY + gap;
        top = viewportHeight > 0
            ? Math.min(Math.max(margin, top), Math.max(margin, viewportHeight - margin - hintHeight))
            : Math.max(margin, top);
        hint.setCssStyles({
            left: `${Math.round(left)}px`,
            top: `${Math.round(top)}px`
        });
    }

    makeTaskBlockResizable(
        block: HTMLElement,
        task: any,
        timeLabel: HTMLElement,
        windowStart: number,
        segment: { start: number; end: number }
    ) {
        // 单点时间块以中心对齐时刻线，没有真实起止端可拖动缩放；给把手会把它改成区间。
        if (isPointTimeGridTask(task)) return;
        // 多天任务：只在第一段给上把手、最后一段给下把手，中间日期不提供缩放。
        const topHandle = segment.start > 0 ? block.createDiv("dida-time-block-resize-handle dida-time-block-resize-top") : null;
        const bottomHandle = segment.end < 1440 ? block.createDiv("dida-time-block-resize-handle dida-time-block-resize-bottom") : null;
        let resizing = false;
        let activeHandle: "top" | "bottom" | null = null;
        let startY = 0;
        let startHeight = 0;
        let startTop = 0;
        let startScrollTop = 0;
        let lastClientY: number | null = null;
        let scrollListener: (() => void) | null = null;
        const scrollHost = (this.containerEl.children[1]) as HTMLElement | null;
        const resizeGrid = block.closest(".dida-time-block-time-grid") as HTMLElement | null;
        const labelOptions = this.getRelativeDayLabelOptions();

        const getScrollDelta = () => (scrollHost ? scrollHost.scrollTop - startScrollTop : 0);

        const updateTimeLabel = (): { startMin: number; endMin: number; hideStart: boolean; hideEnd: boolean } | null => {
            const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
            if (!parentHeight) return null;
            const startPct = block.offsetTop / parentHeight * 100;
            const endPct = (startPct + block.offsetHeight / parentHeight * 100) / 100 * 24 * 60;
            const startHour = this.plugin.settings.timeBlockStartHour || 0;
            let startMin = snapMinutes(startPct / 100 * 24 * 60 + 60 * startHour);
            let endMin = snapMinutes(endPct + 60 * startHour);
            if (startMin >= 1440) startMin -= 1440;
            if (endMin >= 1440) endMin -= 1440;
            if (startMin < 0) startMin = 0;
            if (endMin < 0) endMin = 0;
            const boundaryVisibility = { hideStart: false, hideEnd: false };
            if (activeHandle) {
                // 预览标签用与 finishResize 相同的落定公式（当前任务区间 + 被拖端偏移），
                // 避免用块几何重算时把跨天任务的开始时间裁成网格窗口起点。
                const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                const currentTask = idx !== -1 ? this.plugin.settings.tasks[idx] : task;
                const currentRange = getTimeGridTaskRange(currentTask);
                if (currentRange) {
                    const newStartOffset = snapMinutes((block.offsetTop / parentHeight) * 1440);
                    const newEndOffset = snapMinutes(((block.offsetTop + block.offsetHeight) / parentHeight) * 1440);
                    const previewRange = computeTimeGridResizeDates(currentRange, activeHandle, windowStart, newStartOffset, newEndOffset);
                    if (timeLabel) timeLabel.textContent = getTimeGridTaskRangeLabel(previewRange, labelOptions);
                    const windowEnd = getTimeGridRange(this.selectedDate!, startHour).end.getTime();
                    // 真实边界落在当前显示窗口外（跨逻辑日被裁剪）时，该端辅助线隐藏
                    boundaryVisibility.hideStart = previewRange.start.getTime() < windowStart || previewRange.start.getTime() > windowEnd;
                    boundaryVisibility.hideEnd = previewRange.due.getTime() < windowStart || previewRange.due.getTime() > windowEnd;
                }
            }
            return { startMin, endMin, ...boundaryVisibility };
        };

        const updateResizeGuides = () => {
            const range = updateTimeLabel();
            if (!range) return;
            const blockRect = block.getBoundingClientRect();
            this.updateTimeDropGuides(resizeGrid, blockRect.top, blockRect.bottom, range.startMin, range.endMin, {
                hideStart: range.hideStart,
                hideEnd: range.hideEnd
            });
        };

        const stopResize = () => {
            resizing = false;
            activeHandle = null;
            lastClientY = null;
            block.removeClass("is-time-block-resizing");
            if (scrollHost && scrollListener) {
                scrollHost.removeEventListener("scroll", scrollListener);
                scrollListener = null;
            }
            this.hideTimeDropGuides();
        };

        const startResize = (clientY: number, handle: "top" | "bottom") => {
            resizing = true;
            activeHandle = handle;
            // 块的 height 带 0.2s 过渡（styles.css 的 .dida-time-block-task）：
            // 缩放中每次改高度都会滞后/回弹，下把手不跟手；拖上把手时 top 立即变、
            // height 过渡中，底边反复跳动。缩放期间禁用过渡，由 CSS 类控制。
            block.addClass("is-time-block-resizing");
            startY = clientY;
            lastClientY = clientY;
            startScrollTop = scrollHost ? scrollHost.scrollTop : 0;
            // 缩放期间滚轮滚动同样改变内容坐标，重算一次让把手跟上光标
            if (scrollHost && !scrollListener) {
                scrollListener = () => {
                    if (!resizing || lastClientY === null) return;
                    applyResize(lastClientY);
                };
                scrollHost.addEventListener("scroll", scrollListener, { passive: true });
            }
            const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
            if (parentHeight) {
                const stepHeight = parentHeight / (1440 / TIME_GRID_STEP_MINUTES);
                startTop = Math.round(block.offsetTop / stepHeight) * stepHeight;
                const snappedBottom = Math.round((block.offsetTop + block.offsetHeight) / stepHeight) * stepHeight;
                startHeight = Math.max(stepHeight, snappedBottom - startTop);
                block.setCssStyles({
                    top: `${startTop / parentHeight * 100}%`,
                    height: `${startHeight / parentHeight * 100}%`
                });
            } else {
                startHeight = block.offsetHeight;
                startTop = block.offsetTop;
            }
        };

        const applyResize = (clientY: number) => {
            const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
            if (!parentHeight) return;
            const diff = clientY - startY + getScrollDelta();
            const stepHeight = parentHeight / (1440 / TIME_GRID_STEP_MINUTES);
            if (activeHandle === "top") {
                const fixedBottom = startTop + startHeight;
                const newTop = clampMinutes(Math.round((startTop + diff) / stepHeight) * stepHeight, 0, fixedBottom - stepHeight);
                const topPct = newTop / parentHeight * 100;
                block.setCssStyles({ top: topPct + "%" });
                const newHeight = fixedBottom - newTop;
                block.setCssStyles({ height: (newHeight / parentHeight) * 100 + "%" });
                updateResizeGuides();
            } else if (activeHandle === "bottom") {
                const bottom = clampMinutes(Math.round((startTop + startHeight + diff) / stepHeight) * stepHeight, startTop + stepHeight, parentHeight);
                const newHeight = bottom - startTop;
                block.setCssStyles({ height: (newHeight / parentHeight) * 100 + "%" });
                updateResizeGuides();
            }
        };

        const finishResize = async () => {
            if (!resizing) return;
            const handle = activeHandle;
            stopResize();
            const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
            if (parentHeight && handle) {
                const newStartOffset = snapMinutes((block.offsetTop / parentHeight) * 1440);
                const newEndOffset = snapMinutes(((block.offsetTop + block.offsetHeight) / parentHeight) * 1440);
                const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                if (idx !== -1) {
                    // 基准取当前 settings 而不是渲染时的 rangeStart/rangeEnd 快照：上一次手势
                    // 保存后列表重建可能还在排队（手势期间暂停重建），快照里的日期已过时，
                    // 拿它当基准会把上一次的结果覆盖回去（先拖上把手改起始、再拖下把手，
                    // 松手后起始被拉回）。只改被拖的那一端，另一端保持当前值。
                    const current = this.plugin.settings.tasks[idx];
                    const currentRange = getTimeGridTaskRange(current);
                    if (!currentRange) return;
                    const next = computeTimeGridResizeDates(currentRange, handle, windowStart, newStartOffset, newEndOffset);
                    current.startDate = next.start.toISOString();
                    current.dueDate = next.due.toISOString();
                    current.updatedAt = new Date().toISOString();
                    // 重建列表会重置滚动位置：保持视角停留在缩放前的位置；先刷新界面，不等本地保存与远端同步
                    this.renderTaskList();
                    await this.plugin.saveSettings();
                    if (this.plugin.settings.accessToken && task.didaId) {
                        try { await this.plugin.updateTaskInDidaList(current); } catch (e) { }
                    }
                }
            }
        };

        // 把手较小且只盖在块的上下边缘，触摸时直接拖（不要求长按），靠 CSS touch-action: none 阻止滚动。
        const bindHandle = (handleEl: HTMLElement, handle: "top" | "bottom") => {
            this.attachBlockDrag(handleEl, {
                allow: () => true,
                down: (point) => startResize(point.y, handle),
                move: (point) => {
                    lastClientY = point.y;
                    applyResize(point.y);
                },
                up: (_point, dragged) => {
                    // 纯点击不落定（否则会白保存一次 + 重建列表）
                    if (!dragged) { stopResize(); return; }
                    void finishResize();
                },
                cancel: stopResize,
                longPressMs: 0,
                threshold: 0
            });
        };

        if (topHandle) bindHandle(topHandle, "top");
        if (bottomHandle) bindHandle(bottomHandle, "bottom");
    }
}
