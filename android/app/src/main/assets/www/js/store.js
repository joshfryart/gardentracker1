// Garden Journal — IndexedDB data layer (lead). Contract: TEAM.md "Data model". Guide: FOUNDATION.md.
// Every write emits `change` on window (coalesced) and, when reminders could be affected, reschedules alarms.

import { today, addDays, ymd } from './ui.js';
import * as bridge from './bridge.js';

export const DB_NAME = 'garden';
export const DB_VERSION = 1;
export const STORES = ['beds', 'plants', 'reminders', 'done', 'blooms', 'photos', 'blobs', 'settings'];
export const DEFAULT_BEDS = ['Front bed', 'Fence border', 'Back steps pots', 'Shade corner'];
const AFFECTS_ALARMS = new Set(['reminders', 'plants', 'beds', 'settings']);

/* ------------------------------------------------------------------ plumbing */

export function uid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16); // file:// pages are not a secure context, so randomUUID may be missing
  if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
const nowISO = () => new Date().toISOString();
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Transaction aborted')); });

let dbPromise = null;
/** Open (and on first run create) the database. Called for you by every function here. */
export function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      const mk = (name, keyPath = 'id') => db.createObjectStore(name, { keyPath });
      const beds = mk('beds');
      mk('plants').createIndex('bedId', 'bedId');
      mk('reminders').createIndex('nextDue', 'nextDue');
      mk('done').createIndex('reminderId', 'reminderId');
      mk('blooms').createIndex('plantId', 'plantId');
      const photos = mk('photos');
      photos.createIndex('plantId', 'plantId');
      photos.createIndex('starred', 'starKey'); // booleans cannot be IndexedDB keys; put() mirrors starred into starKey 1/0
      mk('blobs');
      mk('settings', 'key');
      // a real first run starts empty, with the four default beds ready to rename
      const t = nowISO();
      DEFAULT_BEDS.forEach((name, order) => beds.put({ id: uid(), name, order, created: t, updated: t }));
    };
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); dbPromise = null; };
      resolve(r.result);
    };
    r.onerror = () => { dbPromise = null; reject(r.error); };
    r.onblocked = () => reject(new Error('Garden database is open in another tab.'));
  });
  return dbPromise;
}

/* change + alarm notifications, coalesced so a burst of writes repaints once */
let quiet = 0, pendingChange = false, pendingAlarms = false, flushTimer = null;
function flush() {
  flushTimer = null;
  if (quiet) return;
  const alarms = pendingAlarms, change = pendingChange;
  pendingAlarms = pendingChange = false;
  if (alarms) Promise.resolve().then(() => bridge.scheduleReminders()).catch((e) => console.warn('scheduleReminders failed', e));
  if (change && typeof window !== 'undefined' && window.dispatchEvent) window.dispatchEvent(new Event('change'));
}
function touched(store) {
  pendingChange = true;
  if (AFFECTS_ALARMS.has(store)) pendingAlarms = true;
  if (!quiet && !flushTimer) flushTimer = setTimeout(flush, 0);
}
/**
 * Run several writes and emit a single `change` at the end.
 *   await batch(async () => { await put('plants', a); await put('blooms', b); });
 */
export async function batch(fn) {
  quiet++;
  try { return await fn(); } finally {
    quiet--;
    if (!quiet && (pendingChange || pendingAlarms) && !flushTimer) flushTimer = setTimeout(flush, 0);
  }
}

function prepare(store, obj) {
  const t = nowISO();
  const o = { ...obj };
  if (store === 'settings') return o;
  if (!o.id) o.id = uid();
  if (store !== 'blobs' && store !== 'done') { if (!o.created) o.created = t; o.updated = t; }
  if (store === 'photos') { o.starred = !!o.starred; o.printed = !!o.printed; o.starKey = o.starred ? 1 : 0; }
  return o;
}

/* ------------------------------------------------------------------ CRUD (TEAM.md API) */

