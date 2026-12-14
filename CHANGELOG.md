# Changelog

Every push to `master` is released with the next patch version; the full list of changes for each
version is on its [GitHub release](https://github.com/tahameg/md-blocks/releases).

## Unreleased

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
