# MD Blocks

A Notion-style block editor for Markdown files in VS Code. While the extension is installed, every
`.md` file opens in it (the title bar's "Open as Text" button opens the plain text editor).

- **The file stays standard Markdown.** Each block keeps its source exactly; editing one block changes
  only its lines. Opening a file never changes it.
- **Viewer-only details** (column widths, row heights, table height, block colours) are kept in a
  local database in VS Code's global storage, never in the file. A file is recognised by its path,
  then by its inode (moved outside VS Code), then by its content.

## Using it

- Click a block to edit it (its raw Markdown). `Esc` selects the block; arrows move between blocks.
- `/` opens the block menu. Shortcuts at the start of a line: `# `, `## `, `### `, `- `, `1. `, `[] `, `> `, ```` ``` ````, `---`.
- `Enter` splits, `Backspace` at the start turns a block into text or joins it with the one above.
- Blocks: drag `⋮⋮` to move, click it (or right-click the block) for the menu: turn into, colour,
  duplicate, move, delete. `Alt+↑/↓` or `Ctrl+Shift+↑/↓` move the block; `Ctrl+D` duplicates.
- Tables: click a cell / a title (whole column) / a row number (whole row); double-click, `Enter`,
  `F2` or just typing edits; `Tab` and `Enter` move on like Excel. Drag the edges of titles and row
  numbers to size columns and rows, the bar under a long table to make it taller (double-click
  resets). Right-click a title, a row number, a cell or the corner for VS Code's own menus. Pasting
  cells from Excel or Sheets fills (and grows) the table.

## Development

```bash
npm install
npm run build          # dist/ (also regenerates the menus in package.json from menus.json)
npm test               # parser, codecs, tables, block ids, the local store
npm run test:vscode    # the extension inside the installed VS Code (throw-away profile)
npm run dev            # the webview in a browser: http://localhost:5178/dev/
npm run package        # md-blocks.vsix
```

F5 in this folder opens a VS Code window with the extension loaded. Native menus are defined in
`menus.json`; edit that, not the generated parts of `package.json`.

## Releases

Every push to `master` runs `.github/workflows/release.yml`: tests, then the next version (the last
`v*` tag's patch + 1, or `package.json`'s version when you raise it there for a minor / major), then
the VS Code Marketplace (secret `VSCE_PAT`), Open VSX (secret `OVSX_PAT`) and a GitHub release with
the `.vsix`. A store whose token isn't set is skipped with a warning.
