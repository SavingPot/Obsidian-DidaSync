import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { STYLE_SOURCES } from "./styles-config.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const STYLE_DIR = path.join(ROOT, "src/styles");
const BASELINE_FILE = path.join(ROOT, "scripts/styles-baseline.json");

function findMatchingBrace(text, openIndex) {
    let depth = 0;
    let quote = null;
    for (let i = openIndex; i < text.length; i++) {
        const ch = text[i];
        if (quote) {
            if (ch === "\\") { i++; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === "/" && text[i + 1] === "*") {
            const end = text.indexOf("*/", i + 2);
            i = end === -1 ? text.length : end + 1;
            continue;
        }
        if (ch === "{") depth++;
        else if (ch === "}") {
            depth--;
            if (depth === 0) return i;
        }
    }
    return -1;
}

function splitSelectorList(selector) {
    const parts = [];
    let current = "";
    let depth = 0;
    let quote = null;
    for (let i = 0; i < selector.length; i++) {
        const ch = selector[i];
        if (quote) {
            current += ch;
            if (ch === "\\") { current += selector[++i] || ""; continue; }
            if (ch === quote) quote = null;
            continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
        if (ch === "(" || ch === "[") depth++;
        else if (ch === ")" || ch === "]") depth--;
        if (ch === "," && depth === 0) {
            if (current.trim()) parts.push(current.replace(/\s+/g, " ").trim());
            current = "";
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current.replace(/\s+/g, " ").trim());
    return parts;
}

function parseFile(name, text, selectorMap, keyframes) {
    const scan = (start, end, context) => {
        let i = start;
        while (i < end) {
            while (i < end && /\s/.test(text[i])) i++;
            if (i >= end) break;
            if (text[i] === "/" && text[i + 1] === "*") {
                const close = text.indexOf("*/", i + 2);
                i = close === -1 ? end : close + 2;
                continue;
            }
            const preludeStart = i;
            while (i < end) {
                const ch = text[i];
                if (ch === "/" && text[i + 1] === "*") {
                    const close = text.indexOf("*/", i + 2);
                    i = close === -1 ? end : close + 2;
                    continue;
                }
                if (ch === '"' || ch === "'") {
                    const quote = ch;
                    i++;
                    while (i < end) {
                        if (text[i] === "\\") { i += 2; continue; }
                        if (text[i] === quote) { i++; break; }
                        i++;
                    }
                    continue;
                }
                if (ch === "{" || ch === ";") break;
                i++;
            }
            const prelude = text.slice(preludeStart, i).replace(/\s+/g, " ").trim();
            if (i >= end) break;
            if (text[i] === ";") { i++; continue; }
            const close = findMatchingBrace(text, i);
            if (close === -1) break;
            const line = text.slice(0, preludeStart).split("\n").length;
            if (prelude.startsWith("@media") || prelude.startsWith("@supports")) {
                scan(i + 1, close, context.concat(prelude));
            } else if (prelude.startsWith("@keyframes") || prelude.startsWith("@-webkit-keyframes")) {
                const keyName = prelude.replace(/^@(?:-webkit-)?keyframes\s+/, "");
                const list = keyframes.get(keyName) || [];
                list.push({ file: name, line, context: context.join(" / ") });
                keyframes.set(keyName, list);
            } else if (!prelude.startsWith("@")) {
                for (const selector of splitSelectorList(prelude)) {
                    const key = `${context.join("||")}\u0000${selector}\u0000${name}`;
                    // same selector may legitimately appear in multiple files? no: one definition point globally
                    const globalKey = `${context.join("||")}\u0000${selector}`;
                    const list = selectorMap.get(globalKey) || [];
                    list.push({ file: name, line, context: context.join(" / ") });
                    selectorMap.set(globalKey, list);
                    void key;
                }
            }
            i = close + 1;
        }
    };
    scan(0, text.length, []);
}

const entries = STYLE_SOURCES.map((name) => ({
    name,
    content: fs.readFileSync(path.join(STYLE_DIR, name), "utf8")
}));
const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8"));
const allText = entries.map((entry) => entry.content).join("\n");
const importantCount = (allText.match(/!important\b/g) || []).length;

const selectorMap = new Map();
const keyframes = new Map();
for (const { name, content } of entries) {
    parseFile(name, content, selectorMap, keyframes);
}

const duplicateSelectors = [];
for (const [key, locations] of selectorMap) {
    if (locations.length > 1) {
        const [context, selector] = key.split("\u0000");
        duplicateSelectors.push({ selector, context, locations });
    }
}
const duplicateKeyframes = [];
for (const [name, locations] of keyframes) {
    if (locations.length > 1) duplicateKeyframes.push({ name, locations });
}

let failed = false;
if (duplicateSelectors.length > 0) {
    failed = true;
    console.error(`\n[styles] 发现 ${duplicateSelectors.length} 个重复选择器（每个选择器只能有一个定义点）:`);
    for (const item of duplicateSelectors.slice(0, 50)) {
        console.error(`  - ${item.selector}  [${item.context || "top-level"}]`);
        console.error(`      ${item.locations.map((l) => `${l.file}:${l.line}`).join(", ")}`);
    }
    if (duplicateSelectors.length > 50) console.error(`  ... 共 ${duplicateSelectors.length} 处`);
}
if (duplicateKeyframes.length > 0) {
    failed = true;
    console.error(`\n[styles] 发现 ${duplicateKeyframes.length} 个重复 @keyframes:`);
    for (const item of duplicateKeyframes) {
        console.error(`  - ${item.name}: ${item.locations.map((l) => `${l.file}:${l.line}`).join(", ")}`);
    }
}

const budget = Number(baseline.importantMax ?? 0);
if (importantCount > budget) {
    failed = true;
    console.error(`\n[styles] !important 数量增加：当前 ${importantCount}，基线上限 ${budget}（新增 ${importantCount - budget}）`);
} else if (importantCount < budget) {
    console.warn(`[styles] !important 数量已低于基线：当前 ${importantCount}，基线 ${budget}（可下调 scripts/styles-baseline.json）`);
}

if (failed) process.exit(1);
console.log(`[styles] 检查通过：${STYLE_SOURCES.length} 个组件文件，0 个重复选择器，0 个重复 @keyframes，!important ${importantCount}/${budget}`);
