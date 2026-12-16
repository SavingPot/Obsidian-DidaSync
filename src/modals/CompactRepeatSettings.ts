import { App } from "obsidian";
import DidaFocusPlugin from "../main";
import { formatWeekdayShort, MessageKey, MessageParams, ResolvedLanguage, translateDefault, weekdayDate } from "../i18n";
import { setIconElement } from "../utils";
import { LAYER_Z, LayerHandle, layerManager } from "../layerManager";

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// 滴答的特殊重复规则：法定工作日/节假日是标准 RRULE 加 TT_SKIP 扩展键（跳过对应日期），
// 艾宾浩斯记忆法是 ERULE 遗忘曲线，CYCLE 为 0 基复习步（间隔 1/1/2/4/7/15 天）。
const FLAG_OFFICIAL_WORKDAYS = "RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=HOLIDAY,WEEKEND";
const FLAG_OFFICIAL_HOLIDAYS = "RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=OFFICIAL_WORKDAY";
const FLAG_FORGETTING_CURVE = "ERULE:NAME=FORGETTINGCURVE;CYCLE=0";

export interface CompactRepeatOptions {
    initialFlag?: string | null;
    /** 每周 / 每月 / 每年的提示取自这个日期（任务已设定的日期，默认今天）。 */
    baseDate?: Date | null;
}

type RepeatMenuView = "main" | "weekdays" | "holidays" | "custom";

export class CompactRepeatSettings {
    app: App;
    plugin: DidaFocusPlugin | null;
    onRepeatSet: (rrule: string) => void;
    triggerElement: HTMLElement | null;
    initialFlag: string;
    baseDate: Date;
    view: RepeatMenuView = "main";
    customValue: string;
    overlay: HTMLElement | null = null;
    container: HTMLElement | null = null;
    layer: LayerHandle | null = null;
    hiding = false;

    constructor(
        app: App,
        plugin: DidaFocusPlugin | null,
        onRepeatSet: (rrule: string) => void,
        triggerElement: HTMLElement | null = null,
        options: CompactRepeatOptions = {}
    ) {
        this.app = app;
        this.plugin = plugin;
        this.onRepeatSet = onRepeatSet;
        this.triggerElement = triggerElement;
        this.initialFlag = options.initialFlag || "";
        this.baseDate = options.baseDate ? new Date(options.baseDate) : new Date();
        this.customValue = /^(RRULE|ERULE):/i.test(this.initialFlag) ? this.initialFlag : "";
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.plugin ? this.plugin.t(key, params) : translateDefault(key, params);
    }

    private getLanguage(): ResolvedLanguage {
        return this.plugin ? this.plugin.getUiLanguage() : "en";
    }

    show() {
        this.hiding = false;
        this.createOverlay();
        this.createContainer();
        document.body.appendChild(this.overlay!);
        this.renderMenu();
        this.addEventListeners();
        // 整层遮罩登记到浮层管理器：Esc 由管理器按层栈派发给本层；
        // 遮罩上的点按由 overlay.onclick 自己处理（点容器内部不关），渐隐期间层仍保留，
        // 命中归属仍是本层，避免点击穿透到下层选择器把它一并关掉。
        this.layer = layerManager.open({
            kind: "repeat",
            name: "repeat-settings",
            zIndex: LAYER_Z.repeatOverlay,
            elements: () => [this.overlay],
            outsidePointer: "ignore",
            escape: "dismiss",
            scroll: "ignore",
            resize: "ignore",
            onDismiss: () => this.hide()
        });
        window.requestAnimationFrame(() => {
            this.overlay!.classList.add("show");
        });
    }

    hide() {
        if (!this.overlay || this.hiding) return;
        this.hiding = true;
        const overlay = this.overlay;
        overlay.classList.remove("show");
        setTimeout(() => {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (this.overlay !== overlay) return;
            this.overlay = null;
            this.container = null;
            this.hiding = false;
            if (this.layer) {
                this.layer.dispose();
                this.layer = null;
            }
        }, 200);
    }

    createOverlay() {
        this.overlay = document.createElement("div");
        this.overlay.className = "dida-compact-repeat-overlay";
    }

    createContainer() {
        this.container = document.createElement("div");
        this.container.className = "dida-compact-repeat-container";
        this.overlay!.appendChild(this.container);
    }