/** Every record in a store. beds come sorted by order, plants by name, photos newest first; others unsorted. */
export async function all(store) {
  const db = await open();
  const rows = await req(db.transaction(store).objectStore(store).getAll());
  if (store === 'beds') rows.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (store === 'photos') rows.sort(byNewestPhoto);
  if (store === 'plants') rows.sort((a, b) => (a.name || '').localeCompare(b.name || '') || (a.cultivar || '').localeCompare(b.cultivar || ''));
  return rows;
}
/** One record, or undefined. */
export async function get(store, id) {
  if (id == null) return undefined;
  const db = await open();
  return req(db.transaction(store).objectStore(store).get(id));
}
/** Insert or replace. Adds id (uuid) if missing, sets created/updated. Resolves the stored record. */
export async function put(store, obj) {
  const db = await open();
  const o = prepare(store, obj);
  const t = db.transaction(store, 'readwrite');
  t.objectStore(store).put(o);
  await txDone(t);
  touched(store);
  return o;
}
/** Delete one record (no cascade; see deletePlant / deletePhoto / deleteBed for the safe versions). */
export async function del(store, id) {
  const db = await open();
  const t = db.transaction(store, 'readwrite');
  t.objectStore(store).delete(id);
  await txDone(t);
  touched(store);
}
/** Records whose index equals value. byIndex('plants','bedId',id) · byIndex('photos','starred',true) · byIndex('blooms','plantId',id). */
export async function byIndex(store, index, value) {
  const db = await open();
  const key = typeof value === 'boolean' ? (value ? 1 : 0) : value;
  const rows = await req(db.transaction(store).objectStore(store).index(index).getAll(key));
  if (store === 'photos') rows.sort(byNewestPhoto);
  return rows;
}
function byNewestPhoto(a, b) {
  return (b.date || '').localeCompare(a.date || '') || (b.takenAt || '').localeCompare(a.takenAt || '');
}

const SETTING_DEFAULTS = { reminderHour: 8 };
/** Read a setting. setting('reminderHour') → 8 unless changed. */
export async function setting(key, fallback) {
  const row = await get('settings', key);
  if (row && row.value !== undefined) return row.value;
  return fallback !== undefined ? fallback : SETTING_DEFAULTS[key];
}
/** Write a setting. Changing reminderHour reschedules the alarms. */
export async function setSetting(key, value) {
  const db = await open();
  const t = db.transaction('settings', 'readwrite');
  t.objectStore('settings').put({ key, value });
  await txDone(t);
  pendingChange = true;
  if (key === 'reminderHour') pendingAlarms = true;
  if (!quiet && !flushTimer) flushTimer = setTimeout(flush, 0);
}

/* ------------------------------------------------------------------ cascading deletes */

async function wipe(db, plan) { // plan: { store: [ids] }
  const names = Object.keys(plan).filter((s) => plan[s].length);
  if (!names.length) return;
  const t = db.transaction(names, 'readwrite');
  for (const s of names) for (const id of plan[s]) t.objectStore(s).delete(id);
  await txDone(t);
  names.forEach(touched);
}
/** Delete a photo and its image data; clears it as a plant's cover photo. */
export async function deletePhoto(id) {
  const db = await open();
  const photo = await get('photos', id);
  await batch(async () => {
    await wipe(db, { photos: [id], blobs: [id] });
    if (photo) {
      const plant = await get('plants', photo.plantId);
      if (plant && plant.coverPhotoId === id) await put('plants', { ...plant, coverPhotoId: null });
    }
  });
}
/**
 * Delete a plant with its reminders, done log, bloom records and photos.
 * Resolves a snapshot of everything removed; pass it to restore() to undo.
 */
