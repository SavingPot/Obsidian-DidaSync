import { App, Notice } from "obsidian";
import DidaFocusPlugin from "../main";
import { PomodoroViewModal } from "../modals/PomodoroViewModal";
import { DEFAULT_SETTINGS } from "../types";
import { getCalendarDateKey } from "../calendarMonth";
import { MessageKey, MessageParams, ResolvedLanguage, formatMonthShort, formatWeekdayNarrow } from "../i18n";
import {
    appendValidatedSvg,
    getTimerRemainingSeconds,
    normalizePomodoroCompletionHistory,
    normalizePomodoroPresetMinutes,
    setIconElement
} from "../utils";

export interface PomodoroControllerHost {
    app: App;
    plugin: DidaFocusPlugin;
    t(key: MessageKey, params?: MessageParams): string;
    getLanguage(): ResolvedLanguage;
}

/**
 * 番茄计时控制器：状态、计时器、音频、独立窗口与面板渲染。
 * 宿主 TaskView 只负责提供 plugin / 翻译与标题栏挂载点，不再直接管理番茄钟状态。
 */
export class PomodoroController {
    pomodoroInterval: number | null = null;
    pomodoroTargetEndAt: number | null = null;
    pomodoroAudioContext: AudioContext | null = null;
    pomodoroAudioNodes: AudioNode[] = [];
    pomodoroElements: any = {};
    isPomodoroDurationPickerVisible = false;
    isPomodoroCustomInputVisible = false;
    pomodoroCustomMinutes = "";
    pomodoroTrendPeriod: "week" | "month" | "year" = "week";
    pomodoroState: any;
    pomodoroToggleBtn: HTMLButtonElement | null = null;
    pomodoroWindow: PomodoroViewModal | null = null;

    constructor(private host: PomodoroControllerHost) {
        this.initializePomodoroState();
    }

    private get plugin(): DidaFocusPlugin {
        return this.host.plugin;
    }

    private get app(): App {
        return this.host.app;
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.host.t(key, params);
    }

    private getLanguage(): ResolvedLanguage {
        return this.host.getLanguage();
    }

    bindToggleButton(button: HTMLButtonElement | null): void {
        this.pomodoroToggleBtn = button;
        this.updatePomodoroToggleState();
    }

    handleVisibilityChange(): void {
        if (!this.pomodoroState.isRunning || !this.pomodoroTargetEndAt) return;
        if (document.visibilityState === "hidden") {
            this.clearPomodoroInterval();
            this.stopPomodoroBackgroundSound();
            return;
        }
        this.handlePomodoroTick();
        if (this.pomodoroState.isRunning && !this.pomodoroInterval) {
            this.pomodoroInterval = window.setInterval(() => this.handlePomodoroTick(), 250);
            void this.startPomodoroBackgroundSound().catch(() => { });
        }
    }

    dispose(): void {
        this.pomodoroWindow?.close();
        this.pomodoroWindow = null;
        this.clearPomodoroInterval();
        this.stopPomodoroBackgroundSound();
        this.pomodoroState.isRunning = false;
        this.pomodoroTargetEndAt = null;
    }

    initializePomodoroState() {
        const settings = this.getPomodoroSettings();
        this.pomodoroState = {
            phase: "focus",
            isRunning: false,
            remainingSeconds: 60 * settings.focusMinutes,
            durationSeconds: 60 * settings.focusMinutes,
            cycleFocusCount: 0
        };
    }

    getPomodoroSettings() {
        const settings = this.plugin.settings.pomodoroSettings || {};
        const merged = { ...DEFAULT_SETTINGS.pomodoroSettings, ...settings };
        merged.completionHistory = normalizePomodoroCompletionHistory(merged.completionHistory);
        return merged;
    }

    async updatePomodoroSettings(update: any) {
        const next = { ...this.getPomodoroSettings(), ...update };
        next.completionHistory = normalizePomodoroCompletionHistory(next.completionHistory);
        this.plugin.settings.pomodoroSettings = next;
        await this.plugin.saveSettings();
    }

    getPomodoroDateKey(date: Date = new Date()) {
        return getCalendarDateKey(date);
    }

    getPomodoroCompletionHistory() {
        const history = this.getPomodoroSettings().completionHistory;
        return history && typeof history === "object" ? history : {};
    }

    getTodayPomodoroStats() {
        const key = this.getPomodoroDateKey();
        return this.getPomodoroCompletionHistory()[key] || { sessions: 0, minutes: 0 };
    }

    async recordPomodoroCompletion(minutes: number) {
        const settings = this.getPomodoroSettings();
        const history = { ...this.getPomodoroCompletionHistory() };
        const key = this.getPomodoroDateKey();
        const stats = history[key] || { sessions: 0, minutes: 0 };
        history[key] = {
            sessions: (stats.sessions || 0) + 1,
            minutes: (stats.minutes || 0) + minutes
        };
        await this.updatePomodoroSettings({
            completionHistory: history,
            totalFocusSessions: (settings.totalFocusSessions || 0) + 1,
            totalFocusMinutes: (settings.totalFocusMinutes || 0) + minutes
        });
    }

