# AGENTS.md — MD Blocks

The guide for every agent (Claude Code loads it through `CLAUDE.md`). Read it before any work.

MD Blocks is a VS Code extension: a Notion-style block editor for Markdown. While it is installed,
every `.md` / `.markdown` file opens in it. The owner (GitHub `tahameg`) talks in Turkish; code,
comments, docs and the extension's UI are English. Keep documents plain and short.

## 1. Rules

1. **The file stays standard Markdown.** Never reformat what the user didn't edit. Viewer-only data
   (sizes, colours…) goes to the local store, never into the file.
2. **Every change goes through a pull request** (master is protected, §5). Work on a branch
   (`feature/…`, `fix/…`, `docs/…`), one commit per finished piece, tests green before each commit.
   **Branch from `origin/master`, never from another unmerged branch.** PRs are squash-merged, so a
   branch built on another one conflicts with master once that one is merged. If a stack can't be
   avoided, after the base PR is merged replay only your own commits:
   `git rebase --onto origin/master <last commit of the base branch> <your branch>`.
3. **Merging a PR publishes a new version** to the Marketplace and Open VSX. Don't merge without the
   owner's go-ahead (asking "merge?" is fine; the owner can merge without review).
4. Green before hand-off: `npm run typecheck`, `npm test`, `npm run package`; for UI changes also
   check the dev page (§3) and, when the extension side changed, `npm run test:vscode`.
5. Say plainly what was not verified (native menus and Ctrl+Z only work in a real VS Code window).

## 2. How it works

- `src/extension.ts`, `src/provider.ts` — a `CustomTextEditorProvider` (`mdBlocks.editor`). The
  `TextDocument` is the truth: save, undo, dirty state are VS Code's. The webview sends the whole
  block list; the extension writes it back as the smallest text replacement (`minimalDiff`).
  Own edits are not echoed (`expected` text); outside edits / undo are re-parsed and sent as `update`.
  `onWillSaveTextDocument` waits for queued writes (Ctrl+S right after typing).
- `src/shared/` (pure, unit-tested, used by both sides):
  - `blocks.ts` — markdown-it finds block boundaries only; each block keeps its source verbatim,
    the text between blocks is its `sep`. `serializeDoc(parseDoc(x)) === x` always. Empty
    paragraphs are editor-only (not written). `sep` undefined = safe default (tight list items,
    blank line otherwise); set it undefined when a block's neighbour or type changes.
  - `codec.ts` — block source ⇄ the text the user edits (markers stripped), turn-into, todos, code fences.
  - `table.ts` — GFM tables ⇄ model; unchanged rows keep their exact line, aligned tables stay aligned.
  - `image.ts` — image blocks: a paragraph that is exactly one `![alt](url "title")`; URL / caption
    edits keep the rest of the source. `diagram.ts` — a ```` ```mermaid ```` fence is a `diagram`
    block; templates for `/diagram`, `/sequence`, ….
  - `inline.ts` — inline Markdown ⇄ a model for rich text editing; each mark keeps its marker, escapes,
    entities and inline HTML keep their source. A text is edited rich only if it round-trips exactly
    (`richEditable`), so opening a block never changes it. Line breaks: views render with
    `breaks` (a newline shows as one, as in the editor); an empty line inside a block is a line
    holding only `<br>` (`EMPTY_LINE`, not on a block's first line: that would be an HTML block). `shortcut.ts` — key settings ("ctrl+shift+r").
  - `reconcile.ts` — stable block ids without ids in the file: anchors (type, hash, first line) +
    position. `protocol.ts` — messages and `BlockAttrs` (viewer-only data).
- `src/assets.ts` — the assets folder for images: per workspace folder, always inside it, kept in
  the `mdBlocks.assetsFolder` setting; copies never overwrite (`name-1.png`), one at a time.
- `src/pageWidth.ts` — the page width (`mdBlocks.pageWidth`, default 1200): the title-bar quick pick.
  A table wider than the page can spread over the editor (`TableAttrs.wide`; the webview measures
  `#app` into `--app-width`; the block takes the table's width, at most that, centred on the page;
  no button when the editor is no wider than the page).
- `src/store.ts` — the local database: JSON files in VS Code's global storage
  (`index.json` + `files/<id>.json`). A file is found by path, then inode (moved outside VS Code),
  then content (block hashes). Anchors are saved on document save; attrs immediately.