export async function deletePlant(id) {
  const db = await open();
  const [plant, rems, blooms, photos, done] = await Promise.all([get('plants', id), all('reminders'), byIndex('blooms', 'plantId', id), byIndex('photos', 'plantId', id), all('done')]);
  const remRows = rems.filter((r) => r.target && r.target.type === 'plant' && r.target.id === id);
  const remIds = remRows.map((r) => r.id);
  const doneRows = done.filter((d) => remIds.includes(d.reminderId));
  const blobRows = (await Promise.all(photos.map((p) => get('blobs', p.id)))).filter(Boolean);
  const snap = { plants: plant ? [plant] : [], reminders: remRows, done: doneRows, blooms, photos, blobs: blobRows };
  await wipe(db, {
    plants: [id], reminders: remIds, blooms: blooms.map((b) => b.id),
    photos: photos.map((p) => p.id), blobs: photos.map((p) => p.id),
    done: doneRows.map((d) => d.id),
  });
  return snap;
}
/** Put back rows exactly as they were (a snapshot from deletePlant), in one transaction. */
export async function restore(snap) {
  const names = STORES.filter((s) => Array.isArray(snap && snap[s]) && snap[s].length);
  if (!names.length) return;
  const db = await open();
  const t = db.transaction(names, 'readwrite');
  for (const s of names) for (const row of snap[s]) t.objectStore(s).put(row);
  await txDone(t);
  names.forEach(touched);
}
/** Delete a bed and its bed-wide reminders. Its plants are kept and moved to `moveToBedId` (or left with bedId null). */
export async function deleteBed(id, moveToBedId = null) {
  const db = await open();
  const [plants, rems, done] = await Promise.all([byIndex('plants', 'bedId', id), all('reminders'), all('done')]);
  const remIds = rems.filter((r) => r.target && r.target.type === 'bed' && r.target.id === id).map((r) => r.id);
  await batch(async () => {
    for (const p of plants) await put('plants', { ...p, bedId: moveToBedId });
    await wipe(db, { beds: [id], reminders: remIds, done: done.filter((d) => remIds.includes(d.reminderId)).map((d) => d.id) });
  });
}

/* ------------------------------------------------------------------ reminders */

/** True when reminder r should show on `dateStr`: active, due on or before it, and not snoozed past it. */
export function isDue(r, dateStr = today()) {
  return !!r && r.active !== false && !!r.nextDue && r.nextDue <= dateStr && !(r.snoozedUntil && r.snoozedUntil > dateStr);
}
/** Active reminders due on or before dateStr (default today), most overdue first. */
export async function dueReminders(dateStr = today()) {
  const db = await open();
  const rows = await req(db.transaction('reminders').objectStore('reminders').index('nextDue').getAll(IDBKeyRange.upperBound(dateStr)));
  return rows.filter((r) => isDue(r, dateStr)).sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.kind.localeCompare(b.kind));
}
/**
 * Mark a reminder done now: logs it, sets lastDone, moves nextDue to today + everyDays, clears any snooze.
 * Resolves the done record ({id, reminderId, kind, at}); pass its id to undoDone().
 */
export async function markDone(reminderId, at = new Date()) {
  const r = await get('reminders', reminderId);
  if (!r) return null;
  const day = ymd(at);
  const entry = { id: uid(), reminderId, kind: r.kind, at: at.toISOString(), prev: { nextDue: r.nextDue, lastDone: r.lastDone ?? null, snoozedUntil: r.snoozedUntil ?? null } };
  await batch(async () => {
    await put('done', entry);
    await put('reminders', { ...r, lastDone: entry.at, nextDue: addDays(day, Math.max(1, Number(r.everyDays) || 1)), snoozedUntil: null });
  });
  return entry;
}
/** Hide a reminder until today + days (default tomorrow). Resolves the reminder as it was before, for undo via put(). */
export async function snooze(reminderId, days = 1, from = today()) {
  const r = await get('reminders', reminderId);
  if (!r) return null;
  await put('reminders', { ...r, snoozedUntil: addDays(from, days) });
  return r;
}
/** Take back a markDone: removes the log entry and restores the reminder's dates. */
export async function undoDone(doneId) {
  const entry = await get('done', doneId);
  if (!entry) return false;
  const r = await get('reminders', entry.reminderId);
  await batch(async () => {
    await del('done', doneId);
    if (r && entry.prev) await put('reminders', { ...r, ...entry.prev });
  });
  return true;
}
/** Done-log entries made on a local day (default today), newest first. For "Watered 7:40 am" rows and stamps. */
export async function doneOn(dateStr = today()) {
  const rows = await all('done');
  return rows.filter((d) => ymd(new Date(d.at)) === dateStr).sort((a, b) => b.at.localeCompare(a.at));
}
/** Reminders aimed at one plant or bed: remindersFor('plant', id). */
export async function remindersFor(type, id) {
  const rows = await all('reminders');
  return rows.filter((r) => r.target && r.target.type === type && r.target.id === id);
}
/** New reminder with sensible blanks filled in. put('reminders', newReminder({kind:'water', target:{type:'plant', id}, everyDays:4})). */
export function newReminder({ kind = 'water', label = '', target, everyDays = 3, nextDue = today(), active = true } = {}) {
  return { kind, label, target, everyDays, nextDue, lastDone: null, snoozedUntil: null, active };
}

