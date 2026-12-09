// Records the README's GIFs from the dev page in demo mode (npm run dev must be serving dist/).
//   node scripts/record-gifs.mjs            → images/*.gif
// Needs Chrome (CHROME_BIN, default /opt/google/chrome/chrome) and ffmpeg.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const URL_ = 'http://localhost:5178/dev/?clean&doc=demo.md';
const W = 960;
const H = 620;
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? '/opt/google/chrome/chrome', args: ['--headless=new'] });

async function scene(name, run) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mdb-rec-'));
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  const page = await ctx.newPage();
  await page.goto(URL_);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('.block');
  await page.mouse.move(W / 2, H - 40);
  await page.waitForTimeout(400);

  // Chrome's screencast: one JPEG per painted frame, with its time.
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ data: f.data, t: f.metadata.timestamp });
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  await page.waitForTimeout(300);
  await run(page);
  await page.waitForTimeout(1200);
  await cdp.send('Page.stopScreencast');
  await ctx.close();

  // ffmpeg concat list: each frame shown until the next one.
  let list = '';
  frames.forEach((f, i) => {
    const file = path.join(dir, `f${String(i).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    const dur = i + 1 < frames.length ? frames[i + 1].t - f.t : 1.2;
    list += `file '${file}'\nduration ${Math.max(0.02, dur).toFixed(3)}\n`;
  });
  list += `file '${path.join(dir, `f${String(frames.length - 1).padStart(5, '0')}.jpg`)}'\n`;
  writeFileSync(path.join(dir, 'list.txt'), list);
  const out = path.join(root, 'images', `${name}.gif`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf',
    'fps=14,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', out]);
  rmSync(dir, { recursive: true, force: true });
  console.log('wrote', out, frames.length, 'frames');
}

const center = async (loc) => {
  const b = await loc.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, b };
};
const glide = async (page, loc, dx = 0, dy = 0) => {
  const c = await center(loc);
  await page.mouse.move(c.x + dx, c.y + dy, { steps: 18 });
  return c;
};
const type = (page, text) => page.keyboard.type(text, { delay: 70 });

// 1. Writing: slash menu, Markdown shortcuts, Enter for the next item.
await scene('writing', async (page) => {
  const notes = page.locator('.view', { hasText: 'Notes go here.' });
  await glide(page, notes, 60);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await type(page, '/head');
  await page.waitForTimeout(700);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await type(page, 'Next steps');
  await page.keyboard.press('Enter');
  await type(page, '[] Record the GIFs');
  await page.keyboard.press('Enter');
  await type(page, 'Write the README');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await type(page, '> Tip: type / anywhere');
  await page.keyboard.press('Escape');
});

// 2. Tables: hover a column and a row, edit a cell, size a column, insert a column from the title's menu.
await scene('tables', async (page) => {
  await glide(page, page.locator('th.colhead').nth(2));
  await page.waitForTimeout(700);
  await glide(page, page.locator('td.rownum').nth(1));
  await page.waitForTimeout(700);
  const cell = page.locator('td.cell[data-r="1"][data-c="2"]');
  await glide(page, cell);
  await page.mouse.dblclick((await center(cell)).x, (await center(cell)).y);
  await page.keyboard.press('Control+a');
  await type(page, 'Done');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const res = page.locator('th.colhead[data-c="0"] .col-resizer');
  const r = await glide(page, res);
  await page.mouse.down();
  await page.mouse.move(r.x + 90, r.y, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const owner = page.locator('th.colhead[data-c="1"]');
  await glide(page, owner);
  const o = await center(owner);
  await page.mouse.click(o.x, o.y, { button: 'right' });
  await page.waitForTimeout(700);
  await glide(page, page.locator('.fake-menu >> text=Insert column right'));
  await page.waitForTimeout(250);
  await page.locator('.fake-menu >> text=Insert column right').click();
  await page.waitForSelector('textarea.cell-editor');
  await page.waitForTimeout(300);
  await type(page, 'Due');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  await type(page, 'Friday');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await type(page, 'Monday');
  await page.keyboard.press('Enter');
  await page.mouse.move(W - 80, H - 80, { steps: 15 });
});

// 3. Blocks: drag a block by its handle, then colour it from the block menu.
await scene('blocks', async (page) => {
  const quote = page.locator('.t-quote');
  await glide(page, quote);
  await page.waitForTimeout(300);
  const handle = page.locator('.t-quote .handle');
  const h = await glide(page, handle);
  await page.waitForTimeout(300);
  const target = await center(page.locator('.t-h2'));
  await page.mouse.down();
  await page.mouse.move(h.x + 5, h.y - 10, { steps: 4 });
  await page.mouse.move(h.x + 40, target.b.y + 4, { steps: 25 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForTimeout(600);
  await glide(page, page.locator('.t-quote'));
  const h2 = await glide(page, page.locator('.t-quote .handle'));
  await page.mouse.click(h2.x, h2.y);
  await page.waitForTimeout(700);
  const color = page.locator('.fake-menu > .item.has-sub', { hasText: 'Color' });
  const cl = await center(color);
  await page.mouse.move(cl.x - 40, cl.y, { steps: 12 });
  await page.waitForTimeout(500);
  const blue = page.locator('.fake-menu .flyout .item', { hasText: 'Blue' });
  const bl = await center(blue);
  // across the row into the flyout, then down: the flyout stays open
  await page.mouse.move(bl.x - 20, cl.y, { steps: 10 });
  await page.mouse.move(bl.x, bl.y, { steps: 12 });
  await page.waitForTimeout(300);
  await page.mouse.click(bl.x, bl.y);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.mouse.move(W - 60, H - 60, { steps: 15 });
});

await browser.close();
