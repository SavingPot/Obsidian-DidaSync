import { TaskNoteSyncRangeType } from "./taskNotePath";

export const DIDAFOCUS_BLOCK_START_MARKER = "<!-- didafocus:start -->";
export const DIDAFOCUS_BLOCK_END_MARKER = "<!-- didafocus:end -->";
export const DIDAFOCUS_CONFIG_COMMENT_PREFIX = "didafocus:config";

export interface DidaFocusBlockConfig {
    range: string;
    projects: string[];
}

export interface DidaFocusBlockWriteOptions {
    header: string;
    config: DidaFocusBlockConfig;
    isCallout?: boolean;
    /** 可选标题；不传时用范围文字（如 2026-01-01 ~ 2026-01-31）。 */
    title?: string;
}

export interface DidaFocusBlockRange {
    type: TaskNoteSyncRangeType;
    startDate: string;
    endDate: string;
}

export interface ParsedDidaFocusBlock {
    lineIndex: number;
    isCallout: boolean;
    /** 匹配到的块头（如 `> [!todo]` 或 `## Tasks`）。 */
    header: string;
    /** 块头后面的标题（新格式），旧格式为空。 */
    title: string;
    /** 配置注释行索引（块头下一行）。 */
    configLineIndex: number;
    config: DidaFocusBlockConfig;
    range: DidaFocusBlockRange;
    projectKeys: string[];
    startMarkerIndex: number;
    endMarkerIndex: number;
    insertIndex: number;
    error?: string;
}

interface MatchedDidaFocusHeader {
    header: string;
    isCallout: boolean;
    rest: string;
}

export function parseDidaFocusBlocks(lines: string[], targetHeader?: string): ParsedDidaFocusBlock[] {
    const blocks: ParsedDidaFocusBlock[] = [];
    const headers = getDidaFocusCandidateHeaders(targetHeader);
    for (let i = 0; i < lines.length; i++) {
        const matched = matchDidaFocusHeader(lines[i], headers);
        if (!matched) continue;

        // 块头：> [!todo] 标题
        // 下一行：> <!-- didafocus:config {"range":"..."} -->
        const title = matched.rest;
        const nextLine = i + 1 < lines.length ? lines[i + 1] : "";
        const configText = extractDidaFocusConfigComment(nextLine, matched.isCallout);
        if (!configText) continue;
        const configLineIndex = i + 1;

        const parsed = parseDidaFocusBlockConfig(configText);
        const markerRange = findManagedMarkerRange(lines, configLineIndex, matched.isCallout, headers);
        blocks.push({
            lineIndex: i,
            isCallout: matched.isCallout,
            header: matched.header,
            title,
            configLineIndex,
            config: parsed.config,
            range: parsed.range,
            projectKeys: parsed.projectKeys,
            startMarkerIndex: markerRange.startMarkerIndex,
            endMarkerIndex: markerRange.endMarkerIndex,
            insertIndex: markerRange.insertIndex,
            error: parsed.error
        });
    }
    return blocks;
}

export function replaceDidaFocusBlockContent(
    lines: string[],
    block: ParsedDidaFocusBlock,
    generatedLines: string[]
): string[] {
    const replacement = [
        quoteManagedLine(DIDAFOCUS_BLOCK_START_MARKER, block.isCallout),
        ...generatedLines,
        quoteManagedLine(DIDAFOCUS_BLOCK_END_MARKER, block.isCallout)
    ];

    if (block.startMarkerIndex !== -1 && block.endMarkerIndex !== -1 && block.endMarkerIndex >= block.startMarkerIndex) {
        return [
            ...lines.slice(0, block.startMarkerIndex),
            ...replacement,
            ...lines.slice(block.endMarkerIndex + 1)
        ];
    }

    return [
        ...lines.slice(0, block.insertIndex),
        ...replacement,
        ...lines.slice(block.insertIndex)
    ];
}

export function serializeDidaFocusBlockConfig(config: DidaFocusBlockConfig): string {
    const payload: any = { range: (config.range || "").trim() };
    const projects = Array.isArray(config.projects)
        ? config.projects.map((project) => project.trim()).filter(Boolean)
        : [];
    if (projects.length > 0) payload.projects = projects;
    return JSON.stringify(payload);
}

