// Garden Journal — Android bridge wrapper (lead). Matches the Kotlin `GardenApp` JavascriptInterface in TEAM.md.
// Every call has a browser fallback, so the page runs in plain Chrome for tests.
// CI runs tools/check-bridge.mjs: every GardenApp method used here must exist in GardenBridge.kt with the same
// number of arguments (Android's bridge finds a method by name AND argument count), and every window.Garden*
// callback the Kotlin side calls must be defined by the page.

import { today, addDays, parseDate, careSummary, plantName, KIND } from './ui.js';
import * as store from './store.js';

const native = () => (typeof window !== 'undefined' && window.GardenApp) || null;
/** True inside the Android shell. */
export function isNative() { return !!native(); }
function call(name, ...args) {
  const n = native();
  if (!n || typeof n[name] !== 'function') return undefined;
  try { return n[name](...args); } catch (e) { console.warn(`GardenApp.${name} failed`, e); return undefined; }
}

/* ------------------------------------------------------------------ reminders → one notification per morning */

/**
 * Pure: turn reminders into alarms for the next `days` days, ONE per day.
 * Returns [{ id, at (epoch ms), day "YYYY-MM-DD", hour, title, text }], e.g. title "3 to water, 1 to feed",
 * text "Water: Back steps pots, Front bed…". day + hour let Android move the alarm to the new local morning
 * when the phone changes time zone while the app is closed.
 * A reminder first fires on the first morning on or after max(nextDue, snoozedUntil) whose alarm time is still ahead
 * (so something overdue and still not done pings again tomorrow morning), then every everyDays after that.
 */
export function buildAlarms({ reminders = [], plants = [], beds = [], hour = 8, now = new Date(), days = 30 } = {}) {
  const nameOf = (r) => {
    if (!r.target) return '';
    if (r.target.type === 'bed') return (beds.find((b) => b.id === r.target.id) || {}).name || '';
    return plantName(plants.find((p) => p.id === r.target.id));
  };
  const hr = Math.min(23, Math.max(0, Math.floor(Number(hour)) || 0));
  const at = (dateStr) => { const d = parseDate(dateStr); d.setHours(hr, 0, 0, 0); return d.getTime(); };
  const start = today_(now), last = addDays(start, days - 1);
  const firstMorning = at(start) > now.getTime() ? start : addDays(start, 1);
  const byDay = new Map();
  for (const r of reminders) {
    if (r.active === false || !r.nextDue) continue;
    const step = Math.max(1, Number(r.everyDays) || 1);
    let day = r.nextDue;
    if (r.snoozedUntil && r.snoozedUntil > day) day = r.snoozedUntil;
    if (day < firstMorning) day = firstMorning;
    const add = (d) => { if (d > last) return; if (!byDay.has(d)) byDay.set(d, []); if (!byDay.get(d).includes(r)) byDay.get(d).push(r); };
    for (; day <= last; day = addDays(day, step)) {
      add(day);
      // Not done yet? Mention it again the next morning (the store reschedules as soon as it is marked done,
      // so this only fires when the job really was missed). Daily jobs are already in tomorrow's list.
      if (step >= 2) add(addDays(day, 1));
    }
  }
  const out = [];
  for (const day of [...byDay.keys()].sort()) {
    const list = byDay.get(day);
    const groups = [];
    for (const kind of ['water', 'feed', 'other']) {
      const rs = list.filter((r) => (r.kind in KIND ? r.kind : 'other') === kind);
      if (!rs.length) continue;
      const names = rs.map((r) => (kind === 'other' && r.label ? `${r.label} ${nameOf(r)}`.trim() : nameOf(r))).filter(Boolean);
      groups.push(kind === 'other' ? names.join(', ') : `${KIND[kind].verb}: ${names.join(', ')}`);
    }
    out.push({ id: Number(day.replace(/-/g, '')), at: at(day), day, hour: hr, title: careSummary(list), text: groups.join('. ') });
  }
  return out;
}
function today_(now) { return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }

let lastAlarms = [];
/** What was last handed to the native side (for tests and the Settings screen). */
export function scheduledAlarms() { return lastAlarms; }
/**
 * Rebuild the next 30 days of alarms from the store and hand them to Android (which replaces all existing alarms).
 * store.js calls this after any reminder change; you only need it after something store cannot see (e.g. app resume).
 */
export async function scheduleReminders() {
  const [reminders, plants, beds, hour] = await Promise.all([store.all('reminders'), store.all('plants'), store.all('beds'), store.setting('reminderHour', 8)]);
  lastAlarms = buildAlarms({ reminders, plants, beds, hour });
  call('schedule', JSON.stringify(lastAlarms));
  return lastAlarms;
}
/** Ask for notification permission (Android asks once). In a browser: does nothing. */
export function askNotify() { call('askNotify'); }
/**
 * Can garden reminders show? 'on' | 'off' (he said no, or turned them off in the phone's settings) | 'unknown' (browser).
 * Android shows its question at most twice; after that askNotify() does nothing, so offer openNotifySettings() for 'off'.
 */
