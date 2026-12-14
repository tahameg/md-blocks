<p align="center"><img src="images/icon.png" width="128" alt="MD Blocks icon"></p>

<h1 align="center">MD Blocks</h1>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=tahameg.md-blocks"><img src="https://img.shields.io/visual-studio-marketplace/v/tahameg.md-blocks?label=Marketplace" alt="Marketplace version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=tahameg.md-blocks"><img src="https://img.shields.io/visual-studio-marketplace/i/tahameg.md-blocks" alt="Installs"></a>
  <a href="https://github.com/tahameg/md-blocks/actions/workflows/release.yml"><img src="https://github.com/tahameg/md-blocks/actions/workflows/release.yml/badge.svg" alt="Release"></a>
</p>

MD Blocks is a Notion-style block editor for Markdown files in VS Code (1.90+). While it is installed, every `.md` and `.markdown` file opens in it. Click **Open as Text** in the editor title bar to switch to the normal text editor, and click **Open in MD Blocks** to come back.

For its main features, MD Blocks is WYSIWYG. Headings, lists, to-dos, quotes, code, tables, and images look the way the Markdown renders, and you edit them in place. Text is edited as rich text too: bold, italic, code and links stay formatted while you type. Select text for a small toolbar (bold, italic, strikethrough, code), or use `Ctrl+B` and `Ctrl+I`. Typed `*` and `_` stay plain characters. Press `Ctrl+Shift+R` to see and edit the block's Markdown as it is written (`**bold**`), and again to go back (each new edit starts as rich text); a line at the bottom of the editor shows which mode you are in. A text that rich editing would rewrite (for example a hard line break) opens as Markdown, so opening and leaving a block never changes the file. `Shift+Enter` starts a new line in the same block, and a line break shows as one (as on GitHub comments; GitHub's file view and VS Code's preview join such lines). An empty line inside a block is written as a line holding only `<br>`, since two newlines in a row would end the paragraph.

On top of that, the viewer adds a few extras for a better-looking page, such as block colours and table sizes. Only MD Blocks shows them, and they never go into the file. Undo, redo, save, and the unsaved marker are all VS Code's own.

![Writing with the slash menu and Markdown shortcuts](images/writing.gif)

## Install

Search for **MD Blocks** in the Extensions view, or run:

```bash
code --install-extension tahameg.md-blocks
```

## The file stays plain Markdown

What you see in a block is what the file holds. Opening a file never changes it. Editing one block changes only that block's lines, leaving the rest of the file untouched. Front matter, raw HTML, footnotes, and link definitions stay as they are and appear as source blocks.

## Viewer extras

Some things make the page easier to read in MD Blocks but have no place in standard Markdown: block colours, column widths, row heights, and table height. MD Blocks keeps them on your computer in a local database inside VS Code's global storage, never in the file. In any other editor or viewer, and for anyone else who opens the file, it is plain Markdown without them. MD Blocks finds a file again by its path, then by its inode (if moved outside VS Code), and then by its content.

## Blocks

Click a block to edit it, or type `/` to open the block menu. Drag `⋮⋮` to move a block, and click `⋮⋮` or right-click the block for its menu (turn into, colour, duplicate, move, delete).

