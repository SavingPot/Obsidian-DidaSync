import { WorkspaceLeaf } from 'obsidian';
import DidaFocusPlugin from '../main';
import { TaskView } from './TaskView';

export const TIME_BLOCK_VIEW_TYPE = "dida-time-block-view";

export class DidaTimeBlockView extends TaskView {
    constructor(leaf: WorkspaceLeaf, plugin: DidaFocusPlugin) {
        super(leaf, plugin);
    }

    protected getInitialViewMode(): string | null {
        return "timeblock";
    }

    getViewType() {
        return TIME_BLOCK_VIEW_TYPE;
    }

    getDisplayText() {
        return this.plugin.t("view.timeBlock.displayText");
    }

    getIcon() {
        return "calendar-check";
    }
}