    getPomodoroTrendData(period: "week" | "month" | "year" = this.pomodoroTrendPeriod) {
        const history = this.getPomodoroCompletionHistory();
        const now = new Date();
        const data: { label: string; minutes: number }[] = [];
        if (period === "year") {
            for (let i = 0; i < 12; i++) {
                const minutes = Object.entries(history).reduce((sum, [key, value]) => {
                    const date = new Date(`${key}T00:00:00`);
                    return date.getFullYear() === now.getFullYear() && date.getMonth() === i
                        ? sum + (value.minutes || 0)
                        : sum;
                }, 0);
                data.push({ label: formatMonthShort(i, this.getLanguage()), minutes });
            }
        } else if (period === "month") {
            const year = now.getFullYear();
            const month = now.getMonth();
            const days = new Date(year, month + 1, 0).getDate();
            for (let i = 1; i <= days; i++) {
                const date = new Date(year, month, i);
                const stats = history[this.getPomodoroDateKey(date)] || { minutes: 0 };
                data.push({ label: String(i), minutes: stats.minutes || 0 });
            }
        } else {
            for (let i = 6; i >= 0; i--) {
                const date = new Date(now);
                date.setHours(0, 0, 0, 0);
                date.setDate(now.getDate() - i);
                const key = this.getPomodoroDateKey(date);
                const stats = history[key] || { minutes: 0 };
                data.push({
                    label: formatWeekdayNarrow(date, this.getLanguage()),
                    minutes: stats.minutes || 0
                });
            }
        }
        return data;
    }

    getPomodoroTrendSectionTitle() {
        return this.t("taskView.pomodoroTrend");
    }

    getPomodoroTrendRangeLabel(period: "week" | "month" | "year" = this.pomodoroTrendPeriod) {
        return period === "month" ? this.t("taskView.period.month") : period === "year" ? this.t("taskView.period.year") : this.t("taskView.period.week");
    }

    getPomodoroTrendAxisLabel(
        item: { label: string; minutes: number },
        index: number,
        length: number,
        period: "week" | "month" | "year" = this.pomodoroTrendPeriod
    ) {
        if (period === "year") return index % 2 === 0 || index === length - 1 ? item.label : "";
        if (period !== "month") return item.label;
        const label = parseInt(item.label, 10);
        return label === 1 || label === length || label % 5 === 0 ? item.label : "";
    }

