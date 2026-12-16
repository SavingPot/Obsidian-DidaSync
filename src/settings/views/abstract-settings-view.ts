import { App, Setting } from "obsidian";
import DidaFocusPlugin from "../../main";
import { MessageKey, MessageParams } from "../../i18n";
import { setIconElement } from "../../utils";

export abstract class AbstractSettingsView {
    constructor(protected app: App, protected plugin: DidaFocusPlugin) {}
    abstract render(containerEl: HTMLElement): void;

    /** Translate a plugin-owned UI string using the current UI language. */
    protected t(key: MessageKey, params?: MessageParams): string {
        return this.plugin.t(key, params);
    }

    /**
     * 可折叠的设置分组：标题一行，组内设置默认展开/收起由 open 决定。
     * 用来把同一 Tab 里的大量设置分组，避免一屏铺满。
     */
    protected addSection(
        containerEl: HTMLElement,
        title: string,
        options: { open?: boolean; desc?: string } = {}
    ): HTMLElement {
        const details = containerEl.createEl("details", { cls: "dida-settings-section" });
        details.open = options.open !== false;
        const summary = details.createEl("summary", { cls: "dida-settings-section-summary" });
        summary.createSpan({ cls: "dida-settings-section-title", text: title });
        if (options.desc) summary.createSpan({ cls: "dida-settings-section-desc", text: options.desc });
        return details.createDiv({ cls: "dida-settings-section-body" });
    }

    /** 给需要重载 Obsidian 才能生效的设置项追加显眼的提示条。 */
    protected addReloadNote(setting: Setting, text: string): HTMLElement {
        const note = setting.descEl.createDiv({ cls: "dida-settings-reload-note" });
        const icon = note.createSpan({ cls: "dida-settings-reload-note-icon" });
        setIconElement(icon, "refresh-cw");
        note.createSpan({ cls: "dida-settings-reload-note-text", text });
        return note;
    }
}
