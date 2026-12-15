import { App, Setting } from "obsidian";
import DidaSyncPlugin from "../../main";
import { MessageKey, MessageParams } from "../../i18n";
import { setIconElement } from "../../utils";

export abstract class AbstractSettingsView {
    constructor(protected app: App, protected plugin: DidaSyncPlugin) {}
    abstract render(containerEl: HTMLElement): void;

    /** Translate a plugin-owned UI string using the current UI language. */
    protected t(key: MessageKey, params?: MessageParams): string {
        return this.plugin.t(key, params);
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
