# DidaFocus User Guide

## Get started

1. Open **Settings → DidaFocus → OAuth** and authorize your Dida365 or TickTick account.
2. Open the DidaFocus sidebar from the ribbon or run **Open DidaFocus**.
3. Run **Sync tasks now** once to load your tasks.

Enable automatic sync under **Settings → DidaFocus → Sync** for daily use.

## Manage tasks

The sidebar lets you create, edit, complete, reorder, and move tasks between projects. Drag a task under another task to make it a subtask. Dates, reminders, priorities, and repeat rules are synchronized in both directions.

## Native Obsidian tasks

Enable **Native task sync** under Sync settings. Use a normal `- [ ]` task in Markdown, then run **Insert/create Dida task** to create or link it. Checking the task later updates the remote task.

When **Create subtasks from indentation** is enabled, indented checkboxes become subtasks of the nearest preceding checkbox with less indentation and inherit the parent's project. Sync or link each parent before creating its children; if the parent has no Dida link yet, or the child explicitly names a different project, DidaFocus stops instead of creating an inconsistent task.

## Write tasks to notes

Run **Sync tasks to note** and choose a day, week, month, year, or custom range. Select the project scope and destination folder. DidaFocus writes a Markdown summary using the configured block and path patterns.

### Embed a live task list in a note

Add a `didafocus` code block to render an interactive task list inside the note itself:

````md
```didafocus
{"range":"today","projects":["Work"]}
```
````

- `range`: `today` / `tomorrow` / `next3days` / `next7days` / `overdue` / `all`, a single day (`2026-01-31`) or a span (`2026-01-01 ~ 2026-01-31`). Defaults to `today`.
- `projects`: optional list of project names, project ids, or `id:<projectId>`.
- `title`: optional custom heading. When omitted, the heading follows `range` automatically (Today's tasks / Tomorrow's tasks / …); use the `{range}` placeholder to mix in the range text, e.g. `"{range} tasks"`.
- `view`: optional, `task` (task list) / `timeblock` (calendar/time blocks) / `note`; setting `view` renders the full task view (same implementation as the sidebar) instead of the compact list.
- `hideTitle`: optional; `true` hides the title (the header title in the full view, the block heading in the compact list).

The full view can also start in a specific mode, for example calendar:

```md
```didafocus
{"view":"timeblock","hideTitle":true}
```
```

**Empty block = full view**: leaving the `didafocus` block empty mounts the *same implementation* as the sidebar (create bar, date filter, search, list / calendar / time block / note views, drag, multi-select, context menu), embedded in the note at 60% of the viewport height. A non-empty block renders the compact filtered list instead.

Checkboxes complete tasks in place, and clicking a title opens the task details panel (title, description, check items, priority, dates, project). Right-click a row (long-press on mobile) to open the same menu as the task list: quick dates, priority, move to project, add subtask, link parent, tags, duplicate, abandon, delete, and start focus. Reading view renders it directly; in Live Preview the block renders when the cursor is outside it. The **Insert inline DidaFocus task block** command inserts the template.


## Sync Dida notes

Enable **Dida note sync**, select projects, and choose a destination folder. Run **Sync Dida notes to Obsidian**. Each remote NOTE is stored as a Markdown file that can be edited locally and synchronized again.

## Calendar, time blocks, and Pomodoro

Use the view controls at the top of the sidebar to switch between the task list, time-block schedule, timeline calendar, and Pomodoro focus mode. Calendar views can include completed tasks for review.

## MCP / AI integration

Desktop users can enable the local MCP server under **Settings → DidaFocus → MCP**. Copy the generated token into an MCP-compatible AI client. Start with read-only mode, then enable write operations only when needed.

## Troubleshooting

- Re-authorize if the OAuth token has expired.
- Run a manual sync after restoring network connectivity.
- Use **Settings → DidaFocus → Advanced → Reset task data** only when you need to rebuild the local cache from the cloud.
- Set **UI language** under **Settings → DidaFocus → Views** to Auto, English, or Simplified Chinese. Changes apply after reloading the plugin.
