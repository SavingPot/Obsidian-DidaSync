import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { STYLES_HEADER, STYLE_SOURCES } from "./styles-config.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const STYLE_DIR = path.join(ROOT, "src/styles");

export function buildStyles(root = ROOT) {
    const dir = path.join(root, "src/styles");
    const chunks = [STYLES_HEADER];
    for (const name of STYLE_SOURCES) {
        const file = path.join(dir, name);
        if (!fs.existsSync(file)) {
            throw new Error(`缺少样式源文件：src/styles/${name}`);
        }
        const content = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").trimEnd();
        chunks.push(`/* ===== ${name} ===== */\n\n${content}\n`);
    }
    const output = chunks.join("\n");
    fs.writeFileSync(path.join(root, "styles.css"), output, "utf8");
    return output;
}

export function watchStyles(root = ROOT) {
    const dir = path.join(root, "src/styles");
    let timer = null;
    const rebuild = () => {
        try {
            buildStyles(root);
            console.log("[styles] rebuilt styles.css");
        } catch (error) {
            console.error("[styles] build failed", error);
        }
    };
    const watcher = fs.watch(dir, { persistent: true }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(rebuild, 80);
    });
    watcher.on("error", (error) => console.error("[styles] watch error", error));
    return watcher;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    buildStyles();
    console.log(`[styles] wrote styles.css (${STYLE_SOURCES.length} component files)`);
}
