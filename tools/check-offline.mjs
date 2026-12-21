// Fails if the web app would load anything from the internet: the app must work offline (fonts bundled).
// Looks for http(s) addresses in places that load: <script src>, <link href>, <img|source|iframe|video|audio src>,
// CSS url() / @import, JS import / import() / fetch() / new Worker / importScripts. XML namespaces are fine.
// Usage: node tools/check-offline.mjs android/app/src/main/assets/www
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || 'android/app/src/main/assets/www');
if (!fs.existsSync(path.join(root, 'index.html'))) { console.error('no index.html in ' + root); process.exit(1); }
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : files.push(f); } };
walk(root);

const URL = String.raw`["']?\s*(?:https?:)?//(?!www\.w3\.org/)[^\s"')]+`;
const rules = {
  '.html': [new RegExp(String.raw`<(?:script|img|source|iframe|video|audio|embed|track)\b[^>]*\bsrc\s*=\s*` + URL, 'gi'),
            new RegExp(String.raw`<link\b[^>]*\bhref\s*=\s*` + URL, 'gi'),
            new RegExp(String.raw`url\(\s*` + URL, 'gi'), new RegExp(String.raw`@import\s+(?:url\()?\s*` + URL, 'gi')],
  '.css':  [new RegExp(String.raw`url\(\s*` + URL, 'gi'), new RegExp(String.raw`@import\s+(?:url\()?\s*` + URL, 'gi')],
  '.js':   [new RegExp(String.raw`\bimport\s*(?:[^'"]*?\bfrom\s*)?\(?\s*` + URL, 'g'),
            new RegExp(String.raw`\b(?:fetch|importScripts|Worker|SharedWorker|EventSource|WebSocket)\s*\(\s*` + URL, 'g'),
            new RegExp(String.raw`\.src\s*=\s*` + URL, 'g'), new RegExp(String.raw`url\(\s*` + URL, 'gi')],
};
rules['.mjs'] = rules['.js']; rules['.svg'] = [new RegExp(String.raw`(?:xlink:)?href\s*=\s*` + URL, 'gi')];

const bad = [];
for (const f of files) {
  const r = rules[path.extname(f).toLowerCase()]; if (!r) continue;
  const text = fs.readFileSync(f, 'utf8');
  for (const re of r) for (const m of text.matchAll(re)) {
    const line = text.slice(0, m.index).split('\n').length;
    bad.push(`${path.relative(root, f)}:${line}: ${m[0].slice(0, 120)}`);
  }
}
const fonts = files.filter(f => /\.(woff2?|ttf|otf)$/i.test(f)).length;
console.log(`checked ${files.length} files, ${fonts} bundled font files`);
if (bad.length) { console.error('The app would load these from the internet (bundle them instead):\n' + bad.join('\n')); process.exit(1); }
console.log('offline ok');
