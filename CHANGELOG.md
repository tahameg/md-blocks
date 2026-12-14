# Changelog

Every push to `master` is released with the next patch version; the full list of changes for each
version is on its [GitHub release](https://github.com/tahameg/md-blocks/releases).

## 0.2.0

- Block selection with the mouse: drag from the space beside the blocks to select whole blocks,
  shown as one highlighted piece (no half-selected text). A drag that starts in a block's text
  still selects text, and turns into a block selection once it leaves the block; a press in the
  text followed by a drag now really selects text (it used to only place the caret).
- Copied or cut blocks paste back as the same blocks in MD Blocks (also while typing in a
  paragraph, and with their colours and table sizes); anywhere else they paste as Markdown. After
  a cut, `Ctrl+V` puts the blocks back where they were.
- Line breaks show as line breaks, in the editor and after it (a `Shift+Enter` line no longer
  joins the one above once you leave the block). An empty line inside a block is written as a line
  holding only `<br>`, since two newlines in a row would end the paragraph.
- A click on a block that is only partly on screen no longer scrolls the page to show its top.

## 0.1.8

- Code and raw blocks keep their full height while edited (the editor shrank to one line and
  scrolled, so only one line showed).

## 0.1.7

- Text is edited as rich text: bold, italic, code and links stay formatted while typing, with a
  toolbar over a selection (bold, italic, strikethrough, code; also `Ctrl+B`, `Ctrl+I`). `Ctrl+Shift+R`
  switches to the Markdown as written and back; the key is the `mdBlocks.rawModeShortcut` setting.
  Table cells too. Text that rich editing would rewrite opens as Markdown.
- Tables: only one cell is edited at a time, `Esc` leaves the edit, and starting to edit a block or
  a cell ends the other edit. (A cell left unchanged used to keep its editor, and a later save could
  write another cell's text.)

## 0.1.6

- Tables wider than the page get an **Expand** button (top right, on hover) that spreads them over
  the editor (as wide as they need, centred); **Collapse** brings them back. Remembered per table, not written into the file.
- The page is wider by default (1200 px instead of 900). The ↔ button in the editor's title bar
  (**MD Blocks: Page Width…**) picks Narrow, Medium, Wide, Full width or a custom width.

## 0.1

- Block editor for Markdown: slash menu, Markdown shortcuts, drag and drop, block colours.
- Table editing: row numbers, column and row hover, cell editing, column, row and table sizing,
  native context menus, pasting from spreadsheets.
- Image blocks (`/image`): upload a file, drop or paste an image, or embed a link. Files are copied
  into a per-workspace assets folder (`mdBlocks.assetsFolder`), which you choose the first time.
- Diagram blocks (`/diagram` and other kinds): Mermaid diagrams edited on a canvas (add, connect,
  rename, restyle, delete) or as code; only the changed lines of the Mermaid code are rewritten.
- Viewer-only data (sizes, colours) in a local database; the file stays standard Markdown.