    positionContainer() {
        if (!this.container || !this.triggerElement) return;
        const margin = 8;
        const gap = 6;
        const rect = this.triggerElement.getBoundingClientRect();

        // 面板宽度尽量和按钮一致（260–320 之间），更像贴着按钮展开的菜单
        const targetWidth = Math.min(320, Math.max(260, rect.width));
        this.container.setCssStyles({ width: `${targetWidth}px` });

        const containerRect = this.container.getBoundingClientRect();
        const width = containerRect.width || targetWidth;
        const height = containerRect.height || 0;

        // 像下拉菜单一样贴着按钮：优先在按钮下方弹出，下方放不下再翻到上方
        let top = rect.bottom + gap;
        if (top + height > window.innerHeight - margin) top = rect.top - height - gap;
        top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));

        // 水平居中对齐按钮，超出视口时夹住
        let left = rect.left + (rect.width - width) / 2;
        left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

        this.container.setCssStyles({
            position: "fixed",
            top: `${top}px`,
            left: `${left}px`,
            zIndex: String(LAYER_Z.repeatContainer)
        });
    }

    private renderMenu() {
        if (!this.container) return;
        this.container.empty();
        switch (this.view) {
            case "weekdays":
                this.renderSubmenu("repeat.menu.weekdays", [
                    { label: this.t("repeat.menu.weekdaysWorkdays"), flag: "RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR" },
                    { label: this.t("repeat.menu.weekdaysStatutory"), flag: FLAG_OFFICIAL_WORKDAYS }
                ]);
                break;
            case "holidays":
                this.renderSubmenu("repeat.menu.holidays", [
                    { label: this.t("repeat.menu.holidaysWeekend"), flag: "RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=SA,SU" },
                    { label: this.t("repeat.menu.holidaysStatutory"), flag: FLAG_OFFICIAL_HOLIDAYS }
                ]);
                break;
            case "custom":
                this.renderCustom();
                break;
            default:
                this.renderMain();
        }
        this.positionContainer();
    }

    private renderMain() {
        const list = this.container!.createDiv("dida-repeat-menu-list");

        const day = this.baseDate.getDate();
        const month = this.baseDate.getMonth() + 1;
        const weekday = formatWeekdayShort(weekdayDate(this.baseDate.getDay()), this.getLanguage());
        const weekdayCode = WEEKDAY_CODES[this.baseDate.getDay()];

        this.addItem(list, this.t("repeat.daily"), null, () =>
            this.applyFlag("RRULE:FREQ=DAILY;INTERVAL=1"));
        this.addItem(list, this.t("repeat.weekly"), this.hint(weekday), () =>
            this.applyFlag(`RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=${weekdayCode}`));
        this.addItem(list, this.t("repeat.monthly"), this.hint(this.t("repeat.menu.monthHint", { day })), () =>
            this.applyFlag(`RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=${day}`));
        this.addItem(list, this.t("repeat.yearly"), this.hint(this.t("repeat.menu.yearHint", { month, day })), () =>
            this.applyFlag(`RRULE:FREQ=YEARLY;INTERVAL=1;BYMONTH=${month};BYMONTHDAY=${day}`));

        this.addDivider(list);
        this.addItem(list, this.t("repeat.menu.weekdays"), null, () => this.switchView("weekdays"), true);
        this.addItem(list, this.t("repeat.menu.holidays"), null, () => this.switchView("holidays"), true);
        this.addItem(list, this.t("repeat.menu.ebbinghaus"), null, () => this.applyFlag(FLAG_FORGETTING_CURVE));

        this.addDivider(list);
        this.addItem(list, this.t("repeat.custom"), null, () => this.switchView("custom"));
    }

    private renderSubmenu(titleKey: MessageKey, items: Array<{ label: string; flag: string }>) {
        const list = this.container!.createDiv("dida-repeat-menu-list");
        this.addBackRow(list, this.t(titleKey), () => this.switchView("main"));
        items.forEach(item => this.addItem(list, item.label, null, () => this.applyFlag(item.flag)));
    }

    private renderCustom() {
        const wrap = this.container!.createDiv("dida-repeat-menu-custom");
        this.addBackRow(wrap, this.t("repeat.custom"), () => this.switchView("main"));
        wrap.createDiv({ cls: "dida-repeat-menu-custom-label", text: this.t("repeat.customLabel") });
        const input = wrap.createEl("input", {
            cls: "dida-repeat-menu-custom-input",
            attr: { placeholder: this.t("repeat.customPlaceholder") }
        }) as HTMLInputElement;
        input.value = this.customValue;

        const actions = wrap.createDiv("dida-repeat-menu-custom-actions");
        const cancel = actions.createEl("button", { text: this.t("common.cancel") });
        cancel.onclick = () => this.switchView("main");
        const confirm = actions.createEl("button", { text: this.t("common.confirm"), cls: "mod-cta" });
        const submit = () => {
            let value = input.value.trim();
            if (!value) {
                this.applyFlag("");
                return;
            }
            if (!/^(RRULE|ERULE):/i.test(value)) value = `RRULE:${value}`;
            this.applyFlag(value);
        };
        confirm.onclick = submit;
        input.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                submit();
            }
        });
        setTimeout(() => input.focus(), 50);
    }

    private addItem(parent: HTMLElement, label: string, hintText: string | null, onSelect: () => void, chevron = false) {
        const item = parent.createEl("button", { cls: "dida-repeat-menu-item" });
        item.createSpan({ cls: "dida-repeat-menu-item-label", text: label });
        if (hintText) item.createSpan({ cls: "dida-repeat-menu-item-hint", text: hintText });
        if (chevron) {
            const chevronEl = item.createSpan({ cls: "dida-repeat-menu-item-chevron" });
            setIconElement(chevronEl, "chevron-right");
        }
        item.onclick = onSelect;
    }

    private addBackRow(parent: HTMLElement, label: string, onBack: () => void) {
        const back = parent.createEl("button", { cls: "dida-repeat-menu-back" });
        const backIcon = back.createSpan({ cls: "dida-repeat-menu-back-icon" });
        setIconElement(backIcon, "chevron-left");
        back.createSpan({ text: label });
        back.onclick = onBack;
        parent.createDiv("dida-repeat-menu-divider");
    }

    private addDivider(parent: HTMLElement) {
        parent.createDiv("dida-repeat-menu-divider");
    }

    private hint(text: string): string {
        return this.t("repeat.menu.hint", { text });
    }

    private switchView(view: RepeatMenuView) {
        this.view = view;
        this.renderMenu();
    }

    private applyFlag(flag: string) {
        this.onRepeatSet(flag);
        this.hide();
    }

    addEventListeners() {
        if (!this.overlay) return;
        this.overlay.onclick = (e) => {
            if (e.target === this.overlay) this.hide();
        };
    }
}