/** 块头 + 标题（新格式不把 JSON 写在标题里）。 */
export function buildDidaFocusBlockDeclaration(header: string, config: DidaFocusBlockConfig, title?: string): string {
    const headerText = header.trim();
    const resolvedTitle = (title || "").trim() || formatRangeTitle(config.range);
    return resolvedTitle ? `${headerText} ${resolvedTitle}` : headerText;
}

/** 隐藏的配置注释行（callout 里自动加 `> ` 前缀）。 */
export function buildDidaFocusBlockConfigLine(config: DidaFocusBlockConfig, isCallout: boolean): string {
    return quoteManagedLine(
        `<!-- ${DIDAFOCUS_CONFIG_COMMENT_PREFIX} ${serializeDidaFocusBlockConfig(config)} -->`,
        isCallout
    );
}

/**
 * 把块的声明改成新格式（标题 + 隐藏 config 注释）。
 * 旧格式的 `[!类型] {json}` 会被替换，标题缺省用范围文字。
 */
export function replaceDidaFocusBlockDeclaration(
    lines: string[],
    block: ParsedDidaFocusBlock,
    header: string,
    config: DidaFocusBlockConfig
): string[] {
    const headerText = header.trim();
    const nextIsCallout = headerText.startsWith(">");
    const declarationLine = buildDidaFocusBlockDeclaration(headerText, config, block.title);
    const configLine = buildDidaFocusBlockConfigLine(config, nextIsCallout);
    const before = lines.slice(0, block.lineIndex);
    const body = lines.slice(block.configLineIndex + 1);

    if (block.isCallout !== nextIsCallout) {
        const startIdx = body.findIndex((line) => unquoteManagedLine(line, block.isCallout).trim() === DIDAFOCUS_BLOCK_START_MARKER);
        if (startIdx !== -1) {
            let endIdx = -1;
            for (let i = startIdx; i < body.length; i++) {
                if (unquoteManagedLine(body[i], block.isCallout).trim() === DIDAFOCUS_BLOCK_END_MARKER) {
                    endIdx = i;
                    break;
                }
            }
            if (endIdx !== -1) {
                for (let i = startIdx; i <= endIdx; i++) {
                    body[i] = quoteManagedLine(unquoteManagedLine(body[i], block.isCallout), nextIsCallout);
                }
            }
        }
    }

    return [...before, declarationLine, configLine, ...body];
}

export function insertDidaFocusBlock(
    lines: string[],
    index: number,
    options: DidaFocusBlockWriteOptions
): string[] {
    const boundedIndex = Math.max(0, Math.min(index, lines.length));
    const header = options.header.trim();
    const isCallout = options.isCallout ?? header.startsWith(">");
    const blockLines = [
        buildDidaFocusBlockDeclaration(header, options.config, options.title),
        buildDidaFocusBlockConfigLine(options.config, isCallout),
        quoteManagedLine(DIDAFOCUS_BLOCK_START_MARKER, isCallout),
        quoteManagedLine(DIDAFOCUS_BLOCK_END_MARKER, isCallout)
    ];
    return [
        ...lines.slice(0, boundedIndex),
        ...blockLines,
        ...lines.slice(boundedIndex)
    ];
}

export function parseDidaFocusBlockConfig(configText: string): {
    config: DidaFocusBlockConfig;
    range: DidaFocusBlockRange;
    projectKeys: string[];
    error?: string;
} {
    let raw: any;
    try {
        raw = JSON.parse(configText);
    } catch {
        return invalidConfig("Invalid didafocus JSON");
    }

    const rangeText = typeof raw?.range === "string" ? raw.range.trim() : "";
    const range = parseDidaFocusRange(rangeText);
    if (!range) return invalidConfig("Invalid didafocus range");

    const projects = Array.isArray(raw?.projects)
        ? raw.projects.filter((project: unknown): project is string => typeof project === "string" && project.trim() !== "").map((project: string) => project.trim())
        : [];

    return {
        config: {
            range: rangeText,
            projects
        },
        range,
        projectKeys: projects.map((project) => normalizeProjectKey(project))
    };
}

