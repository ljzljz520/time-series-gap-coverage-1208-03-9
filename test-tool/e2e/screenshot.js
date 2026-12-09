import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const urlPath = normalize(decodeURIComponent(req.url.split('?')[0]));
  const file = join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(8124, r));
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 1100 } });
await page.goto('http://localhost:8124/');
await page.getByRole('button', { name: '孤立有效点时段' }).click();
await page.waitForSelector('#panel .metrics');
await page.screenshot({ path: fileURLToPath(new URL('./screenshot.png', import.meta.url)), fullPage: true });
await browser.close();
server.close();
console.log('screenshot saved');