    buildPomodoroSmoothPath(points: { x: number; y: number }[]) {
        if (!points || points.length === 0) return "";
        if (points.length === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
        const xs = points.map((p) => p.x);
        const ys = points.map((p) => p.y);
        const slopes: number[] = [];
        const tangents = new Array(points.length).fill(0);
        for (let i = 0; i < points.length - 1; i++) {
            const dx = xs[i + 1] - xs[i];
            const dy = ys[i + 1] - ys[i];
            slopes.push(dx === 0 ? 0 : dy / dx);
        }
        tangents[0] = slopes[0];
        tangents[points.length - 1] = slopes[slopes.length - 1];
        for (let i = 1; i < points.length - 1; i++) {
            const prev = slopes[i - 1];
            const next = slopes[i];
            tangents[i] = prev === 0 || next === 0 || (prev > 0) !== (next > 0) ? 0 : (prev + next) / 2;
        }
        for (let i = 0; i < slopes.length; i++) {
            if (slopes[i] === 0) {
                tangents[i] = 0;
                tangents[i + 1] = 0;
            } else {
                const a = tangents[i] / slopes[i];
                const b = tangents[i + 1] / slopes[i];
                const h = Math.hypot(a, b);
                if (h > 3) {
                    const scale = 3 / h;
                    tangents[i] = scale * a * slopes[i];
                    tangents[i + 1] = scale * b * slopes[i];
                }
            }
        }
        let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[i];
            const p1 = points[i + 1];
            const dx = p1.x - p0.x;
            const prevSlope = i > 0 ? slopes[i - 1] : slopes[i];
            const nextSlope = i < slopes.length - 1 ? slopes[i + 1] : slopes[i];
            const hasPrevSwitch = i > 0 && slopes[i - 1] !== 0 && slopes[i] !== 0 && (slopes[i - 1] > 0) !== (slopes[i] > 0);
            const hasNextSwitch = i < slopes.length - 1 && slopes[i] !== 0 && slopes[i + 1] !== 0 && (slopes[i] > 0) !== (slopes[i + 1] > 0);
            let c1 = dx / 3;
            let c2 = dx / 3;
            if (p0.y !== p1.y) {
                c1 = hasPrevSwitch ? 0.44 * dx : prevSlope !== 0 && slopes[i] !== 0 ? 0.36 * dx : c1;
                c2 = hasNextSwitch ? 0.44 * dx : nextSlope !== 0 && slopes[i] !== 0 ? 0.36 * dx : c2;
            }
            const x1 = p0.x + c1;
            const y1 = p0.y + tangents[i] * c1;
            const x2 = p1.x - c2;
            const y2 = p1.y - tangents[i + 1] * c2;
            path += ` C ${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)} ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
        }
        return path;
    }

    buildPomodoroTrendSvg(data: { label: string; minutes: number }[], period: "week" | "month" | "year" = this.pomodoroTrendPeriod) {
        const width = Math.max(period === "month" ? 220 : 320, data.length * (period === "month" ? 11 : 22));
        const availableWidth = width - 28;
        const step = data.length > 1 ? availableWidth / (data.length - 1) : availableWidth;
        const maxMinutes = Math.max(1, ...data.map((item) => item.minutes || 0));
        const points = data.map((item, index) => ({
            x: 14 + step * index,
            y: 118 - 76 * ((item.minutes || 0) / maxMinutes),
            minutes: item.minutes || 0,
            label: item.label
        }));
        const line = this.buildPomodoroSmoothPath(points);
        const area = `${line} L ${points[points.length - 1].x.toFixed(2)} 118 L ${points[0].x.toFixed(2)} 118 Z`;
        const dots = points.map((point) => `
            <circle
                cx="${point.x.toFixed(2)}"
                cy="${point.y.toFixed(2)}"
                r="2.5"
                class="dida-pomodoro-trend-dot"
                data-label="${point.label}"
                data-minutes="${point.minutes}"
            />
        `).join("");
        return {
            chartWidth: width,
            points,
            svg: `
            <svg class="dida-pomodoro-trend-svg" viewBox="0 0 ${width} 150" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                    <linearGradient id="dida-pomodoro-trend-gradient" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stop-color="rgba(92, 111, 247, 0.55)"></stop>
                        <stop offset="100%" stop-color="rgba(92, 111, 247, 0.02)"></stop>
                    </linearGradient>
                </defs>
                <path d="${area}" class="dida-pomodoro-trend-area"></path>
                <path d="${line}" class="dida-pomodoro-trend-line"></path>
                ${dots}
            </svg>
        `
        };
    }

    bindPomodoroTrendTooltip(container: HTMLElement) {
        const tooltip = container.querySelector(".dida-pomodoro-trend-tooltip") as HTMLElement | null;
        const dots = container.querySelectorAll(".dida-pomodoro-trend-dot");
        if (!tooltip || dots.length === 0) return;
        const handleEnter = (event: MouseEvent) => {
            const target = event.currentTarget as HTMLElement;
            const minutes = target.getAttribute("data-minutes") || "0";
            tooltip.textContent = this.t("taskView.minutes", { minutes });
            tooltip.classList.add("is-visible");
            const bounds = container.getBoundingClientRect();
            const left = event.clientX - bounds.left;
            const top = event.clientY - bounds.top;
            tooltip.setCssStyles({
                left: `${left}px`,
                top: `${Math.max(6, top - 16)}px`
            });
        };
        const handleLeave = () => {
            tooltip.classList.remove("is-visible");
        };
        dots.forEach((dot) => {
            dot.addEventListener("mouseenter", handleEnter as any);
            dot.addEventListener("mousemove", handleEnter as any);
            dot.addEventListener("mouseleave", handleLeave);
        });
    }

    getPomodoroSoundOptions() {
        return [
            {
                value: "none",
                label: this.t("pomodoro.noSound"),
                icon: "music"
            },
            {
                value: "rain",
                label: this.t("pomodoro.sound.rain"),
                icon: "cloud-hail"
            },
            {
                value: "stream",
                label: this.t("pomodoro.sound.stream"),
                icon: "waves"
            },
            {
                value: "forest",
                label: this.t("pomodoro.sound.forest"),
                icon: "trees"
            },
            {
                value: "white",
                label: this.t("pomodoro.sound.whiteNoise"),
                icon: "audio-lines"
            }
        ];
    }

    getPomodoroPhaseLabel(phase: "focus" | "shortBreak" | "longBreak" = this.pomodoroState.phase) {
        if (phase === "shortBreak") return this.t("pomodoro.shortBreak");
        if (phase === "longBreak") return this.t("pomodoro.longBreak");
        // 未开始（或停止后重置）时不要显示「专注中」，否则会让人以为已经在计时。
        return this.isPomodoroReadyToStart() ? this.t("pomodoro.ready") : this.t("pomodoro.focus");
    }

    getPomodoroPhaseDurationSeconds(phase: "focus" | "shortBreak" | "longBreak" = this.pomodoroState.phase) {
        const settings = this.getPomodoroSettings();
        if (phase === "shortBreak") return 60 * Math.max(1, settings.shortBreakMinutes || 5);
        if (phase === "longBreak") return 60 * Math.max(15, Math.min(30, settings.longBreakMinutes || 15));
        return 60 * Math.max(1, Math.min(90, settings.focusMinutes || 25));
    }

    getPomodoroHintText(phase: "focus" | "shortBreak" | "longBreak" = this.pomodoroState.phase) {
        const settings = this.getPomodoroSettings();
        return phase === "focus" || phase === "longBreak"
            ? this.t("pomodoro.adjustHint")
            : this.t("pomodoro.shortBreakHint", { minutes: Math.max(1, Math.min(15, settings.shortBreakMinutes || 5)) });
    }

    resetPomodoroPhase(phase: "focus" | "shortBreak" | "longBreak" = this.pomodoroState.phase) {
        const durationSeconds = this.getPomodoroPhaseDurationSeconds(phase);
        this.pomodoroState.phase = phase;
        this.pomodoroState.durationSeconds = durationSeconds;
        this.pomodoroState.remainingSeconds = durationSeconds;
        this.pomodoroState.isRunning = false;
        this.pomodoroTargetEndAt = null;
        this.isPomodoroDurationPickerVisible = false;
        this.isPomodoroCustomInputVisible = false;
        this.pomodoroCustomMinutes = "";
    }

    formatPomodoroTime(seconds: number) {
        const safeSeconds = Math.max(0, seconds);
        const minutes = Math.floor(safeSeconds / 60);
        const rest = safeSeconds % 60;
        return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
    }

    isPomodoroReadyToStart() {
        return !this.pomodoroState.isRunning && this.pomodoroState.remainingSeconds === this.pomodoroState.durationSeconds;
    }

    /** 打开番茄钟独立窗口。计时状态留在本视图，关窗后仍继续计时。 */
    async openPomodoroWindow() {
        if (!this.pomodoroWindow) {
            this.pomodoroWindow = new PomodoroViewModal(this.app, this.plugin, {
                render: (container) => this.renderPomodoroPanel(container),
                onClose: () => {
                    this.pomodoroWindow = null;
                    this.pomodoroElements = {};
                    this.updatePomodoroToggleState();
                }
            });
        }
        this.pomodoroWindow.open();
        this.updatePomodoroToggleState();
    }

    async togglePomodoroWindow() {
        if (this.pomodoroWindow) {
            this.pomodoroWindow.close();
            return;
        }
        await this.openPomodoroWindow();
    }

    /** 同步标题栏番茄钟按钮的选中态与提示文案。 */
    private updatePomodoroToggleState() {
        const btn = this.pomodoroToggleBtn;
        if (!btn) return;
        const isOpen = !!this.pomodoroWindow;
        btn.classList.toggle("is-active", isOpen);
        btn.setAttribute("aria-label", isOpen ? this.t("taskView.hidePomodoro") : this.t("taskView.showPomodoro"));
    }

    async startPomodoro() {
        if (this.pomodoroState.isRunning) return;
        if (this.pomodoroState.remainingSeconds <= 0) this.resetPomodoroPhase(this.pomodoroState.phase);
        // A fresh focus session (not a resume after pause) is broadcast so
        // integration plugins can log it in the current note.
        const isNewFocusSession = this.pomodoroState.phase === "focus"
            && this.pomodoroState.remainingSeconds === this.pomodoroState.durationSeconds;
        this.pomodoroState.isRunning = true;
        this.isPomodoroDurationPickerVisible = false;
        this.isPomodoroCustomInputVisible = false;
        this.pomodoroTargetEndAt = Date.now() + this.pomodoroState.remainingSeconds * 1000;
        this.clearPomodoroInterval();
        this.pomodoroInterval = window.setInterval(() => this.handlePomodoroTick(), 250);
        await this.startPomodoroBackgroundSound().catch(() => { });
        this.renderPomodoroPanel();
        this.updatePomodoroUI();
        if (isNewFocusSession) {
            const minutes = Math.max(1, Math.round(this.pomodoroState.durationSeconds / 60));
            this.plugin.emitPomodoroStartedEvent(minutes);
        }
    }

    pausePomodoro() {
        if (!this.pomodoroState.isRunning) return;
        const remaining = getTimerRemainingSeconds(this.pomodoroTargetEndAt);
        this.pomodoroState.remainingSeconds = remaining;
        this.pomodoroState.isRunning = false;
        this.pomodoroTargetEndAt = null;
        this.clearPomodoroInterval();
        this.stopPomodoroBackgroundSound();
        this.updatePomodoroUI();
    }

    stopPomodoro() {
        this.pausePomodoro();
        this.resetPomodoroPhase("focus");
        this.renderPomodoroPanel();
        this.updatePomodoroUI();
    }

    clearPomodoroInterval() {
        if (this.pomodoroInterval) {
            window.clearInterval(this.pomodoroInterval);
            this.pomodoroInterval = null;
        }
    }

    handlePomodoroTick() {
        if (!this.pomodoroState.isRunning || !this.pomodoroTargetEndAt) return;
        const remaining = getTimerRemainingSeconds(this.pomodoroTargetEndAt);
        if (remaining !== this.pomodoroState.remainingSeconds) {
            this.pomodoroState.remainingSeconds = remaining;
            this.updatePomodoroUI();
        }
        if (remaining <= 0) this.completePomodoroPhase();
    }

    async completePomodoroPhase() {
        const phase = this.pomodoroState.phase;
        const minutes = Math.round(this.pomodoroState.durationSeconds / 60);
        this.clearPomodoroInterval();
        this.stopPomodoroBackgroundSound();
        this.pomodoroState.isRunning = false;
        this.pomodoroTargetEndAt = null;
        this.pomodoroState.remainingSeconds = 0;
        if (phase === "focus") {
            const count = this.pomodoroState.cycleFocusCount + 1;
            const isLongBreak = count >= 4;
            this.pomodoroState.cycleFocusCount = isLongBreak ? 0 : count;
            await this.recordPomodoroCompletion(minutes);
            this.resetPomodoroPhase(isLongBreak ? "longBreak" : "shortBreak");
            new Notice(isLongBreak ? this.t("pomodoro.longBreakStarted") : this.t("pomodoro.shortBreakDoneLong"));
        } else {
            this.resetPomodoroPhase("focus");
            new Notice(this.t("pomodoro.breakDone"));
        }
        await this.openPomodoroWindow();
        this.updatePomodoroUI();
    }

    async cyclePomodoroSound() {
        const options = this.getPomodoroSoundOptions();
        const settings = this.getPomodoroSettings();
        const currentIndex = options.findIndex((item) => item.value === settings.selectedSound);
        const next = options[(currentIndex + 1 + options.length) % options.length];
        await this.updatePomodoroSettings({ selectedSound: next.value });
        if (this.pomodoroState.isRunning) await this.startPomodoroBackgroundSound().catch(() => { });
        else this.stopPomodoroBackgroundSound();
        this.updatePomodoroUI();
    }

    async editPomodoroDuration() {
        const phase = this.pomodoroState.phase;
        if (phase === "focus" || phase === "longBreak") {
            this.isPomodoroDurationPickerVisible = !this.isPomodoroDurationPickerVisible;
            if (!this.isPomodoroDurationPickerVisible) {
                this.isPomodoroCustomInputVisible = false;
                this.pomodoroCustomMinutes = "";
            }
            this.renderPomodoroPanel();
        } else {
            new Notice(this.t("pomodoro.adjustInSettings"));
        }
    }

    getPomodoroDurationPickerConfig() {
        if (this.pomodoroState.phase === "longBreak") {
            const settings = this.getPomodoroSettings();
            return {
                title: this.t("pomodoro.startFromLongPreset"),
                minMinutes: 15,
                maxMinutes: 30,
                defaults: DEFAULT_SETTINGS.pomodoroSettings.longBreakPresetMinutes,
                presets: normalizePomodoroPresetMinutes(
                    settings.longBreakPresetMinutes,
                    15,
                    30,
                    DEFAULT_SETTINGS.pomodoroSettings.longBreakPresetMinutes
                )
            };
        }
        const settings = this.getPomodoroSettings();
        return {
            title: this.t("pomodoro.startFromFocusPreset"),
            minMinutes: 1,
            maxMinutes: 90,
            defaults: DEFAULT_SETTINGS.pomodoroSettings.focusPresetMinutes,
            presets: normalizePomodoroPresetMinutes(
                settings.focusPresetMinutes,
                1,
                90,
                DEFAULT_SETTINGS.pomodoroSettings.focusPresetMinutes
            )
        };
    }

    async removePomodoroPresetMinutes(value: number) {
        const config = this.getPomodoroDurationPickerConfig();
        if (config.defaults.includes(value)) return;
        const settings = this.getPomodoroSettings();
        if (this.pomodoroState.phase === "longBreak") {
            const next = normalizePomodoroPresetMinutes(
                (settings.longBreakPresetMinutes || []).filter((item) => item !== value),
                config.minMinutes,
                config.maxMinutes,
                config.defaults
            );
            await this.updatePomodoroSettings({ longBreakPresetMinutes: next });
        } else {
            const next = normalizePomodoroPresetMinutes(
                (settings.focusPresetMinutes || []).filter((item) => item !== value),
                config.minMinutes,
                config.maxMinutes,
                config.defaults
            );
            await this.updatePomodoroSettings({ focusPresetMinutes: next });
        }
        this.renderPomodoroPanel();
        this.updatePomodoroUI();
    }

    async applyPomodoroDurationSelection(value: number) {
        const config = this.getPomodoroDurationPickerConfig();
        if (!Number.isFinite(value) || value < config.minMinutes || value > config.maxMinutes) {
            new Notice(this.t("taskView.enterMinutesRange", { min: config.minMinutes, max: config.maxMinutes }));
            return;
        }
        if (this.pomodoroState.phase === "longBreak") {
            const settings = this.getPomodoroSettings();
            const presets = normalizePomodoroPresetMinutes(
                [...(settings.longBreakPresetMinutes || []), value],
                config.minMinutes,
                config.maxMinutes,
                DEFAULT_SETTINGS.pomodoroSettings.longBreakPresetMinutes
            );
            await this.updatePomodoroSettings({ longBreakMinutes: value, longBreakPresetMinutes: presets });
            this.pausePomodoro();
            this.resetPomodoroPhase("longBreak");
        } else {
            const settings = this.getPomodoroSettings();
            const presets = normalizePomodoroPresetMinutes(
                [...(settings.focusPresetMinutes || []), value],
                config.minMinutes,
                config.maxMinutes,
                DEFAULT_SETTINGS.pomodoroSettings.focusPresetMinutes
            );
            await this.updatePomodoroSettings({ focusMinutes: value, focusPresetMinutes: presets });
            this.pausePomodoro();
            this.resetPomodoroPhase("focus");
        }
        this.isPomodoroDurationPickerVisible = false;
        this.isPomodoroCustomInputVisible = false;
        this.pomodoroCustomMinutes = "";
        this.renderPomodoroPanel();
        this.updatePomodoroUI();
    }

    async submitPomodoroCustomDuration() {
        const value = parseInt(this.pomodoroCustomMinutes, 10);
        await this.applyPomodoroDurationSelection(value);
    }

    closePomodoroDurationPicker() {
        this.isPomodoroDurationPickerVisible = false;
        this.isPomodoroCustomInputVisible = false;
        this.pomodoroCustomMinutes = "";
        this.renderPomodoroPanel();
    }

    async startPomodoroBackgroundSound() {
        this.stopPomodoroBackgroundSound();
        const settings = this.getPomodoroSettings();
        if (!this.pomodoroState.isRunning || settings.selectedSound === "none") return;
        const AudioContextCtor: typeof AudioContext | undefined = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!this.pomodoroAudioContext) this.pomodoroAudioContext = new AudioContextCtor();
        if (this.pomodoroAudioContext.state === "suspended") {
            try {
                await this.pomodoroAudioContext.resume();
            } catch (e) {
                return;
            }
        }
        if (settings.selectedSound === "forest") {
            this.pomodoroAudioNodes = this.createPomodoroForestNodes(this.pomodoroAudioContext);
            return;
        }
        const source = this.pomodoroAudioContext.createBufferSource();
        source.buffer = this.createPomodoroNoiseBuffer(
            this.pomodoroAudioContext,
            settings.selectedSound === "stream" ? "brown" : "white"
        );
        source.loop = true;
        const filter = this.pomodoroAudioContext.createBiquadFilter();
        const gain = this.pomodoroAudioContext.createGain();
        if (settings.selectedSound === "rain") {
            filter.type = "highpass";
            filter.frequency.value = 900;
            gain.gain.value = 0.015;
        } else if (settings.selectedSound === "stream") {
            filter.type = "lowpass";
            filter.frequency.value = 500;
            gain.gain.value = 0.03;
        } else {
            filter.type = "bandpass";
            filter.frequency.value = 1200;
            gain.gain.value = 0.018;
        }
        source.connect(filter);
        filter.connect(gain);
        gain.connect(this.pomodoroAudioContext.destination);
        source.start();
        this.pomodoroAudioNodes = [source, filter, gain];
    }

    stopPomodoroBackgroundSound() {
        if (!this.pomodoroAudioNodes || this.pomodoroAudioNodes.length === 0) return;
        this.pomodoroAudioNodes.forEach((node) => {
            try {
                if (typeof (node as any).stop === "function") (node as any).stop();
            } catch (e) { }
            try {
                if (typeof (node as any).disconnect === "function") (node as any).disconnect();
            } catch (e) { }
        });
        this.pomodoroAudioNodes = [];
    }

    createPomodoroNoiseBuffer(context: AudioContext, type: "white" | "brown" = "white") {
        const length = 4 * context.sampleRate;
        const buffer = context.createBuffer(1, length, context.sampleRate);
        const data = buffer.getChannelData(0);
        let last = 0;
        for (let i = 0; i < length; i++) {
            const value = 2 * Math.random() - 1;
            if (type === "brown") {
                last = (last + 0.02 * value) / 1.02;
                data[i] = 3.5 * last;
            } else {
                data[i] = value;
            }
        }
        return buffer;
    }

    createPomodoroForestNodes(context: AudioContext) {
        const nodes: AudioNode[] = [];
        const noise = context.createBufferSource();
        noise.buffer = this.createPomodoroNoiseBuffer(context, "brown");
        noise.loop = true;
        const filter = context.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 900;
        filter.Q.value = 0.35;
        const gain = context.createGain();
        gain.gain.value = 0.016;
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(context.destination);
        noise.start();
        nodes.push(noise, filter, gain);

        const bird = context.createBufferSource();
        bird.buffer = this.createPomodoroBirdBuffer(context);
        bird.loop = true;
        const birdFilter = context.createBiquadFilter();
        birdFilter.type = "highpass";
        birdFilter.frequency.value = 1400;
        const birdGain = context.createGain();
        birdGain.gain.value = 0.03;
        bird.connect(birdFilter);
        birdFilter.connect(birdGain);
        birdGain.connect(context.destination);
        bird.start();
        nodes.push(bird, birdFilter, birdGain);
        return nodes;
    }

    createPomodoroBirdBuffer(context: AudioContext) {
        const length = 6 * context.sampleRate;
        const buffer = context.createBuffer(1, length, context.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = 0.004 * (2 * Math.random() - 1);
        [
            { start: 0.45, duration: 0.16, from: 2400, to: 3200 },
            { start: 0.78, duration: 0.1, from: 3100, to: 2700 },
            { start: 2.1, duration: 0.18, from: 2200, to: 3600 },
            { start: 3.35, duration: 0.12, from: 2800, to: 3400 },
            { start: 4.62, duration: 0.14, from: 2500, to: 3000 }
        ].forEach((segment) => {
            const start = Math.floor(segment.start * context.sampleRate);
            const duration = Math.floor(segment.duration * context.sampleRate);
            for (let i = 0; i < duration && start + i < length; i++) {
                const progress = i / duration;
                const freq = segment.from + (segment.to - segment.from) * progress;
                const amp = Math.sin(Math.PI * progress);
                const phase = 2 * Math.PI * freq * (i / context.sampleRate);
                data[start + i] += Math.sin(phase) * amp * 0.08;
            }
        });
        return buffer;
    }

    renderPomodoroPanel(container: HTMLElement | null = this.pomodoroWindow?.contentEl ?? null) {
        if (!container) {
            this.pomodoroElements = {};
            return;
        }
        container.empty();
        this.pomodoroElements = {};
        this.getPomodoroSettings();
        const stats = this.getTodayPomodoroStats();
        const panel = container.createDiv("dida-pomodoro-panel");
        const summary = panel.createDiv("dida-pomodoro-summary");
        summary.textContent = this.t("pomodoro.todaySummary", { sessions: stats.sessions || 0, minutes: stats.minutes || 0 });

        const ringCard = panel.createDiv("dida-pomodoro-ring-card");
        let progressCircle: SVGCircleElement | null = null;
        let phaseEl: HTMLElement | null = null;
        let timeEl: HTMLElement | null = null;
        let hintEl: HTMLElement | null = null;

        if (!this.isPomodoroDurationPickerVisible || (this.pomodoroState.phase !== "focus" && this.pomodoroState.phase !== "longBreak")) {
            const ringButton = ringCard.createDiv("dida-pomodoro-ring-button");
            const ringSvg = ringButton.createSvg("svg", {
                cls: "dida-pomodoro-ring",
                attr: { viewBox: "0 0 120 120", "aria-hidden": "true" }
            });
            ringSvg.createSvg("circle", {
                cls: "dida-pomodoro-ring-track",
                attr: { cx: "60", cy: "60", r: "52" }
            });
            progressCircle = ringSvg.createSvg("circle", {
                cls: "dida-pomodoro-ring-progress",
                attr: { cx: "60", cy: "60", r: "52" }
            }) as SVGCircleElement;
            const ringCenter = ringButton.createSpan({ cls: "dida-pomodoro-ring-center" });
            phaseEl = ringCenter.createSpan({ cls: "dida-pomodoro-phase" });
            timeEl = ringCenter.createSpan({ cls: "dida-pomodoro-time" });
            hintEl = ringCenter.createSpan({ cls: "dida-pomodoro-hint" });
            if (timeEl) {
                timeEl.setAttribute("aria-label", this.getPomodoroHintText(this.pomodoroState.phase));
                timeEl.setAttribute("role", "button");
                timeEl.setAttribute("tabindex", "0");
                timeEl.addEventListener("click", async (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    await this.editPomodoroDuration();
                });
                timeEl.addEventListener("keydown", async (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    await this.editPomodoroDuration();
                });
            }
        } else {
            const config = this.getPomodoroDurationPickerConfig();
            const picker = ringCard.createDiv("dida-pomodoro-picker");
            const header = picker.createDiv("dida-pomodoro-picker-header");
            header.createDiv({ cls: "dida-pomodoro-picker-title", text: config.title });
            const closeBtn = header.createEl("button", { cls: "dida-pomodoro-picker-close-btn", text: "×" });
            closeBtn.type = "button";
            closeBtn.setAttribute("aria-label", this.t("pomodoro.closePicker"));
            closeBtn.addEventListener("click", () => this.closePomodoroDurationPicker());

            const grid = picker.createDiv("dida-pomodoro-picker-grid");
            config.presets.forEach((value) => {
                const option = grid.createEl("button", { cls: "dida-pomodoro-picker-option", text: `${value}:00` });
                option.type = "button";
                option.addEventListener("click", async () => this.applyPomodoroDurationSelection(value));
                if (!config.defaults.includes(value)) {
                    option.classList.add("is-removable");
                    const removeBtn = option.createEl("button", { cls: "dida-pomodoro-picker-remove-btn", text: "−" });
                    removeBtn.type = "button";
                    removeBtn.setAttribute("aria-label", this.t("pomodoro.removeOption", { minutes: value }));
                    removeBtn.addEventListener("click", async (event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        await this.removePomodoroPresetMinutes(value);
                    });
                }
            });
            const customToggle = grid.createEl("button", {
                cls: "dida-pomodoro-picker-option dida-pomodoro-picker-custom-toggle",
                text: "+"
            });
            customToggle.type = "button";
            customToggle.setAttribute("aria-label", this.t("pomodoro.customDuration"));
            customToggle.addEventListener("click", () => {
                this.isPomodoroCustomInputVisible = !this.isPomodoroCustomInputVisible;
                if (!this.isPomodoroCustomInputVisible) this.pomodoroCustomMinutes = "";
                this.renderPomodoroPanel();
            });
            if (this.isPomodoroCustomInputVisible) {
                const row = picker.createDiv("dida-pomodoro-picker-custom-row");
                const input = row.createEl("input", {
                    type: "number",
                    cls: "dida-pomodoro-picker-custom-input",
                    placeholder: this.t("taskView.minutesRange", { min: config.minMinutes, max: config.maxMinutes })
                });
                input.min = String(config.minMinutes);
                input.max = String(config.maxMinutes);
                input.step = "1";
                input.value = this.pomodoroCustomMinutes;
                input.addEventListener("input", (event: any) => {
                    this.pomodoroCustomMinutes = event.target.value;
                });
                input.addEventListener("keydown", async (event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        await this.submitPomodoroCustomDuration();
                    }
                });
                const applyBtn = row.createEl("button", { cls: "dida-pomodoro-picker-apply-btn", text: this.t("common.confirm") });
                applyBtn.type = "button";
                applyBtn.addEventListener("click", async () => this.submitPomodoroCustomDuration());
            }
        }

        const controls = panel.createDiv("dida-pomodoro-controls");
        const readyToStart = this.isPomodoroReadyToStart();
        const isBreakPhase = this.pomodoroState.phase === "shortBreak" || this.pomodoroState.phase === "longBreak";
        if (readyToStart && isBreakPhase) controls.classList.add("is-break-ready");

        if (readyToStart) {
            const startBtn = controls.createEl("button", {
                cls: "dida-pomodoro-control-btn dida-pomodoro-primary-btn dida-pomodoro-single-start-btn"
            });
            startBtn.type = "button";
            startBtn.setAttribute("aria-label", this.t("pomodoro.start"));
            startBtn.textContent = this.t("pomodoro.start");
            startBtn.addEventListener("click", async () => this.startPomodoro());
            if (isBreakPhase) {
                const stopBreak = controls.createEl("button", { cls: "dida-pomodoro-control-btn" });
                stopBreak.type = "button";
                stopBreak.setAttribute("aria-label", this.t("pomodoro.stopBreakAndFocus"));
                setIconElement(stopBreak, "square");
                stopBreak.addEventListener("click", () => this.stopPomodoro());
            }
        } else {
            const toggleBtn = controls.createEl("button", {
                cls: "dida-pomodoro-control-btn dida-pomodoro-primary-btn"
            });
            toggleBtn.type = "button";
            toggleBtn.addEventListener("click", async () => {
                if (this.pomodoroState.isRunning) this.pausePomodoro();
                else await this.startPomodoro();
            });
            const stopBtn = controls.createEl("button", { cls: "dida-pomodoro-control-btn" });
            stopBtn.type = "button";
            stopBtn.setAttribute("aria-label", this.t("pomodoro.stop"));
            setIconElement(stopBtn, "square");
            stopBtn.addEventListener("click", () => this.stopPomodoro());
            const soundBtn = controls.createEl("button", { cls: "dida-pomodoro-control-btn" });
            soundBtn.type = "button";
            soundBtn.setAttribute("aria-label", this.t("pomodoro.switchSound"));
            soundBtn.addEventListener("click", async () => this.cyclePomodoroSound());
            this.pomodoroElements = {
                wrapper: panel,
                toggleBtn,
                soundBtn,
                progressCircle,
                phaseEl,
                timeEl,
                hintEl,
                summaryEl: summary
            };
        }

        if (readyToStart) {
            this.pomodoroElements = {
                wrapper: panel,
                toggleBtn: null,
                soundBtn: null,
                progressCircle,
                phaseEl,
                timeEl,
                hintEl,
                summaryEl: summary
            };
        }

        const trendSection = panel.createDiv("dida-pomodoro-trend-section");
        const trendHeader = trendSection.createDiv("dida-pomodoro-trend-header");
        trendHeader.createDiv({ cls: "dida-pomodoro-trend-title", text: this.getPomodoroTrendSectionTitle() });
        const tabs = trendHeader.createDiv("dida-pomodoro-trend-tabs");
        [
            { key: "week", label: this.t("pomodoro.range.week") },
            { key: "month", label: this.t("pomodoro.range.month") },
            { key: "year", label: this.t("pomodoro.range.year") }
        ].forEach((item) => {
            const tab = tabs.createEl("button", {
                cls: `dida-pomodoro-trend-tab${this.pomodoroTrendPeriod === item.key ? " is-active" : ""}`,
                text: item.label
            });
            tab.type = "button";
            tab.addEventListener("click", () => {
                this.pomodoroTrendPeriod = item.key as "week" | "month" | "year";
                this.renderPomodoroPanel();
            });
        });
        const trendData = this.getPomodoroTrendData();
        const chart = trendSection.createDiv("dida-pomodoro-trend-chart");
        const plot = chart.createDiv("dida-pomodoro-trend-plot");
        const svgData = this.buildPomodoroTrendSvg(trendData, this.pomodoroTrendPeriod);
        plot.setCssStyles({
            width: `${svgData.chartWidth}px`,
            minWidth: `${svgData.chartWidth}px`
        });
        appendValidatedSvg(plot, svgData.svg);
        trendSection.createDiv("dida-pomodoro-trend-tooltip");
        const axis = chart.createDiv("dida-pomodoro-trend-axis");
        axis.setCssStyles({
            width: `${svgData.chartWidth}px`,
            minWidth: `${svgData.chartWidth}px`
        });
        svgData.points.forEach((point, index) => {
            const item = trendData[index];
            const label = axis.createDiv("dida-pomodoro-trend-axis-item");
            label.setCssStyles({ left: `${point.x}px` });
            label.createDiv("dida-pomodoro-trend-label").textContent = this.getPomodoroTrendAxisLabel(item, index, trendData.length);
        });
        this.bindPomodoroTrendTooltip(trendSection);
        this.updatePomodoroUI();
    }

    updatePomodoroUI() {
        if (!this.pomodoroElements || !this.pomodoroElements.wrapper) return;
        const settings = this.getPomodoroSettings();
        const stats = this.getTodayPomodoroStats();
        const duration = Math.max(1, this.pomodoroState.durationSeconds);
        const remaining = Math.max(0, this.pomodoroState.remainingSeconds);
        const progress = Math.min(1, Math.max(0, (duration - remaining) / duration));
        const circumference = 2 * Math.PI * 52;
        if (this.pomodoroElements.progressCircle) {
            this.pomodoroElements.progressCircle.setAttribute("stroke-dasharray", `${circumference}`);
            this.pomodoroElements.progressCircle.setAttribute("stroke-dashoffset", `${circumference * (1 - progress)}`);
        }
        this.pomodoroElements.wrapper?.setAttribute("data-phase", this.pomodoroState.phase);
        if (this.pomodoroElements.phaseEl) this.pomodoroElements.phaseEl.textContent = this.getPomodoroPhaseLabel();
        if (this.pomodoroElements.timeEl) this.pomodoroElements.timeEl.textContent = this.formatPomodoroTime(remaining);
        if (this.pomodoroElements.hintEl) this.pomodoroElements.hintEl.textContent = this.getPomodoroHintText(this.pomodoroState.phase);
        if (this.pomodoroElements.timeEl) this.pomodoroElements.timeEl.setAttribute("aria-label", this.getPomodoroHintText(this.pomodoroState.phase));
        const sound = this.getPomodoroSoundOptions().find((item) => item.value === settings.selectedSound);
        if (this.pomodoroElements.summaryEl) {
            this.pomodoroElements.summaryEl.textContent = this.t("pomodoro.todaySummary", { sessions: stats.sessions || 0, minutes: stats.minutes || 0 });
        }
        if (this.pomodoroElements.toggleBtn) {
            this.pomodoroElements.toggleBtn.setAttribute("aria-label", this.pomodoroState.isRunning ? this.t("pomodoro.pause") : this.t("pomodoro.resume"));
            setIconElement(this.pomodoroElements.toggleBtn, this.pomodoroState.isRunning ? "pause" : "play");
        }
        if (this.pomodoroElements.soundBtn) {
            this.pomodoroElements.soundBtn.setAttribute("aria-label", sound ? sound.label : this.t("pomodoro.noSound"));
            setIconElement(this.pomodoroElements.soundBtn, sound ? sound.icon : "music");
        }
    }
}