- `webview/` — plain TypeScript DOM (no framework): `editor.ts` (the text editor behind blocks and
  cells: `Ed`, rich = contenteditable over the inline model, raw = textarea; the selection toolbar;
  the mode hint at the bottom, which follows the focused editor; offsets are `md` (edit text) or
  `plain` (what is shown); bold/italic/code go through the model (`toggleFormat`), not execCommand;
  raw mode is per block (`S.rawEdit` = its id) or cell, every new edit starts rich),
  `render.ts` (block elements, reused by key; `S.rebuild` forces a block to be built again),
  `edit.ts` (textarea editing, Notion keys, Markdown shortcuts), `slash.ts` (the `/` menu),
  `table.ts` (Excel-like grid: row numbers, hover, select, edit, resize, TSV paste, menu actions),
  `ops.ts` (block operations), `main.ts` (messages, mouse, drag and drop, keyboard, menu dispatch),
  `selection.ts` (block selection with the mouse: a drag from outside the blocks draws a band; a text
  drag that leaves its block selects blocks; a press in a view lets the browser select and the release
  starts the edit with that selection), `clip.ts` (copied blocks: `text/plain` Markdown plus our type
  `application/x-md-blocks` with the blocks and their attrs; types are re-parsed on paste; the last
  copy is also matched by its text for a paste without our type), the selection is drawn as one slab
  per run of selected blocks (`paintSelection` in `render.ts`),
  `image.ts` (upload / link panel, paste and drop of images), `diagram.ts` (diagram blocks: a
  Visimer canvas over Mermaid plus a code tab; canvas Ctrl+Z goes to VS Code's undo),
  `style.css` (VS Code theme variables only).
- `webview/diagram-lib.ts` → `dist/diagram.js` (Mermaid 11 + Visimer, ~3.5 MB): a separate bundle the
  webview loads with the page's nonce only when a diagram is shown (`<body data-diagram-src>`).
  Visimer 1.2.0 quirks handled in `diagram.ts`: the engine always gets a final newline (else deletes
  throw "Overlapping text edits"); "+" uses the canvas's private `pendingEditEntity`. KaTeX is
  overridden in package.json (security fix) — check the override when Mermaid is upgraded.
- **Native context menus**: `menus.json` → `scripts/gen-menus.mjs` writes package.json's
  `contributes` (`webview/context` + submenus) on every build. Elements carry `data-vscode-context`
  (`webviewSection`: block / tableHeader / tableRow / tableCell / tableCorner / text). Commands are
  `mdBlocks.menu.<action>` and are forwarded to the webview (`runMenu`). Edit `menus.json`, never the
  generated parts of package.json. A click on ⋮⋮ dispatches a synthetic `contextmenu` event.

## 3. Commands

```bash
npm run build          # dist/ (+ menus into package.json)
npm test               # vitest: parser, codecs, tables, ids, store
npm run typecheck
npm run test:vscode    # the extension in the installed VS Code, throw-away profile (a window opens briefly)
npm run dev            # webview in a browser with a fake extension + fake menus: http://localhost:5178/dev/
                       #   ?clean&doc=demo.md = demo mode (no dev panel, visible pointer)
                       #   ?doc=wide.md&width=760 = wide tables on a narrow page (width=0: full)
npm run record-gifs    # README GIFs (images/*.gif) from the dev page in demo mode; needs `npm run dev` running
npm run package        # md-blocks.vsix
```
F5 in this folder opens an Extension Development Host. Browser checks: Chrome at
`/opt/google/chrome/chrome` with `playwright-core` (no downloaded browsers on this machine).

## 4. Releases

`.github/workflows/release.yml`, on every push to master (= every merged PR) except docs-only
changes (`AGENTS.md`, `CLAUDE.md`, `docs/**`):
tests → version → package → VS Code Marketplace → Open VSX → git tag + GitHub release with the `.vsix`.
- **Version**: the last `v*` tag's patch + 1, or package.json's version if it is higher (raise it
  there for a minor/major). CI never commits to master.
- **Marketplace**: publisher `tahameg`, trusted publishing (OIDC, `vsce publish --oidc`, no token).
  Policy "md-blocks release" on the publisher's Trusted Publishing tab allows `tahameg/md-blocks`
  → `release.yml`. Renaming the workflow file breaks it.
- **Open VSX**: namespace `tahameg`, secret `OVSX_PAT` (publish-only token scoped to the namespace;
  the workflow's `create-namespace` step fails harmlessly with it). Could move to Open VSX trusted
  publishing (`ovsx publish --trusted-publishing`) once the namespace ownership is confirmed.
- `.vscodeignore` keeps the package small (dist, icon, README, CHANGELOG, LICENSE). SVGs and GIFs
  stay out; README images are rewritten by vsce to `github.com/tahameg/md-blocks/raw/HEAD/…`.
- `pull_request` runs `.github/workflows/ci.yml` (typecheck, tests, package): the required check `test`.

## 5. Repository settings

- GitHub `tahameg/md-blocks`, public, MIT. Ruleset "Protect master": PR required with 1 approval,
  check `test` required, no deletion / force push. Repository admins may bypass **only through a PR**
  (merge their own PR without review: `gh pr merge <n> --squash --admin --delete-branch`).
- Icon: `images/icon.png` (from `assets/icon-a.svg`, 256 px). Publisher logo: `assets/publisher-logo-128.png`.

## 6. Open items

- Open VSX: namespace `tahameg` verified (claim closed 2026-12-09); the release workflow's
  `create-namespace` step is no longer needed.
- Not used any more, can be removed by the owner: secret `VSCE_PAT`, the Azure DevOps token
  "md-blocks publish" (org `tahamgokdemir`), the Azure free subscription.
- Not verified in a real VS Code window: whether Ctrl+Shift+R / Ctrl+B / Ctrl+I reach the webview
  before VS Code's own bindings, Ctrl+Z after rich edits, IME input in rich text, native menus, the ⋮⋮ click menu, Ctrl+Z after webview edits,
  image file / folder dialogs, image drops (Shift) and Ctrl+V, diagram canvas gestures and Ctrl+Z.
- After installing a new `.vsix` over the same version, reload the window (the old extension code
  keeps running; diagrams then say "reload the window").
- Not verified in a real VS Code window: whether our clipboard type survives VS Code's webview
  copy / paste (the text match covers the same editor), and Ctrl+X / Ctrl+V with blocks selected.
- Ideas not built yet: Tab / Shift+Tab nesting for list items, code
  syntax highlighting, Turkish UI strings.