To select whole blocks, drag from the empty space beside them (the page's margins): every block the drag reaches is selected and highlighted as one piece. A drag that starts in a block's text selects text; once it leaves the block it selects blocks instead. `Shift` or `Ctrl` while dragging adds to the selection. Copy (`Ctrl+C`), cut (`Ctrl+X`) and paste (`Ctrl+V`) then work on whole blocks: pasted in MD Blocks they come back as the same blocks (with their colours and table sizes), even while you are typing in a paragraph; pasted anywhere else they are their Markdown.

![Moving a block and giving it a colour](images/blocks.gif)

| Action | Shortcut |
| --- | --- |
| Select the block | `Esc` |
| Select blocks | Drag from the margin; `Shift+↑/↓`, `Shift`+click; `Ctrl+A` |
| Copy, cut, paste blocks | `Ctrl+C`, `Ctrl+X`, `Ctrl+V` (as blocks in MD Blocks, as Markdown elsewhere) |
| Bold, italic (or the toolbar over a selection) | `Ctrl+B`, `Ctrl+I` |
| Edit as Markdown / back to rich text | `Ctrl+Shift+R` (setting `mdBlocks.rawModeShortcut`) |
| Move between blocks | Arrow keys |
| Open the block menu | `/` |
| Start-of-line shortcuts | `# `, `## `, `### `, `- `, `1. `, `[] `, `> `, ```` ``` ````, `---` |
| Split a block | `Enter` |
| Turn block into text or join with the one above (at the start) | `Backspace` |
| Move the block | `Alt+↑/↓` or `Ctrl+Shift+↑/↓` |
| Duplicate the block | `Ctrl+D` |

## Images

Type `/image` to add an image block. Choose a file, drop one (hold `Shift` while dragging into the editor), or paste one with `Ctrl+V`; or switch to **Embed link** and paste a URL. Pasting or dropping an image anywhere in the page also adds an image block.

Added files are copied into the workspace's assets folder, and the block writes a standard `![caption](path)` with a path relative to the Markdown file. The first time, MD Blocks asks you to choose this folder from the folders inside the opened folder (or to create a new one there); a folder outside it is not accepted, because VS Code shows images only from opened folders. You can change it from the image panel, the image's context menu, or the **MD Blocks: Choose Assets Folder for Images** command. A file with the same name is never overwritten. Hover over an image to replace it, and type under it to set its caption (alt text).

## Diagrams

Type `/diagram` for a flowchart, or `/sequence`, `/class`, `/state`, `/er`, `/gantt`, `/mind map` or `/pie` for other kinds. A diagram is a standard ` ```mermaid ` code block, and existing Mermaid blocks open as diagrams too.

Edit it on the canvas: click a node for its menu (shape, colour, duplicate, delete), double-click a label to rename it, drag from one node to another with the connect tool (or `Alt`+drag) to link them, and use `+` to add a node. Every change rewrites only the lines it touches, so comments and formatting in the Mermaid code stay as they are. The **Mermaid** tab shows the code for editing by hand; both stay in sync. Mermaid lays the diagram out itself, so nodes are not dragged to positions. Flowchart, sequence, state, class, ER, pie, and Gantt diagrams can be fully edited on the canvas; the other kinds let you edit their items. Drag the bar under a diagram to make it taller (viewer-only). The visual editing is built on [Visimer](https://github.com/inkeep/visimer) and [Mermaid](https://mermaid.js.org).

## Tables

Click any cell, column title, or row number to work with a table. Right-clicking a title, a row number, a cell, or the table corner opens a native VS Code context menu.

![Editing a table: hover, edit a cell, size a column, insert a column](images/tables.gif)

| Action | How |
| --- | --- |
| Select a cell, column, or row | Click a cell, a title (whole column), or a row number (whole row) |
| Edit a cell | Double-click, press `Enter` or `F2`, or just type |
| Move on (like Excel) | `Tab` and `Enter` |
| Size columns, rows, or a long table | Drag the edges of titles and row numbers to size columns and rows, or drag the bar under a long table to make it taller (double-click resets) |
| Fill and grow the table | Paste cells from Excel or Sheets |

## Settings

`mdBlocks.pageWidth` sets the page width in pixels. The default is `1200`, and `0` uses the full width.
The ↔ button in the editor's title bar (or **MD Blocks: Page Width…**) picks Narrow, Medium, Wide,
Full width or a custom width. A table wider than the page shows **Expand** at its top right on hover:
it then spreads over the whole editor (remembered per table, not written into the file).

`mdBlocks.rawModeShortcut` is the key that switches the text being edited between rich text and Markdown (default `ctrl+shift+r`; e.g. `alt+m`, `cmd+shift+e`).

`mdBlocks.assetsFolder` is the folder where added images are copied, relative to the workspace folder and inside it (it is saved in the workspace settings when you choose it). Adding images needs the file's folder to be open in VS Code.

## Status

MD Blocks is early (`0.1.x`). You can find the source code at [https://github.com/tahameg/md-blocks](https://github.com/tahameg/md-blocks).

## Development

```bash
npm install
npm run build          # dist/ (also regenerates the menus in package.json from menus.json)
npm test               # parser, codecs, tables, block ids, the local store
npm run test:vscode    # the extension inside the installed VS Code (throw-away profile)
npm run dev            # the webview in a browser: http://localhost:5178/dev/
npm run package        # md-blocks.vsix
```

Press `F5` in this folder to open a VS Code window with the extension loaded. Native menus live in `menus.json`. Edit `menus.json`, not the generated parts of `package.json`.

## Releases

Every push to `master` runs `.github/workflows/release.yml`. It runs the tests and computes the next version: the last `v*` tag's patch + 1, or `package.json`'s version when you raise it there for a minor or major release. It then publishes to the VS Code Marketplace through trusted publishing (no token: the `tahameg` publisher allows this repository's `release.yml`), to Open VSX (secret `OVSX_PAT`, skipped with a warning while it is not set), and to a GitHub release with the `.vsix`.

## License

[MIT](LICENSE)