export function notifyState() { const v = call('notifyState'); return v === 'on' || v === 'off' ? v : 'unknown'; }
/** Open the phone's notification settings for Garden Journal. Browser: does nothing. */
export function openNotifySettings() { call('openNotifySettings'); }

/* ------------------------------------------------------------------ theme + system bars */

/** Is the phone in night mode? Browser: prefers-color-scheme. */
export function isNight() {
  const v = call('isNight');
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v === 'true';
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}
/** Tell Android whether the bars sit on a dark ground (so it picks light icons). */
export function setBars(dark) { call('setBars', !!dark); }

// The shell calls window.GardenLook() when night mode or the font size changes while the app is open (Android does
// not restart the page for that). app.js may define its own; this stand-in re-applies the theme and asks for a redraw.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.GardenLook) {
  window.GardenLook = function GardenLook() {
    const night = isNight();
    const want = night ? 'dark' : 'light';
    const root = document.documentElement;
    setBars(night);
    if (root.dataset.theme && root.dataset.theme !== want) {
      root.dataset.theme = want;
      window.dispatchEvent(new Event('change'));   // app.js re-renders on a window 'change' (as after a store write)
    }
    return true;
  };
}

/* ------------------------------------------------------------------ files out */

function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const CHUNK = 384 * 1024; // bytes per GardenApp.chunk(); a multiple of 3 so base64 pieces join cleanly
async function* byteChunks(data) {
  const enc = new TextEncoder();
  if (typeof data === 'string') data = new Blob([data]);
  if (data instanceof Blob) {
    for (let i = 0; i < data.size; i += CHUNK) yield new Uint8Array(await data.slice(i, i + CHUNK).arrayBuffer());
    return;
  }
  if (data instanceof Uint8Array) { for (let i = 0; i < data.length; i += CHUNK) yield data.subarray(i, i + CHUNK); return; }
  // (async) iterable of strings: re-cut to CHUNK so each base64 piece decodes independently
  let buf = new Uint8Array(0);
  for await (const piece of data) {
    const add = typeof piece === 'string' ? enc.encode(piece) : piece;
    const joined = new Uint8Array(buf.length + add.length);
    joined.set(buf); joined.set(add, buf.length);
    let i = 0;
    for (; i + CHUNK <= joined.length; i += CHUNK) yield joined.subarray(i, i + CHUNK);
    buf = joined.slice(i);
  }
  if (buf.length) yield buf;
}
function browserDownload(name, mime, parts) {
  const url = URL.createObjectURL(new Blob(parts, { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
/**
 * Write one file out through the bridge.
 *   await writeFile('Bee balm Jul 19.jpg', 'image/jpeg', blob)                       → saved to Downloads/Garden Journal
 *   await writeFile(name, mime, data, 'share')                                       → Android share sheet
 * data: Blob | string | Uint8Array | (async) iterable of strings. how: 'save' (default) | 'backup' | 'share'.
 * Resolves the message to show the user (e.g. "Saved to Downloads/Garden Journal"). Browser: downloads the file.
 */
export function writeFile(name, mime, data, how = 'save') {
  return writeFiles([{ name, mime, data }], how);
}
/**
 * Several files out as one batch: one share sheet with all of them, or all saved together.
 *   await writeFiles([{ name: 'Bee balm 2026-07-19.jpg', mime: 'image/jpeg', data: blob }, …], 'share')
 * Each item: { name, mime, data } (data as in writeFile; `blob` is accepted for data). how: 'save' | 'backup' | 'share'.
 * Resolves the message to show ('' when Android has nothing to say after a share). Browser: each file downloads.
 */
export function writeFiles(items, how = 'save') {
  // Android keeps ONE batch at a time (reset → begin/chunk/end → save|saveBackup|share), and writing yields between
  // chunks. Without this queue a share started while a backup streams would reset the backup's batch, mixing both
  // and making a failed backup look saved. Each call waits for the one before; a failed write does not stop the next.
  const run = writeQueue.then(() => writeBatch(items, how));
  writeQueue = run.then(() => undefined, () => undefined);
  return run;
}
let writeQueue = Promise.resolve();
async function writeBatch(items, how) {
  const files = (items || []).map((it) => ({ name: it.name, mime: it.mime || 'application/octet-stream', data: it.data ?? it.blob }));
  if (!files.length) return '';
  if (!isNative()) {
    for (const f of files) {
      const parts = [];
      for await (const b of byteChunks(f.data)) parts.push(b.slice());
      browserDownload(f.name, f.mime, parts);
    }
    if (how === 'share') return 'Downloaded (sharing needs the phone).';
    return files.length === 1 ? `Downloaded ${files[0].name}` : `Downloaded ${files.length} files`;
  }
  call('reset');
  for (const f of files) {
    call('begin', f.name, f.mime);
    for await (const b of byteChunks(f.data)) {
      call('chunk', bytesToB64(b));
      await new Promise((r) => setTimeout(r, 0)); // let the UI breathe between chunks
    }
    call('end');
  }
  const msg = call(how === 'backup' ? 'saveBackup' : how === 'share' ? 'share' : 'save');
  return typeof msg === 'string' && msg ? msg : (how === 'share' ? '' : 'Saved to Downloads/Garden Journal');
}
/** Save a photo (or any Blob) to Downloads/Garden Journal. */
export function saveFile(name, mime, data) { return writeFile(name, mime, data, 'save'); }
/** Open the Android share sheet for a file. */
export function shareFile(name, mime, data) { return writeFile(name, mime, data, 'share'); }
/** The backup file's name: garden-journal-backup-YYYY-MM-DD.json (Settings and Restore use the same). */
export function backupName(date = today()) { return `garden-journal-backup-${date}.json`; }
/**
 * Write a full backup (all records + photos) to Downloads/Garden Journal/Backups (Android keeps the newest 14)
 * and remember when. Streams photo by photo. Resolves the message to show.
 */
export async function saveBackup({ photos = true } = {}) {
  const msg = await writeFile(backupName(), 'application/json', store.exportChunks({ photos }), 'backup');
  if (/^could not/i.test(msg || '')) return msg;   // not saved: keep the last good backup's time
  await store.setSetting('lastBackup', new Date().toISOString());
  return msg || 'Backup saved';
}

/* ------------------------------------------------------------------ camera photos after a restart */

/**
 * Android may close the app while the camera is open (low memory). The photo is kept, but the page that asked for it
 * is gone. This hands over such photos as File objects ([] when there are none or in a browser).
 * Call it when the app starts and on the 'garden:recovered' event (fired on window when one arrives while open).
 * The shell hands each one over once, so the page keeps their addresses (localStorage) and offers them again on every
 * call until forgetRecovered() says they were stored or discarded (Android removes the files after two days).
 */
export async function recoveredPhotos() {
  let taken = [];
  try { taken = JSON.parse(call('takeRecoveredPhotos') || '[]'); } catch (e) { taken = []; }
  const ok = (u) => typeof u === 'string' && u.startsWith(location.origin + '/recovered/');
  const urls = [...new Set([...recoveredList(), ...(Array.isArray(taken) ? taken : [])].filter(ok))];
  setRecoveredList(urls);   // kept before reading, so a crash now loses nothing
  const out = [], gone = [];
  for (const u of urls) {
    try {
      const res = await fetch(u);
      if (!res.ok) { gone.push(u); continue; }
      const blob = await res.blob();
      const f = new File([blob], u.split('/').pop(), { type: blob.type || 'image/jpeg', lastModified: Date.now() });
      recoveredUrl.set(f, u);
      out.push(f);
    } catch (e) { console.warn('recovered photo unreadable', e); gone.push(u); }
  }
  if (gone.length) setRecoveredList(recoveredList().filter((u) => !gone.includes(u)));
  return out;
}
/** Recovered photos (from recoveredPhotos()) that were stored or discarded: they are not offered again. */
export function forgetRecovered(files) {
  const drop = new Set((files || []).map((f) => recoveredUrl.get(f)).filter(Boolean));
  if (drop.size) setRecoveredList(recoveredList().filter((u) => !drop.has(u)));
}
const RECOVERED_KEY = 'garden.recovered';
const recoveredUrl = new WeakMap();   // File → its page address
function recoveredList() {
  try { const v = JSON.parse(localStorage.getItem(RECOVERED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function setRecoveredList(urls) {
  try { if (urls.length) localStorage.setItem(RECOVERED_KEY, JSON.stringify(urls)); else localStorage.removeItem(RECOVERED_KEY); } catch (e) { /* storage off */ }
}
if (typeof window !== 'undefined') {
  window.GardenRecovered = function GardenRecovered() { window.dispatchEvent(new Event('garden:recovered')); return true; };
}

/* ------------------------------------------------------------------ app version + updates */

/** "0.1.N" from the shell; "dev" in a browser. */
export function version() { const v = call('version'); return typeof v === 'string' && v ? v : 'dev'; }
/**
 * Ask the shell to check for an update now; the answer comes back through window.GardenUpdate(state, text).
 *   checkUpdate()        uses the token the phone already has (none is needed: the repo is public)
 *   checkUpdate('abc')   saves that token first (only for a private repo); checkUpdate('') removes it
 * Browser: does nothing and returns false.
 */
export function checkUpdate(token) {
  if (token == null) call('checkUpdate', undefined);   // arrives in Kotlin as "undefined": keep the saved token
  else call('checkUpdate', String(token));
  return isNative();
}
