// End-to-end test against the real page in headless Chromium.
// Run: node test-tool/e2e/browser-e2e.js  (from repo root)
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PORT = 8123;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8'
};

const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(req.url.split('?')[0]));
    const file = join(ROOT, path === '/' ? 'index.html' : path);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch({
  headless: true,
  args: ['--no-sandbox', '--js-flags=--expose-gc']
});
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
};

await page.goto(`http://localhost:${PORT}/`);
await page.waitForSelector('#presets button');
check('page boots without console errors', errors.length === 0, errors.join('; '));

// ---- Entry 1: day-overview preset selection ----
await page.getByRole('button', { name: '重叠缺口时段' }).click();
await page.waitForSelector('#panel .metrics');
const overviewPanel = await page.locator('#panel').innerText();
const consistency = await page.locator('#consistency').innerText();
check('entry consistency badge shown', consistency.includes('结果一致'), consistency);

const metrics = await page.locator('.metric').evaluateAll((els) =>
  Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('strong').textContent])));
check('coverage metric present', /\d+\.\d{2}%/.test(metrics['有效覆盖率']), metrics['有效覆盖率']);
check('valid duration present', Boolean(metrics['有效时长']), metrics['有效时长']);
check('gap count is 1 for the overlapping-gap window', metrics['缺口数'] === '1', metrics['缺口数']);

const gapRows = await page.locator('#panel tbody tr').allInnerTexts();
check('merged gap boundary 10000-10800 shown', gapRows.some((r) => r.includes('02:46:40') && r.includes('03:00:00') && r.includes('13m 20s')), gapRows.join(' | '));

// ---- Entry 2: zoomed waveform gives the same numbers ----
// The same window must analyze identically regardless of which entry runs it.
const crossEntry = await page.evaluate(() => {
  const vm = window.__vmForTest;
  const [s, e] = [9800, 11200];
  const a = vm.selectFromOverview(s, e);
  const b = vm.selectFromZoom(s, e);
  const direct = vm.verifyEntryConsistency(s, e);
  return {
    sameGaps: JSON.stringify(a.gaps) === JSON.stringify(b.gaps),
    sameCoverage: a.coverage === b.coverage,
    matchesDirect: JSON.stringify(b.gaps) === JSON.stringify(direct.gaps)
  };
});
check('two entries return identical gaps', crossEntry.sameGaps);
check('two entries return identical coverage', crossEntry.sameCoverage);
check('both entries match direct engine analysis', crossEntry.matchesDirect);

// Then exercise the real zoom controls end to end.
await page.getByRole('button', { name: '放大到选区' }).click();
await page.waitForFunction(() => document.querySelector('#view-state').textContent.includes('放大深度 1'));
check('zoom clears the selection panel until a new brush', !(await page.locator('#panel .metrics').count()));
const viewState = await page.locator('#view-state').innerText();
check('view window matches the selection', viewState.includes('02:43:20') && viewState.includes('03:06:40'), viewState);
check('back button enabled at zoom depth', await page.locator('#btn-back').isEnabled());

// ---- Edge-window preset: gap touching the left edge ----
await page.getByRole('button', { name: '重置' }).click();
await page.getByRole('button', { name: '窗边缺口时段' }).click();
const edgeRows = await page.locator('#panel tbody tr').allInnerTexts();
check('left-edge gap flagged as clipped', edgeRows.some((r) => r.includes('贴左窗沿')), edgeRows.join(' | '));
const edgeMetrics = await page.locator('.metric').evaluateAll((els) =>
  Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('strong').textContent])));
// Window [0,3600): gap [0,1800) -> coverage 50%.
check('edge-window coverage is 50.00%', edgeMetrics['有效覆盖率'] === '50.00%', edgeMetrics['有效覆盖率']);

// ---- Isolated point preset ----
await page.getByRole('button', { name: '孤立有效点时段' }).click();
const isoMetrics = await page.locator('.metric').evaluateAll((els) =>
  Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('strong').textContent])));
check('isolated valid point counted once', isoMetrics['孤立有效点'] === '1', isoMetrics['孤立有效点']);