/* ------------------------------------------------------------------ backup: export / import */

async function blobToB64(blob) {
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBlob(b64, type = 'image/jpeg') {
  if (!b64) return null;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
async function blobRowOut(row) {
  return { id: row.id, full: await blobToB64(row.full), thumb: await blobToB64(row.thumb), fullType: row.full?.type || 'image/jpeg', thumbType: row.thumb?.type || 'image/jpeg' };
}
const DATA_STORES = ['beds', 'plants', 'reminders', 'done', 'blooms', 'photos', 'settings'];
const BACKUP_SKIP_SETTINGS = new Set(['updateToken', 'lastBackup']);

/**
 * Everything as one JSON-able object: { app:'garden-journal', version:1, exported, beds, plants, reminders, done,
 * blooms, photos, settings, blobs:[{id, full, thumb (base64), fullType, thumbType}] }.
 * exportAll({ photos:false }) leaves the image data out. For a garden with many photos prefer exportChunks().
 * The update token is never exported.
 */
export async function exportAll({ photos = true } = {}) {
  const out = { app: 'garden-journal', version: DB_VERSION, exported: nowISO() };
  for (const s of DATA_STORES) out[s] = await all(s);
  out.settings = out.settings.filter((r) => !BACKUP_SKIP_SETTINGS.has(r.key));
  out.blobs = [];
  if (photos) for (const row of await all('blobs')) out.blobs.push(await blobRowOut(row));
  return out;
}
/**
 * The same backup as text pieces, one photo at a time, so a big garden never sits in memory at once.
 *   for await (const piece of exportChunks()) …   (bridge.saveBackup() uses this)
 */
export async function* exportChunks({ photos = true } = {}) {
  const head = await exportAll({ photos: false });
  delete head.blobs;
  const json = JSON.stringify(head);
  yield json.slice(0, -1) + ',"blobs":[';
  if (photos) {
    const db = await open();
    const ids = await req(db.transaction('blobs').objectStore('blobs').getAllKeys());
    let first = true;
    for (const id of ids) {
      const row = await get('blobs', id);
      if (!row) continue;
      yield (first ? '' : ',') + JSON.stringify(await blobRowOut(row));
      first = false;
    }
  }
  yield ']}';
}
/**
 * Restore a backup object (or its JSON text). { replace:true } empties the garden first; otherwise records merge by id
 * (the backup wins). Resolves counts per store, e.g. { plants: 10, photos: 42, … }. Throws on a file that is not a backup.
 */
export async function importAll(obj, { replace = false } = {}) {
  const data = typeof obj === 'string' ? JSON.parse(obj) : obj;
  if (!data || data.app !== 'garden-journal' || !Array.isArray(data.plants)) throw new Error('That file is not a Garden Journal backup.');
  if (Number(data.version) > DB_VERSION) throw new Error('That backup comes from a newer version of the app.');
  // check every photo before anything is cleared, so a damaged file never leaves a half-restored garden
  const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
  const okB64 = (v) => v == null || (typeof v === 'string' && v.length % 4 === 0 && B64.test(v));
  if (data.blobs != null && !Array.isArray(data.blobs)) throw new Error('That backup is damaged. Nothing was changed.');
  for (const b of Array.isArray(data.blobs) ? data.blobs : []) {
    if (b && b.id && !(okB64(b.full) && okB64(b.thumb))) throw new Error('A photo in that backup is damaged, so nothing was changed.');
  }
  const db = await open();
  const counts = {};
  await batch(async () => {
    if (replace) {
      const t = db.transaction(STORES, 'readwrite');
      for (const s of STORES) if (s !== 'settings') t.objectStore(s).clear();
      // settings the backup carries start fresh too (else "example loaded" could outlive the example plants);
      // the update token and last-backup time belong to this phone and stay
      const st = t.objectStore('settings');
      st.getAllKeys().onsuccess = (e) => { for (const k of e.target.result) if (!BACKUP_SKIP_SETTINGS.has(k)) st.delete(k); };
      await txDone(t);
    }
    for (const s of DATA_STORES) {
      const rows = Array.isArray(data[s]) ? data[s] : [];
      const t = db.transaction(s, 'readwrite');
      let n = 0;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        if (s === 'settings') { if (!row.key || BACKUP_SKIP_SETTINGS.has(row.key)) continue; } else if (!row.id) continue;
        if (s === 'photos') { row.starred = !!row.starred; row.printed = !!row.printed; row.starKey = row.starred ? 1 : 0; }
        if (s === 'blooms' && row.year != null) row.year = Number(row.year); // screens compare years as numbers
        t.objectStore(s).put(row);
        n++;
      }
      await txDone(t);
      counts[s] = n;
      touched(s);
    }
    counts.blobs = 0;
    for (const b of Array.isArray(data.blobs) ? data.blobs : []) { // one transaction per photo keeps memory flat
      if (!b || !b.id) continue;
      const t = db.transaction('blobs', 'readwrite');
      t.objectStore('blobs').put({ id: b.id, full: b64ToBlob(b.full, b.fullType), thumb: b64ToBlob(b.thumb, b.thumbType) });
      await txDone(t);
      counts.blobs++;
    }
    touched('blobs');
  });
  return counts;
}

/* ------------------------------------------------------------------ example garden (opt-in, removable) */

// The brief's sample garden. Dates are month-day; years are filled in relative to "this year" when loaded.
// color = flower colour for bloom marks.
const EX_PLANTS = [
  { key: 'bleeding', name: 'Bleeding heart', cultivar: '', latin: 'Lamprocapnos spectabilis', bed: 'Shade corner', planted: 'May 2023', color: '#D9467A',
    notes: 'Dies back by August, so don’t dig there. Best shot is side-on, hearts backlit, before 9 am.',
    blooms: [['05-22', '05-31', '06-18'], ['05-25', '06-03', '06-20'], ['05-19', '05-29', '06-15']] },
  { key: 'lupin', name: 'Lupin', cultivar: 'Russell mix', latin: 'Lupinus polyphyllus', bed: 'Fence border', planted: 'June 2023', color: '#6E4BB0',
    notes: 'Check for aphids when the spires colour up. Cut the first spires for a smaller second flush.',
    blooms: [['06-08', '06-16', '06-30'], ['06-11', '06-19', '07-02'], ['06-06', '06-15', '06-28']] },
  { key: 'iris', name: 'Siberian iris', cultivar: 'Caesar’s Brother', latin: 'Iris sibirica', bed: 'Front bed', planted: 'September 2022', color: '#3C3399',
    notes: 'Short season, about two weeks. Overcast days keep the blue true.',
    blooms: [['06-10', '06-16', '06-24'], ['06-12', '06-18', '06-26'], ['06-08', '06-14', '06-22']] },
  { key: 'peony', name: 'Peony', cultivar: 'Sarah Bernhardt', latin: 'Paeonia lactiflora', bed: 'Front bed', planted: 'October 2021', color: '#C9607E',
    notes: 'Ring supports go on in May. Rain ruins open flowers, so shoot the day they open.',
    blooms: [['06-20', '06-27', '07-06'], ['06-23', '06-30', '07-08'], ['06-18', '06-26', '07-04']] },
  { key: 'daylily', name: 'Daylily', cultivar: 'Stella de Oro', latin: 'Hemerocallis', bed: 'Front bed', planted: 'May 2022', color: '#E3A10C',
    notes: 'Each flower lasts a day. Deadhead in the evening and it keeps going into August.',
    blooms: [['06-28', '07-10', '08-05'], ['07-01', '07-13', '08-07'], ['06-26', '07-09', '08-03']] },
  { key: 'beebalm', name: 'Bee balm', cultivar: 'Jacob Cline', latin: 'Monarda didyma', bed: 'Fence border', planted: 'May 2024', color: '#D0202E',
    notes: 'Thin the stems in June for airflow or it’s mildew by August. Hummingbirds come around 7 am. Shoot from the fence side in morning light.',
    blooms: [['07-14', '07-24', '08-14'], ['07-17', '07-27', '08-16'], ['07-21', '07-30', '08-18']] },
  { key: 'coneflower', name: 'Purple coneflower', cultivar: 'Magnus', latin: 'Echinacea purpurea', bed: 'Fence border', planted: 'June 2023', color: '#B3477F',
    notes: 'Leave the seed heads for the goldfinches. Bees sit still on the cones around noon.',
    blooms: [['07-20', '08-03', '09-05'], ['07-22', '08-05', '09-06'], ['07-19', '08-02', '09-03']] },
  { key: 'phlox', name: 'Garden phlox', cultivar: 'David', latin: 'Phlox paniculata', bed: 'Front bed', planted: 'May 2023', color: '#FFFFFF',
    notes: 'White blows out in full sun. Shoot in open shade or after supper.',
    blooms: [['07-26', '08-08', '09-01'], ['07-28', '08-10', '09-02'], ['07-25', '08-07', '08-30']] },
  { key: 'hydrangea', name: 'Hydrangea', cultivar: 'Limelight', latin: 'Hydrangea paniculata', bed: 'Front bed', planted: 'September 2022', color: '#B9CC6E',
    notes: 'Thirsty in July. Goes lime, then cream, then pink at the edges in September; all three are worth a print.',
    blooms: [['08-01', '08-20', '09-25'], ['08-03', '08-22', '09-27'], ['07-30', '08-18', '09-22']] },
  { key: 'dahlia', name: 'Dahlia', cultivar: 'Café au Lait', latin: 'Dahlia', bed: 'Back steps pots', planted: 'May 2025', color: '#DDB79C',
    notes: 'Tubers go out after the last frost and come in after the first. Feed every two weeks once buds show.',
    blooms: [['08-08', '08-28', '10-03'], ['08-12', '08-30', '10-06'], null] }, // planted 2025: no 2024 record
];
// offsets are days from "today" when the example is loaded, so the Today screen always has something believable
const EX_REMINDERS = [
  { kind: 'water', bed: 'Back steps pots', everyDays: 1, due: 0, last: -1 },
  { kind: 'water', bed: 'Front bed', everyDays: 3, due: 0, last: -3 },
  { kind: 'water', plant: 'hydrangea', everyDays: 2, due: -1, last: -3 },
  { kind: 'feed', plant: 'dahlia', everyDays: 14, due: 0, last: -14 },
  { kind: 'water', plant: 'beebalm', everyDays: 4, due: 2, last: -2 },
  { kind: 'feed', plant: 'beebalm', everyDays: 30, due: 11, last: -19 },
  { kind: 'water', bed: 'Fence border', everyDays: 4, due: 1, last: -3 },
  { kind: 'water', bed: 'Shade corner', everyDays: 5, due: 3, last: -2 },
  { kind: 'feed', plant: 'peony', everyDays: 30, due: 16, last: -14 },
  { kind: 'other', label: 'Deadhead', plant: 'daylily', everyDays: 7, due: 4, last: -3 },
];

/**
 * Build the example records without touching the database (pure; used by loadExample and by tests).
 * Bloom years are this year and the two before. For this year only what has already happened by `todayStr` is
 * recorded, so on Jul 21 the bee balm has opened but not peaked, exactly as in the mockups.
 */
export function buildExample(todayStr = today(), existingBeds = []) {
  const year = Number(todayStr.slice(0, 4));
  const t = nowISO();
  const stampRow = (o) => ({ ...o, example: true, created: t, updated: t });
  const beds = [], bedId = {};
  DEFAULT_BEDS.forEach((name, i) => {
    const have = existingBeds.find((b) => b.name === name);
    if (have) bedId[name] = have.id;
    else { const b = stampRow({ id: uid(), name, order: existingBeds.length + i }); beds.push(b); bedId[name] = b.id; }
  });
  const plants = [], blooms = [], plantId = {};
  for (const p of EX_PLANTS) {
    const id = uid();
    plantId[p.key] = id;
    plants.push(stampRow({ id, name: p.name, cultivar: p.cultivar, latin: p.latin, bedId: bedId[p.bed], planted: p.planted, notes: p.notes, coverPhotoId: null, color: p.color }));
    p.blooms.forEach((b, back) => {
      if (!b) return;
      const y = year - back;
      const d = b.map((md) => `${y}-${md}`).map((date) => (date <= todayStr ? date : null));
      if (!d[0]) return; // not open yet this year: nothing recorded, the app predicts it
      blooms.push(stampRow({ id: uid(), plantId: id, year: y, open: d[0], peak: d[1], end: d[2] }));
    });
  }
  const reminders = EX_REMINDERS.map((r) => {
    const last = new Date(`${addDays(todayStr, r.last)}T07:40:00`);
    return stampRow({
      id: uid(), kind: r.kind, label: r.label || '',
      target: r.bed ? { type: 'bed', id: bedId[r.bed] } : { type: 'plant', id: plantId[r.plant] },
      everyDays: r.everyDays, nextDue: addDays(todayStr, r.due), lastDone: last.toISOString(), snoozedUntil: null, active: true,
    });
  });
  return { beds, plants, blooms, reminders };
}

/** Seed the sample garden (4 beds, 10 plants, reminders, three years of bloom records, no photos). No-op if already loaded. */
let loadingExample = null; // a double tap on "Load example garden" must not seed it twice
export function loadExample(todayStr = today()) {
  if (!loadingExample) loadingExample = seedExample(todayStr).finally(() => { loadingExample = null; });
  return loadingExample;
}
async function seedExample(todayStr) {
  // the flag alone is not enough: if he deleted every example plant by hand, it may come back (minus any leftovers)
  if (await setting('exampleLoaded', false)) {
    if ((await all('plants')).some((p) => p.example)) return false;
    await clearExample();
  }
  const db = await open();
  const ex = buildExample(todayStr, await all('beds'));
  await batch(async () => {
    const t = db.transaction(['beds', 'plants', 'blooms', 'reminders'], 'readwrite');
    for (const s of ['beds', 'plants', 'blooms', 'reminders']) for (const row of ex[s]) t.objectStore(s).put(row);
    await txDone(t);
    ['beds', 'plants', 'blooms', 'reminders'].forEach(touched);
    await setSetting('exampleLoaded', true);
  });
  return true;
}
/**
 * Remove the sample garden: every example plant with its reminders, bloom records, done log and any photos added to it,
 * plus example bed reminders. Beds stay (they may hold his own plants). Things he added himself are untouched.
 */
export async function clearExample() {
  const db = await open();
  const [plants, rems, blooms, photos, done] = await Promise.all([all('plants'), all('reminders'), all('blooms'), all('photos'), all('done')]);
  const plantIds = new Set(plants.filter((p) => p.example).map((p) => p.id));
  const remIds = new Set(rems.filter((r) => r.example || (r.target?.type === 'plant' && plantIds.has(r.target.id))).map((r) => r.id));
  const photoIds = photos.filter((p) => plantIds.has(p.plantId)).map((p) => p.id);
  await batch(async () => {
    await wipe(db, {
      plants: [...plantIds], reminders: [...remIds],
      blooms: blooms.filter((b) => b.example || plantIds.has(b.plantId)).map((b) => b.id),
      photos: photoIds, blobs: photoIds,
      done: done.filter((d) => remIds.has(d.reminderId)).map((d) => d.id),
    });
    await setSetting('exampleLoaded', false);
  });
  return { plants: plantIds.size, photos: photoIds.length };
}
