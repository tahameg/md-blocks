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
  - `reconcile.ts` — stable block ids without ids in the file: anchors (type, hash, first line) +
    position. `protocol.ts` — messages and `BlockAttrs` (viewer-only data).
- `src/store.ts` — the local database: JSON files in VS Code's global storage
  (`index.json` + `files/<id>.json`). A file is found by path, then inode (moved outside VS Code),
  then content (block hashes). Anchors are saved on document save; attrs immediately.
- `webview/` — plain TypeScript DOM (no framework): `render.ts` (block elements, reused by key),
  `edit.ts` (textarea editing, Notion keys, Markdown shortcuts), `slash.ts` (the `/` menu),
  `table.ts` (Excel-like grid: row numbers, hover, select, edit, resize, TSV paste, menu actions),
  `ops.ts` (block operations), `main.ts` (messages, mouse, drag and drop, keyboard, menu dispatch),
  `style.css` (VS Code theme variables only).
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

- Open VSX: 0.1.2 was "Under review" on 2026-12-09; namespace ownership claim:
  https://github.com/EclipseFdn/open-vsx.org/issues/16991.
- Not used any more, can be removed by the owner: secret `VSCE_PAT`, the Azure DevOps token
  "md-blocks publish" (org `tahamgokdemir`), the Azure free subscription.
- Not verified in a real VS Code window: native menus, the ⋮⋮ click menu, Ctrl+Z after webview edits.
- Ideas not built yet: Tab / Shift+Tab nesting for list items, marquee selection of blocks, code
  syntax highlighting, Turkish UI strings.
