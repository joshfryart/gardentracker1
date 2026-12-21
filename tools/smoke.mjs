// Page smoke test for Garden Journal: serves the offline web app over http (ES modules need it), opens it in
// headless Chrome at phone size, checks the empty first run, loads the example garden, visits every main screen
// and writes 390x844 screenshots. Fails on page errors, console errors, missing files or any request off the device.
// Usage: node tools/smoke.mjs android/app/src/main/assets/www OUTDIR
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || 'android/app/src/main/assets/www');
const outDir = path.resolve(process.argv[3] || 'shots');
fs.mkdirSync(outDir, { recursive: true });

// ---- tiny static server (same MIME types the Android asset loader gives) ----
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
};
const missing = [];
const PREFIX = '/assets/www/';
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  // Same layout as on the phone (https://appassets.androidplatform.net/assets/www/...): a path that
  // starts with "/" instead of being relative to index.html fails here as it would in the app.
  if (!u.pathname.startsWith(PREFIX)) { if (u.pathname !== '/favicon.ico') missing.push(u.pathname); res.writeHead(404).end('not found'); return; }
  let f = path.join(root, decodeURIComponent(u.pathname.slice(PREFIX.length)));
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { if (u.pathname !== '/favicon.ico') missing.push(u.pathname); res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
console.log('serving', root, 'at', base);

const errs = [];
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, bypassCSP: true }); // Playwright's waitForFunction evaluates its predicate, which the app's CSP (no unsafe-eval) would block
const p = await ctx.newPage();
p.on('pageerror', e => errs.push('page error: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('console error: ' + m.text()); });
p.on('requestfailed', r => { if (r.url().startsWith(base)) errs.push('request failed: ' + r.url() + ' ' + (r.failure()?.errorText || '')); });
// Everything must come from the app itself: block and report anything else (fonts included)
await ctx.route('**/*', route => {
  const u = route.request().url();
  if (u.startsWith(base) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
  errs.push('remote request: ' + u);
  return route.abort();
});

const shot = async name => { await p.waitForTimeout(500); await p.screenshot({ path: path.join(outDir, name + '.png') }); console.log('shot', name); };

// The shell is up when the app says so (body[data-ready]) or, failing that, when the page has drawn some text.
const ready = async () => {
  await p.waitForFunction(() => document.body && (document.body.dataset.ready === '1' || window.__ready === true), null, { timeout: 15000 })
    .catch(async () => {
      console.log('note: no body[data-ready="1"] / window.__ready; waiting for text instead');
      await p.waitForFunction(() => (document.body?.innerText || '').trim().length > 20, null, { timeout: 15000 })
        .catch(() => errs.push('the app shell never drew'));
    });
  await p.waitForTimeout(400);
};

const go = async hash => {
  await p.evaluate(h => { location.hash = h; }, hash);
  await p.waitForTimeout(700);
  const t = (await p.evaluate(() => document.body.innerText || '')).trim();
  if (t.length < 10) errs.push(`${hash}: screen is empty`);
  if (/\b(undefined|NaN|\[object Object\])\b/.test(t)) errs.push(`${hash}: shows undefined/NaN/[object Object]`);
};

const screens = ['#today', '#plants', '#bloom', '#prints', '#settings'];

// 1. First run: empty garden
await p.goto(base + PREFIX + 'index.html#today');
await ready();
await shot('00-empty-today');
await go('#plants'); await shot('01-empty-plants');
await go('#today');

// Android bridge contract: native Back calls window.GardenBack(), which must answer true or false
const back = await p.evaluate(() => typeof window.GardenBack === 'function' ? typeof window.GardenBack() : 'missing');
if (back !== 'boolean') errs.push('window.GardenBack() must exist and return true/false (got ' + back + ')');

// 2. Example garden: through the store if exposed, otherwise the empty-state button
const hasStore = await p.evaluate(() => !!(window.__store && window.__store.loadExample));
if (hasStore) await p.evaluate(() => window.__store.loadExample());
else {
  const btn = p.getByRole('button', { name: /example/i }).first();
  if (await btn.count()) await btn.click(); else errs.push('no way to load the example garden (window.__store.loadExample or an "example" button)');
}
await p.waitForTimeout(1200);

// 3. Every main screen with the example garden
let n = 2;
for (const h of screens) { await go(h); await shot(String(n++).padStart(2, '0') + '-' + h.slice(1)); }

// 4. A plant page, if the store lets us find a plant
if (hasStore) {
  const id = await p.evaluate(async () => { try { return (await window.__store.all('plants'))[0]?.id || null; } catch (e) { return null; } });
  if (id) { await go('#plant/' + id); await shot(String(n++).padStart(2, '0') + '-plant'); }
  else errs.push('example garden has no plants');
  // Back from a plant page should be handled by the page
  const handled = await p.evaluate(() => window.GardenBack ? window.GardenBack() : null);
  console.log('GardenBack on plant page:', handled);
}

if (missing.length) errs.push('missing files: ' + [...new Set(missing)].join(', '));
await b.close();
server.close();
if (errs.length) { console.error('SMOKE FAILED\n- ' + [...new Set(errs)].join('\n- ')); process.exit(1); }
console.log('smoke ok:', n, 'screens');
