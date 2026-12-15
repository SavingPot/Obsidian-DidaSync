import { DidaTask } from "./types";
import { applyTagHue } from "./tagColor";
import {
    applyTaskPriorityClass,
    getTaskCheckItemsProgress,
    getTaskTagChipClass,
    getVisibleTaskTags
} from "./taskViewModel";
import { setTextWithIcon } from "./utils";

export { applyTaskPriorityClass };

/**
 * 任务卡片/行共用的 DOM 渲染片段：各展示面（列表、最近事项视图、象限、时间块）
 * 只决定布局与交互回调，不再各自复制标题解析、优先级、标签、检查项进度等渲染逻辑。
 */

export function clearElement(element: Element | null | undefined): void {
    if (!element) return;
    while (element.firstChild) element.removeChild(element.firstChild);
}

/**
 * 渲染任务标题中的 #标签 与 [^脚注] 标记。
 * 列表行、最近事项视图、详情等共用同一实现。
 */
export function renderTaskTitleContent(container: HTMLElement, content: string): void {
    clearElement(container);
    const text = content || "";
    const footnoteRegex = /\[\^([^\]]+)\]/g;
    let lastIndex = 0;
    let match;

    const processText = (parent: HTMLElement, value: string) => {
        if (!value) return;
        const tagRegex = /#[^\s#]+/g;
        let tagLastIndex = 0;
        let tagMatch;
        while ((tagMatch = tagRegex.exec(value)) !== null) {
            if (tagMatch.index > tagLastIndex) {
                parent.appendChild(document.createTextNode(value.slice(tagLastIndex, tagMatch.index)));
            }
            parent.createSpan({
                cls: "dida-task-tag",
                text: tagMatch[0]
            });
            tagLastIndex = tagMatch.index + tagMatch[0].length;
        }
        if (tagLastIndex < value.length) {
            parent.appendChild(document.createTextNode(value.slice(tagLastIndex)));
        }
    };

    while ((match = footnoteRegex.exec(text)) !== null) {
        if (match.index > lastIndex) {
            processText(container, text.slice(lastIndex, match.index));
        }
        container.createEl("sup", {
            cls: "dida-task-footnote"
        }).textContent = `[${match[1]}]`;
        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < text.length) {
        processText(container, text.slice(lastIndex));
    }
}

/** 渲染任务的自定义标签 pill（颜色优先真实同步颜色，缺失按名称稳定哈希）。 */
export function renderTaskTagChips(
    container: HTMLElement,
    task: DidaTask,
    getTagHue: (tag: string) => number | null | undefined,
    options: { rowClass?: string } = {}
): HTMLElement | null {
    const tags = getVisibleTaskTags(task);
    if (tags.length === 0) return null;
    const row = container.createDiv(options.rowClass || "dida-task-tags-row");
    tags.forEach((tag) => {
        const chip = row.createSpan({
            cls: getTaskTagChipClass(tag),
            text: tag
        });
        applyTagHue(chip, getTagHue(tag));
    });
    return row;
}

/** 清单颜色条：只画滴答里用户真正设置过颜色的清单。 */
export function appendTaskProjectColorStrip(
    item: HTMLElement,
    color: string | null | undefined
): void {
    if (!color) return;
    item.style.setProperty("--dida-task-project-color", color);
    const strip = item.createSpan({ cls: "dida-task-project-strip" });
    strip.setAttribute("aria-hidden", "true");
}

export interface TaskCheckItemsBadgeOptions {
    /** 额外类名（例如时间块专用类）。 */
    extraClass?: string;
    /** 是否在元素里写入进度条（默认只写计数徽标）。 */
    progressHost?: HTMLElement | null;
    progressBarClass?: string;
    progressFillClass?: string;
    progressAriaLabel?: (progress: { done: number; total: number }) => string;
    ariaLabel?: (progress: { done: number; total: number }) => string;
}

/**
 * 检查项进度徽标（如 `1/3`），可选择同时输出进度条。
 * 无检查项时不创建任何节点。
 */
export function renderTaskCheckItemsProgress(
    host: HTMLElement,
    task: DidaTask,
    options: TaskCheckItemsBadgeOptions = {}
): { badge: HTMLElement; progressBar: HTMLElement | null } | null {
    const progress = getTaskCheckItemsProgress(task);
    if (progress.total === 0) return null;
    const ariaLabel = options.ariaLabel
        ? options.ariaLabel(progress)
        : `${progress.done}/${progress.total}`;
    const badge = host.createSpan({
        cls: `dida-subtask-count dida-task-count-base dida-task-count-sub${options.extraClass ? " " + options.extraClass : ""}`
    });
    setTextWithIcon(badge, `${progress.done}/${progress.total}`, "list-todo");
    badge.setAttribute("aria-label", ariaLabel);

    let progressBar: HTMLElement | null = null;
    if (options.progressHost) {
        progressBar = options.progressHost.createDiv({
            cls: options.progressBarClass || "dida-time-block-checklist-progress",
            attr: {
                role: "progressbar",
                "aria-valuemin": "0",
                "aria-valuemax": String(progress.total),
                "aria-valuenow": String(progress.done),
                "aria-label": options.progressAriaLabel ? options.progressAriaLabel(progress) : ariaLabel
            }
        });
        progressBar.createDiv(options.progressFillClass || "dida-time-block-checklist-progress-fill").setCssStyles({
            width: `${(progress.ratio) * 100}%`
        });
    }
    return { badge, progressBar };
}

/** 原地更新已有任务行/时间块上的检查项进度文字与进度条。 */
export function updateTaskCheckItemsProgressElement(
    host: HTMLElement,
    task: DidaTask,
    options: {
        badgeSelector: string;
        progressSelector?: string;
        progressFillSelector?: string;
        ariaLabel?: (progress: { done: number; total: number }) => string;
        insertBefore?: HTMLElement | null;
        createBadge?: () => HTMLElement | null;
    }
): void {
    const progress = getTaskCheckItemsProgress(task);
    const existingBadge = host.querySelector<HTMLElement>(options.badgeSelector);
    const existingBar = options.progressSelector
        ? host.querySelector<HTMLElement>(options.progressSelector)
        : null;
    if (progress.total === 0) {
        existingBadge?.remove();
        existingBar?.remove();
        return;
    }
    const ariaLabel = options.ariaLabel
        ? options.ariaLabel(progress)
        : `${progress.done}/${progress.total}`;
    const badge = existingBadge || options.createBadge?.() || null;
    if (badge) {
        setTextWithIcon(badge, `${progress.done}/${progress.total}`, "list-todo");
        badge.setAttribute("aria-label", ariaLabel);
        if (options.insertBefore && badge.parentElement === host && badge.nextSibling !== options.insertBefore) {
            host.insertBefore(badge, options.insertBefore);
        }
    }
    if (existingBar && options.progressSelector) {
        existingBar.setAttribute("aria-valuemax", String(progress.total));
        existingBar.setAttribute("aria-valuenow", String(progress.done));
        existingBar.setAttribute("aria-label", ariaLabel);
        if (options.progressFillSelector) {
            existingBar.querySelector<HTMLElement>(options.progressFillSelector)?.setCssStyles({
                width: `${progress.ratio * 100}%`
            });
        }
    }
}