export function parseDidaFocusRange(value: string): DidaFocusBlockRange | null {
    const trimmed = (value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && isValidDateOnly(trimmed)) {
        return { type: "day", startDate: trimmed, endDate: trimmed };
    }

    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})$/);
    if (!match) return null;

    const start = match[1];
    const end = match[2];
    if (!isValidDateOnly(start) || !isValidDateOnly(end)) return null;
    return start <= end
        ? { type: "custom", startDate: start, endDate: end }
        : { type: "custom", startDate: end, endDate: start };
}

export function quoteCalloutLine(content: string): string {
    return content ? `> ${content}` : ">";
}

export function quoteManagedLine(content: string, isCallout: boolean): string {
    if (!isCallout) return content;
    return quoteCalloutLine(content);
}

function matchDidaFocusHeader(line: string, headers: string[]): MatchedDidaFocusHeader | null {
    const trimmedStart = (line || "").trimStart();
    for (const header of headers) {
        const normalizedHeader = (header || "").trim();
        if (!normalizedHeader || !trimmedStart.startsWith(normalizedHeader)) continue;
        return {
            header: normalizedHeader,
            isCallout: normalizedHeader.startsWith(">"),
            rest: trimmedStart.slice(normalizedHeader.length).trim()
        };
    }
    return null;
}

function extractDidaFocusConfigComment(line: string, isCallout: boolean): string | null {
    const content = unquoteManagedLine(line || "", isCallout).trim();
    const match = content.match(/^<!--\s*didafocus:config\s+(\{.*\})\s*-->\s*$/);
    return match ? match[1] : null;
}

function formatRangeTitle(range: string): string {
    const trimmed = (range || "").trim();
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})$/);
    if (!match) return trimmed;
    return match[1] === match[2] ? match[1] : `${match[1]} ~ ${match[2]}`;
}

function findManagedMarkerRange(lines: string[], configLineIndex: number, isCallout: boolean, headers: string[]): {
    startMarkerIndex: number;
    endMarkerIndex: number;
    insertIndex: number;
} {
    const blockEnd = findDidaFocusBlockEnd(lines, configLineIndex, isCallout, headers);
    let startMarkerIndex = -1;
    let endMarkerIndex = -1;

    for (let i = configLineIndex + 1; i < blockEnd; i++) {
        const content = unquoteManagedLine(lines[i], isCallout).trim();
        if (content === DIDAFOCUS_BLOCK_START_MARKER) startMarkerIndex = i;
        if (content === DIDAFOCUS_BLOCK_END_MARKER) {
            endMarkerIndex = i;
            break;
        }
    }

    return {
        startMarkerIndex,
        endMarkerIndex,
        insertIndex: configLineIndex + 1
    };
}

function findDidaFocusBlockEnd(lines: string[], configLineIndex: number, isCallout: boolean, headers: string[]): number {
    for (let i = configLineIndex + 1; i < lines.length; i++) {
        if (matchDidaFocusHeader(lines[i], headers)) return i;
        const trimmed = lines[i].trim();
        if (isCallout && !trimmed.startsWith(">")) return i;
        if (!isCallout && /^#{1,6}\s+/.test(trimmed)) return i;
    }
    return lines.length;
}

function unquoteManagedLine(line: string, isCallout: boolean): string {
    if (!isCallout) return line;
    return line.replace(/^>\s?/, "");
}

function getDidaFocusCandidateHeaders(targetHeader?: string): string[] {
    const headers = [targetHeader || "", "> [!didafocus]"]
        .map((header) => (header || "").trim())
        .filter(Boolean);
    return Array.from(new Set(headers));
}

function normalizeProjectKey(project: string): string {
    const trimmed = project.trim();
    return /^(id|name):/.test(trimmed) ? trimmed : `name:${trimmed}`;
}

function isValidDateOnly(value: string): boolean {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function invalidConfig(error: string): {
    config: DidaFocusBlockConfig;
    range: DidaFocusBlockRange;
    projectKeys: string[];
    error: string;
} {
    return {
        config: { range: "", projects: [] },
        range: { type: "custom", startDate: "1970-01-01", endDate: "1970-01-01" },
        projectKeys: [],
        error
    };
}