// ---- Zero readings remain valid ----
const fullMetrics = await (async () => {
  await page.getByRole('button', { name: '整日' }).click();
  return page.locator('.metric').evaluateAll((els) =>
    Object.fromEntries(els.map((e) => [e.querySelector('span').textContent, e.querySelector('strong').textContent])));
})();
check('zero readings retained as valid samples', Number(fullMetrics['零读数(有效)']) >= 6, fullMetrics['零读数(有效)']);

// ---- Canvas actually drew content (gap bands + waveform pixels) ----
const painted = await page.evaluate(() => {
  const c = document.getElementById('main-canvas');
  const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let nonWhite = 0;
  for (let i = 0; i < data.length; i += 16) if (data[i] < 240) nonWhite++;
  return { width: c.width, nonWhite };
});
check('canvas painted waveform/gaps', painted.nonWhite > 500, `nonWhite=${painted.nonWhite}`);

// ---- 200 zoom-in / zoom-out cycles with memory sampling ----
// JS heap sampled in the page; Chromium process RSS read from /proc.
const chromiumPids = () => {
  const pids = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const comm = readFileSync(`/proc/${entry}/comm`, 'utf8').trim();
      if (comm.includes('headless_shell') || comm.includes('chrome')) pids.push(Number(entry));
    } catch { /* process vanished */ }
  }
  return pids;
};
const rssBytes = (pids) => pids.reduce((sum, pid) => {
  try {
    return sum + Number(readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) * 4096;
  } catch { return sum; }
}, 0);

const heapSeries = await page.evaluate(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const samples = [];
  for (let i = 0; i < 200; i++) {
    const btns = [...document.querySelectorAll('#presets button')];
    btns[i % 4].click();                 // entry 1: overview selection
    document.getElementById('btn-zoom').click();
    await sleep(0);
    btns[(i + 2) % 4].click();           // entry 2: zoomed selection
    document.getElementById('btn-back').click();
    document.getElementById('btn-reset').click();
    if (i % 25 === 0 || i === 199) {
      samples.push({ i, jsHeap: performance.memory ? performance.memory.usedJSHeapSize : 0 });
    }
  }
  return samples;
});
check('200 zoom/back cycles completed', heapSeries.length === 9, `samples=${heapSeries.length}`);
const firstHeap = heapSeries[0].jsHeap;
const lastHeap = heapSeries[8].jsHeap;
check('JS heap does not climb across cycles', lastHeap <= firstHeap * 1.25,
  `first=${(firstHeap / 1048576).toFixed(1)}MiB last=${(lastHeap / 1048576).toFixed(1)}MiB`);

const pids = chromiumPids();
const rssAfter = rssBytes(pids);
check('chromium processes visible for RSS accounting', pids.length >= 2, `pids=${pids.length}`);
console.log(`  chromium 总 RSS (200 周期后): ${(rssAfter / 1048576).toFixed(1)} MiB across ${pids.length} 进程`);

// Dedicated browser-side RSS growth gate: GC inside the renderer, sample
// after the first cycle and again after 200 more cycles, compare process RSS.
await page.evaluate(() => window.gc && window.gc());
const earlyPids = chromiumPids();
const rssFirst = rssBytes(earlyPids);
await page.evaluate(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 200; i++) {
    const btns = [...document.querySelectorAll('#presets button')];
    btns[i % 4].click();
    document.getElementById('btn-zoom').click();
    await sleep(0);
    btns[(i + 2) % 4].click();
    document.getElementById('btn-back').click();
    document.getElementById('btn-reset').click();
  }
  if (window.gc) window.gc();
});
const latePids = chromiumPids();
const rssSecond = rssBytes(latePids.filter((p) => earlyPids.includes(p)));
const growth = rssSecond - rssFirst;
console.log(`  浏览器 RSS: 初次 ${(rssFirst / 1048576).toFixed(1)} MiB -> 200 周期后 ${(rssSecond / 1048576).toFixed(1)} MiB，增长 ${(growth / 1048576).toFixed(2)} MiB（预算 16 MiB）`);
check('browser RSS growth within 16 MiB over 200 cycles', growth <= 16 * 1048576,
  `growth=${(growth / 1048576).toFixed(2)} MiB`);
check('no console errors during cycling', errors.length === 0, errors.join('; '));

await browser.close();
server.close();
console.log(`\n${failures === 0 ? 'ALL E2E CHECKS PASSED' : failures + ' E2E CHECK(S) FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
