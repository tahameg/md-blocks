// The version to release: package.json's version if it is ahead of the last v* tag
// (a manual minor / major bump), otherwise the last tag's patch + 1.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const parse = (v) => v.replace(/^v/, '').split('.').map(Number);
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const base = parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
const tags = execSync('git tag --list "v*"', { encoding: 'utf8' })
  .split('\n')
  .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
  .map(parse)
  .sort(cmp);
const last = tags[tags.length - 1];
const next = !last || cmp(base, last) > 0 ? base : [last[0], last[1], last[2] + 1];
console.log(next.join('.'));
