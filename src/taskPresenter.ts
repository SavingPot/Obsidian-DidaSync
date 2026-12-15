import { DidaTask } from "./types";
import { applyTaskPriorityClass, renderTaskTitleContent } from "./taskCardRenderer";

/**
 * 任务行 / 任务块 / 日历 chip 共用的展示器：各视图只负责布局与交互回调，
 * 完成勾选框、标题节点与任务 chip 的外观统一在这里生成与刷新。
 */

export type TaskCheckboxChangeHandler = (
    checked: boolean,
    checkbox: HTMLInputElement
) => void | Promise<void>;

export interface CreateTaskCheckboxOptions {
    cls?: string;
    ariaLabel?: string;
    disabled?: boolean;
    /** 覆盖勾选态；不传时按 task.status === 2。 */
    checked?: boolean;
    styles?: Record<string, string>;
    onChange?: TaskCheckboxChangeHandler;
}

/** 共享完成勾选框：勾选态、优先级样式与变更回调。 */
export function createTaskCheckbox(
    task: DidaTask,
    options: CreateTaskCheckboxOptions = {}
): HTMLInputElement {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = options.checked !== undefined ? options.checked : task.status === 2;
    if (options.cls) checkbox.className = options.cls;
    if (options.ariaLabel) checkbox.setAttribute("aria-label", options.ariaLabel);
    if (options.disabled) checkbox.disabled = true;
    applyTaskPriorityClass(checkbox, task.priority || 0);
    if (options.styles) {
        for (const [prop, value] of Object.entries(options.styles)) {
            checkbox.style.setProperty(prop, value);
        }
    }
    if (options.onChange) {
        checkbox.onchange = () => {
            void options.onChange!(checkbox.checked, checkbox);
        };
    }
    return checkbox;
}

export interface RenderTaskTitleOptions {
    /** 标题节点标签，默认 span（列表/行）；时间块等块级标题传 div。 */
    tag?: "span" | "div";
    completedClass: string;
    titleClass: string;
    /** 覆盖完成态判定；不传时按 task.status === 2。 */
    completed?: boolean;
    fallbackTitle?: string;
    clickable?: boolean;
    ariaLabel?: string;
    onClick?: (event: MouseEvent) => void;
}

/** 共享任务标题节点：完成态样式 + 标题内容解析（#标签 / 脚注）。 */
export function renderTaskTitleElement(
    container: HTMLElement,
    task: DidaTask,
    options: RenderTaskTitleOptions
): HTMLElement {
    const completed = options.completed !== undefined ? options.completed : task.status === 2;
    const cls = completed ? options.completedClass : options.titleClass;
    const title = container.createEl(options.tag || "span", {
        cls: options.clickable ? `${cls} dida-task-title-clickable` : cls
    });
    renderTaskTitleContent(title, task.title || options.fallbackTitle || "");
    if (options.ariaLabel) title.setAttribute("aria-label", options.ariaLabel);
    if (options.onClick) title.onclick = options.onClick;
    return title;
}

export interface TaskChipPaint {
    background: string;
    text: string;
}

export interface ApplyTaskChipOptions {
    completed: boolean;
    paint?: TaskChipPaint | null;
    pathLabel: string;
    untitledLabel: string;
    className?: string;
    onClick?: (event: MouseEvent) => void;
}

/** 共享任务 chip（日历芯片 / 跨天长条）：可反复调用刷新已有根节点，事件用 onclick 属性覆盖。 */
export function applyTaskChipContent(
    chip: HTMLElement,
    task: DidaTask,
    options: ApplyTaskChipOptions
): void {
    if (options.className) chip.className = options.className;
    chip.setAttribute("data-task-id", task.id);
    if (options.completed) {
        chip.style.backgroundColor = "";
    } else if (options.paint) {
        chip.style.backgroundColor = options.paint.background;
        chip.style.color = options.paint.text;
    }
    chip.classList.toggle("is-subtask", !!task.parentId);
    chip.setAttribute("aria-label", options.pathLabel);
    chip.textContent = `${task.parentId ? "↳ " : ""}${task.title || options.untitledLabel}`;
    if (options.onClick) chip.onclick = options.onClick;
}

export function createTaskChipElement(
    container: HTMLElement,
    task: DidaTask,
    options: ApplyTaskChipOptions
): HTMLElement {
    const chip = container.createDiv(
        options.className || (options.completed ? "dida-calendar-task-chip is-completed" : "dida-calendar-task-chip")
    );
    applyTaskChipContent(chip, task, options);
    return chip;
}
