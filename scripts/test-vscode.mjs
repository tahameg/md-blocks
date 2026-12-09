// Runs test/vscode/suite.ts inside the installed VS Code, with a throw-away profile and no other
// extensions (your own VS Code settings and extensions are not touched).
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const root = new URL('../', import.meta.url).pathname;
await build({ entryPoints: [`${root}test/vscode/suite.ts`], outfile: `${root}dist/test/suite.js`, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], target: 'node18' });

const tmp = mkdtempSync(path.join(tmpdir(), 'mdb-vscode-'));
const userData = path.join(tmp, 'user-data');
const work = path.join(tmp, 'work');
spawnSync('mkdir', ['-p', work]);
const code = process.env.CODE_BIN ?? 'code';
const r = spawnSync(
  code,
  [
    '--new-window',
    '--wait',
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(tmp, 'extensions')}`,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    `--extensionDevelopmentPath=${root}`,
    `--extensionTestsPath=${root}dist/test/suite.js`,
    work,
  ],
  { env: { ...process.env, MDB_TEST_DIR: work, MDB_USER_DATA: userData }, stdio: 'inherit', timeout: 120000 },
);
let result = '';
try {
  result = readFileSync(path.join(work, 'result.txt'), 'utf8');
} catch {
  result = '(no result file)';
}
console.log(result);
rmSync(tmp, { recursive: true, force: true });
process.exit(r.status === 0 && !result.includes('FAIL') && result.includes('PASS') ? 0 : 1);
