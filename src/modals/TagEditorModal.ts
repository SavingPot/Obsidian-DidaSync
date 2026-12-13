import { App, Modal } from "obsidian";
import DidaSyncPlugin from "../main";

/**
 * 标签编辑弹窗：逗号分隔输入，已有标签以 chip 形式提供快速追加。
 */
export class TagEditorModal extends Modal {
    plugin: DidaSyncPlugin;
    initialTags: string[];
    existingTags: string[];
    onSubmit: (tags: string[]) => void | Promise<void>;
    inputEl: HTMLInputElement | null = null;
    chipsEl: HTMLElement | null = null;
    pendingTags: string[];

    constructor(
        app: App,
        plugin: DidaSyncPlugin,
        initialTags: string[],
        existingTags: string[],
        onSubmit: (tags: string[]) => void | Promise<void>
    ) {
        super(app);
        this.plugin = plugin;
        this.initialTags = Array.isArray(initialTags) ? initialTags.slice() : [];
        this.existingTags = Array.isArray(existingTags) ? existingTags.slice() : [];
        this.onSubmit = onSubmit;
        this.pendingTags = this.initialTags.slice();
    }

    onOpen(): void {
        const t = (key: Parameters<DidaSyncPlugin["t"]>[0]) => this.plugin.t(key);
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("dida-tag-editor-modal");
        contentEl.createEl("h3", { text: t("taskContextMenu.tags") });

        this.inputEl = contentEl.createEl("input", {
            type: "text",
            cls: "dida-tag-editor-input",
            placeholder: t("taskContextMenu.tagsPlaceholder")
        });
        this.inputEl.value = this.pendingTags.join(", ");

        if (this.existingTags.length > 0) {
            this.chipsEl = contentEl.createDiv("dida-tag-editor-chips");
            this.existingTags.forEach((tag) => {
                const chip = this.chipsEl!.createEl("button", {
                    cls: "dida-tag-editor-chip",
                    text: tag,
                    attr: { type: "button" }
                });
                chip.onclick = () => {
                    const current = (this.inputEl?.value || "")
                        .split(",")
                        .map((part) => part.trim())
                        .filter(Boolean);
                    const merged = Array.from(new Set([...current, tag]));
                    if (this.inputEl) this.inputEl.value = merged.join(", ");
                };
            });
        }

        const actions = contentEl.createDiv("dida-tag-editor-actions");
        const cancelBtn = actions.createEl("button", {
            text: t("taskContextMenu.tagsCancel"),
            attr: { type: "button" }
        });
        cancelBtn.onclick = () => this.close();
        const saveBtn = actions.createEl("button", {
            text: t("taskContextMenu.tagsSave"),
            cls: "mod-cta",
            attr: { type: "button" }
        });
        saveBtn.onclick = () => void this.submit();

        this.inputEl.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                void this.submit();
            }
        });
        setTimeout(() => this.inputEl?.focus(), 50);
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private async submit(): Promise<void> {
        const seen = new Set<string>();
        const raw = this.inputEl?.value || "";
        raw.split(",").forEach((part) => {
            const tag = part.trim();
            if (tag) seen.add(tag);
        });
        const tags = Array.from(seen);
        this.close();
        await this.onSubmit(tags);
    }
}
