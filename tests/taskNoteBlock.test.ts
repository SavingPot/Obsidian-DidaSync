import assert from "node:assert/strict";
import {
    DIDAFOCUS_BLOCK_END_MARKER,
    DIDAFOCUS_BLOCK_START_MARKER,
    insertDidaFocusBlock,
    parseDidaFocusBlocks,
    parseDidaFocusBlockConfig,
    replaceDidaFocusBlockContent,
    replaceDidaFocusBlockDeclaration,
    serializeDidaFocusBlockConfig
} from "../src/taskNoteBlock";

{
    const parsed = parseDidaFocusBlockConfig('{"range":"2026-01-01~2026-12-31","projects":["project1","id:abc"]}');
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.range, {
        type: "custom",
        startDate: "2026-01-01",
        endDate: "2026-12-31"
    });
    assert.deepEqual(parsed.config.projects, ["project1", "id:abc"]);
    assert.deepEqual(parsed.projectKeys, ["name:project1", "id:abc"]);
}

{
    const parsed = parseDidaFocusBlockConfig('{"range":"2026-06-17"}');
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.range, {
        type: "day",
        startDate: "2026-06-17",
        endDate: "2026-06-17"
    });
}

{
    const parsed = parseDidaFocusBlockConfig('{"range":"2026-12-31~2026-01-01"}');
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.range, {
        type: "custom",
        startDate: "2026-01-01",
        endDate: "2026-12-31"
    });
}

{
    const parsed = parseDidaFocusBlockConfig("{bad json");
    assert.equal(parsed.error, "Invalid didafocus JSON");
}

{
    const parsed = parseDidaFocusBlockConfig('{"range":"2026-99-99"}');
    assert.equal(parsed.error, "Invalid didafocus range");
}

{
    assert.equal(
        serializeDidaFocusBlockConfig({ range: "2026-06-17", projects: [] }),
        '{"range":"2026-06-17"}'
    );
    assert.equal(
        serializeDidaFocusBlockConfig({ range: "2026-01-01~2026-12-31", projects: ["project1", "id:abc"] }),
        '{"range":"2026-01-01~2026-12-31","projects":["project1","id:abc"]}'
    );
}

{
    const lines = [
        "# Project",
        "> [!didafocus] 本周任务",
        '> <!-- didafocus:config {"range":"2026-06-17","projects":["project1"]} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] old task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`,
        "> trailing line"
    ];

    const blocks = parseDidaFocusBlocks(lines);
    assert.equal(blocks.length, 1);
    const [block] = blocks;
    assert.equal(block.lineIndex, 1);
    assert.equal(block.configLineIndex, 2);
    assert.equal(block.title, "本周任务");
    assert.equal(block.isCallout, true);
    assert.equal(block.startMarkerIndex, 3);
    assert.equal(block.endMarkerIndex, 5);
    assert.equal(block.insertIndex, 3);

    const replaced = replaceDidaFocusBlockContent(lines, block, ["> - [ ] new task"]);
    assert.deepEqual(replaced.slice(1, 7), [
        "> [!didafocus] 本周任务",
        '> <!-- didafocus:config {"range":"2026-06-17","projects":["project1"]} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] new task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`,
        "> trailing line"
    ]);
}

{
    const lines = [
        "> [!todo] 2026-06-17",
        '> <!-- didafocus:config {"range":"2026-06-17"} -->',
        "> trailing line",
        "> [!didafocus] 2026-06-18",
        '> <!-- didafocus:config {"range":"2026-06-18"} -->'
    ];
    const blocks = parseDidaFocusBlocks(lines, "> [!todo]");
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].range.startDate, "2026-06-17");
    assert.equal(blocks[1].range.startDate, "2026-06-18");
}

