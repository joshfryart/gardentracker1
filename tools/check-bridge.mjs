// Fails when the page and the Android shell disagree about the bridge.
//   page → native: every GardenApp method the web app calls (bridge.js `call('name', …)` or `GardenApp.name(…)`) must be
//                  an @JavascriptInterface method in the Kotlin sources with the SAME number of arguments
//                  (Android's bridge looks a method up by name and argument count; a mismatch is "method not found").
//                  Its String parameters must be nullable (String?), because the page may pass null.
//   native → page: every window.Garden* callback the Kotlin side calls (GardenBack, GardenUpdate, …) must be defined
//                  by the web app (`window.GardenX = …`).
// Kotlin methods the page never calls are listed as a note, not an error.
// Usage: node tools/check-bridge.mjs android/app/src/main/assets/www android/app/src/main/java
import fs from 'node:fs';
import path from 'node:path';

const www = path.resolve(process.argv[2] || 'android/app/src/main/assets/www');
const kt = path.resolve(process.argv[3] || 'android/app/src/main/java');
const walk = (d, ext, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f, ext, out); else if (ext.includes(path.extname(f))) out.push(f);
  }
  return out;
};
const rel = (f) => path.relative(process.cwd(), f);
const lineOf = (text, i) => text.slice(0, i).split('\n').length;

// Strip line and block comments, keeping strings and line numbers (good enough for these sources).
function stripComments(src) {
  let out = '', i = 0, q = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (q) { out += c; if (c === '\\') { out += n ?? ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++; } i += 2; continue; }
    out += c; i++;
  }
  return out;
}

/** From the index just after "(", the top-level argument texts up to the matching ")". */
function argsAt(src, start) {
  const args = []; let depth = 0, cur = '', q = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (q) { cur += c; if (c === '\\') { cur += src[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; cur += c; continue; }
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) { if (depth === 0) { if (cur.trim()) args.push(cur.trim()); return args; } depth--; }
    if (c === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  throw new Error('unbalanced parentheses');
}

// ---- Kotlin side
const ktFiles = walk(kt, ['.kt']);
if (!ktFiles.length) { console.error('no Kotlin sources in ' + kt); process.exit(1); }
const native = new Map();   // name → [{arity, file, line, params}]
const callbacks = new Map(); // GardenX → where the shell calls it
const errors = [], notes = [];
let iface = false;
for (const f of ktFiles) {
  const text = stripComments(fs.readFileSync(f, 'utf8'));
  if (/addJavascriptInterface\s*\([^,]+,\s*"GardenApp"\s*\)/.test(text)) iface = true;
  for (const m of text.matchAll(/@JavascriptInterface\s+fun\s+(\w+)\s*\(/g)) {
    const params = argsAt(text, m.index + m[0].length);
    const where = `${rel(f)}:${lineOf(text, m.index)}`;
    for (const p of params) {
      const type = (p.split(':')[1] || '').trim();
      if (/^String\b(?!\?)/.test(type)) errors.push(`${where}: ${m[1]}(${p}) must take String? (the page can pass null)`);
    }
    if (!native.has(m[1])) native.set(m[1], []);
    native.get(m[1]).push({ arity: params.length, where });
  }
  for (const m of text.matchAll(/window\.(Garden[A-Z]\w*)/g)) {
    if (m[1] === 'GardenApp') continue;
    if (!callbacks.has(m[1])) callbacks.set(m[1], `${rel(f)}:${lineOf(text, m.index)}`);
  }
}
if (!iface) errors.push('No addJavascriptInterface(…, "GardenApp") in the Kotlin sources.');

// ---- web side
const jsFiles = walk(www, ['.js', '.mjs', '.html']);
const used = new Map();     // name → [{arity, where}]
const defined = new Set();
const use = (name, arity, where) => { if (!used.has(name)) used.set(name, []); used.get(name).push({ arity, where }); };
for (const f of jsFiles) {
  const text = stripComments(fs.readFileSync(f, 'utf8'));
  // bridge.js helper: call('name', ...args) — the name may be a literal or a ternary of literals
  for (const m of text.matchAll(/\bcall\s*\(/g)) {
    const args = argsAt(text, m.index + m[0].length);
    if (!args.length) continue;
    const names = [...args[0].matchAll(/'(\w+)'|"(\w+)"/g)].map((x) => x[1] || x[2]);
    const literalOnly = /^[\s\w'"?:=!&|()]*$/.test(args[0]) && names.length;
    if (!literalOnly) continue;   // not the bridge helper (e.g. some other call(fn))
    if (/===|!==|==|!=/.test(args[0])) {
      // ternary like how === 'backup' ? 'saveBackup' : 'save': the compared values are not method names
      for (const t of args[0].split(/[?:]/).map((s) => s.trim()).filter((s) => /^['"]\w+['"]$/.test(s))) use(t.slice(1, -1), args.length - 1, `${rel(f)}:${lineOf(text, m.index)}`);
    } else for (const n of names) use(n, args.length - 1, `${rel(f)}:${lineOf(text, m.index)}`);
  }
  // direct use: GardenApp.name(…) or a reference such as typeof window.GardenApp.name
  for (const m of text.matchAll(/\bGardenApp\s*\.\s*(\w+)(\s*\()?/g)) {
    const where = `${rel(f)}:${lineOf(text, m.index)}`;
    if (m[2]) use(m[1], argsAt(text, m.index + m[0].length).length, where);
    else use(m[1], null, where);
  }
  for (const m of text.matchAll(/\bwindow\s*\.\s*(Garden[A-Z]\w*)\s*=(?!=)/g)) defined.add(m[1]);
}

for (const [name, sites] of used) {
  const impl = native.get(name);
  for (const s of sites) {
    if (!impl) { errors.push(`${s.where}: the page uses GardenApp.${name}, but no @JavascriptInterface fun ${name} exists in Kotlin.`); continue; }
    if (s.arity != null && !impl.some((k) => k.arity === s.arity))
      errors.push(`${s.where}: GardenApp.${name} is called with ${s.arity} argument(s); Kotlin takes ${impl.map((k) => `${k.arity} (${k.where})`).join(' or ')}.`);
  }
}
for (const [name, where] of callbacks) {
  if (!defined.has(name)) errors.push(`${where}: the shell calls window.${name}, but the web app never defines it (window.${name} = …).`);
}
for (const [name, impl] of native) if (!used.has(name)) notes.push(`GardenApp.${name} (${impl[0].where}) is not called by the page.`);

console.log(`bridge: ${native.size} Kotlin methods, ${used.size} used by the page; ${callbacks.size} callbacks (${[...callbacks.keys()].join(', ')})`);
for (const n of notes) console.log('note: ' + n);
if (errors.length) { console.error('Bridge mismatch:\n' + errors.join('\n')); process.exit(1); }
console.log('bridge ok');
