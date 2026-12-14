// Bundles the extension (Node) and the webview (browser), copies the CSS and codicons into dist/.
import { build, context } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');
const root = new URL('../', import.meta.url).pathname;
mkdirSync(`${root}dist/media`, { recursive: true });

const copy = () => {
  cpSync(`${root}webview/style.css`, `${root}dist/media/style.css`);
  cpSync(`${root}node_modules/@vscode/codicons/dist/codicon.css`, `${root}dist/media/codicon.css`);
  cpSync(`${root}node_modules/@vscode/codicons/dist/codicon.ttf`, `${root}dist/media/codicon.ttf`);
  mkdirSync(`${root}dist/dev`, { recursive: true });
  cpSync(`${root}dev/index.html`, `${root}dist/dev/index.html`);
  cpSync(`${root}dev/sample.md`, `${root}dist/dev/sample.md`);
  cpSync(`${root}dev/demo.md`, `${root}dist/dev/demo.md`);
  cpSync(`${root}dev/wide.md`, `${root}dist/dev/wide.md`);
  mkdirSync(`${root}dist/dev/assets`, { recursive: true });
  cpSync(`${root}images/icon.png`, `${root}dist/dev/assets/sample.png`);
};

const builds = [
  { entryPoints: [`${root}src/extension.ts`], outfile: `${root}dist/extension.js`, platform: 'node', format: 'cjs', external: ['vscode'], target: 'node18' },
  { entryPoints: [`${root}webview/main.ts`], outfile: `${root}dist/webview.js`, platform: 'browser', format: 'iife', target: 'chrome114' },
  { entryPoints: [`${root}dev/harness.ts`], outfile: `${root}dist/dev/harness.js`, platform: 'browser', format: 'iife', target: 'chrome114' },
  // The diagram engine (Mermaid + Visimer): its own file, loaded by the webview only when needed.
  { entryPoints: [`${root}webview/diagram-lib.ts`], outfile: `${root}dist/diagram.js`, platform: 'browser', format: 'iife', target: 'chrome114', minify: true, sourcemap: false, logLevel: 'warning' },
].map((o) => ({ bundle: true, sourcemap: true, logLevel: 'info', ...o }));

copy();
if (watch) {
  for (const o of builds) await (await context(o)).watch();
} else {
  await Promise.all(builds.map((o) => build(o)));
}