{
    const lines = [
        "## Tasks 本周",
        '<!-- didafocus:config {"range":"2026-06-17"} -->',
        DIDAFOCUS_BLOCK_START_MARKER,
        "- [ ] old task",
        DIDAFOCUS_BLOCK_END_MARKER,
        "## Next"
    ];
    const blocks = parseDidaFocusBlocks(lines, "## Tasks");
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].isCallout, false);
    assert.equal(blocks[0].title, "本周");
    assert.equal(blocks[0].startMarkerIndex, 2);
    assert.equal(blocks[0].endMarkerIndex, 4);

    const replaced = replaceDidaFocusBlockContent(lines, blocks[0], ["- [ ] new task"]);
    assert.deepEqual(replaced.slice(0, 6), [
        "## Tasks 本周",
        '<!-- didafocus:config {"range":"2026-06-17"} -->',
        DIDAFOCUS_BLOCK_START_MARKER,
        "- [ ] new task",
        DIDAFOCUS_BLOCK_END_MARKER,
        "## Next"
    ]);
}

{
    const lines = [
        "> [!didafocus] 本周任务",
        '> <!-- didafocus:config {"range":"2026-06-17"} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] existing task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`
    ];
    const [block] = parseDidaFocusBlocks(lines);
    const replaced = replaceDidaFocusBlockDeclaration(lines, block, "> [!todo]", {
        range: "2026-06-18",
        projects: ["project1"]
    });
    assert.deepEqual(replaced, [
        "> [!todo] 本周任务",
        '> <!-- didafocus:config {"range":"2026-06-18","projects":["project1"]} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] existing task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`
    ]);
}

{
    const lines = [
        "> [!didafocus] 2026-06-17",
        '> <!-- didafocus:config {"range":"2026-06-17"} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] existing task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`
    ];
    const [block] = parseDidaFocusBlocks(lines);
    const replaced = replaceDidaFocusBlockDeclaration(lines, block, "## Tasks", {
        range: "2026-06-18",
        projects: []
    });
    assert.deepEqual(replaced, [
        "## Tasks 2026-06-17",
        '<!-- didafocus:config {"range":"2026-06-18"} -->',
        DIDAFOCUS_BLOCK_START_MARKER,
        "- [ ] existing task",
        DIDAFOCUS_BLOCK_END_MARKER
    ]);
}

{
    const lines = [
        "## Tasks 2026-06-17",
        '<!-- didafocus:config {"range":"2026-06-17"} -->',
        DIDAFOCUS_BLOCK_START_MARKER,
        "- [ ] existing task",
        DIDAFOCUS_BLOCK_END_MARKER
    ];
    const [block] = parseDidaFocusBlocks(lines, "## Tasks");
    const replaced = replaceDidaFocusBlockDeclaration(lines, block, "> [!todo]", {
        range: "2026-06-18",
        projects: []
    });
    assert.deepEqual(replaced, [
        "> [!todo] 2026-06-17",
        '> <!-- didafocus:config {"range":"2026-06-18"} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        "> - [ ] existing task",
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`
    ]);
}

{
    const inserted = insertDidaFocusBlock(["# Note"], 1, {
        header: "> [!todo]",
        config: { range: "2026-06-17", projects: [] }
    });
    assert.deepEqual(inserted, [
        "# Note",
        "> [!todo] 2026-06-17",
        '> <!-- didafocus:config {"range":"2026-06-17"} -->',
        `> ${DIDAFOCUS_BLOCK_START_MARKER}`,
        `> ${DIDAFOCUS_BLOCK_END_MARKER}`
    ]);
}

{
    const inserted = insertDidaFocusBlock(["# Note", "body"], 1, {
        header: "## Tasks",
        title: "本周任务",
        config: { range: "2026-06-17", projects: ["project1"] }
    });
    assert.deepEqual(inserted, [
        "# Note",
        "## Tasks 本周任务",
        '<!-- didafocus:config {"range":"2026-06-17","projects":["project1"]} -->',
        DIDAFOCUS_BLOCK_START_MARKER,
        DIDAFOCUS_BLOCK_END_MARKER,
        "body"
    ]);
}

{
    // 旧格式（标题里带 JSON）不再识别
    const lines = ['> [!didafocus] {"range":"2026-06-17"}'];
    assert.deepEqual(parseDidaFocusBlocks(lines), []);
}

console.log("taskNoteBlock tests passed");
