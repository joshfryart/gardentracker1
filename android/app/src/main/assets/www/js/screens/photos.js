// Garden Journal — a plant's photo timeline, and the photo helpers the other screens share (UI3).
//
// There is no #photos route in app.js yet, so this file is two things:
//
// 1. A screen, ready for a route:  `#photos/<plantId>` → render(root, { id: plantId }).
//    (Needs `photos: { tab: 'plants', title: 'Photos' }` in app.js ROUTES; until then use 2.)
//
// 2. Helpers for plant.js (UI1) and the other UI3 screens:
//
//    import { addPhotos, photoStrip, timeline, starClick, urlCache } from './photos.js';
//
//    // FAB "Add photo" on Today / Plant:
//    fab: { label: 'Add photo', icon: 'camera', onClick: () => addPhotos(plant.id) }
//      Opens a small menu (Take a photo / Choose from phone), imports, downscales, stores, snacks "Added 3 photos." with Undo.
//      addPhotos(plantId, { capture: true }) skips the menu and opens the camera. Resolves the new photo records.
//
//    // Plant page: the dated strip (oldest → newest, scrolled to the newest on mount):
//    const cache = urlCache();                          // one per render; call cache.release(gen) in unmount
//    const gen = cache.start();
//    const strip = await photoStrip(plant, photos, cache);   // raw HTML for html``
//    root.addEventListener('click', starClick);         // handles every [data-star] inside root (toggle + snack + Undo)
//    return { …, mounted: (r) => scrollStripToEnd(r), unmount: () => cache.release(gen) };
//
//    // Plant page: the whole timeline grouped by month (taped prints, two across):
//    const tl = await timeline(plant, photos, cache);       // raw HTML
//
// Images: `full` is a JPEG, long edge at most 3000px, q .92 (a JPEG already that small is kept byte for byte, so
// print quality is untouched); `thumb` is 480px q .82. Photo dates come from the camera's EXIF date when there is
// one, else the file's date, never later than today.

import { html, raw, snack, starFresh, today, ymd, shortDate, shortDateYear, plantName, flowerArt, starButton, stamp, emptyState, menuSheet, sheet } from '../ui.js';
import * as store from '../store.js';
import * as bridge from '../bridge.js';

/* ------------------------------------------------------------------ object URLs (always revoked) */

/**
 * A small cache of blob: URLs for photos, so a re-render after a data change reuses the same URLs and
 * leaving the screen revokes them all.
 *   const cache = urlCache(); const gen = cache.start(); … await cache.url(id, 'thumb') … unmount: () => cache.release(gen)
 */
export function urlCache() {
  const map = new Map(); // key → { url, gen }
  let gen = 0;
  return {
    start() { return ++gen; },
    /** blob: URL for a photo's 'thumb' or 'full' image ('' when it has none). */
    async url(id, kind = 'thumb') {
      const key = `${id}:${kind}`;
      let e = map.get(key);
      if (!e) {
        const row = await store.get('blobs', id);
        const blob = row && (row[kind] || row.full || row.thumb);
        if (!blob) return '';
        e = { url: URL.createObjectURL(blob), gen };
        map.set(key, e);
      }
      e.gen = gen;
      return e.url;
    },
    /** Call from unmount(). A newer render of the same screen keeps what it uses; leaving the screen revokes everything. */
    release(g) {
      const leaving = g === gen;
      for (const [k, e] of map) {
        if (leaving || e.gen < gen) { URL.revokeObjectURL(e.url); map.delete(k); }
      }
    },
  };
}

/* ------------------------------------------------------------------ dates */

/** "Jul 19" this year, "Jul 19, 2025" for another year. */
export function photoDate(d, now = today()) {
  if (!d) return '';
  return d.slice(0, 4) === now.slice(0, 4) ? shortDate(d) : shortDateYear(d);
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ------------------------------------------------------------------ is it big enough to print? */

const PRINT_SIZES = [[4, 6], [5, 7], [8, 10], [11, 14]]; // inches, short edge by long edge
/**
 * What a stored picture is good for on paper, from its pixel size. `sharp` is the largest usual print size it fills
 * at 240 pixels an inch, `fine` at 160 ('' when it fills none); `small` means it is not sharp even at 4 × 6.
 * Null when the size was never recorded.
 */
export function printFit(w, h) {
  if (!(w > 0 && h > 0)) return null;
  const s = Math.min(w, h), l = Math.max(w, h);
  const best = (ppi) => PRINT_SIZES.reduce((out, [a, b]) => (s >= a * ppi && l >= b * ppi ? `${a} × ${b}` : out), '');
  const sharp = best(240), fine = best(160);
  let text;
  if (sharp && fine !== sharp) text = `Sharp up to ${sharp} in, holds up at ${fine}.`;
  else if (sharp) text = `Sharp up to ${sharp} in.`;
  else if (fine) text = `Small for printing. Holds up at ${fine} in, soft beyond that.`;
  else text = 'Too small to print well.';
  return { sharp, fine, small: !sharp, text };
}

/* ------------------------------------------------------------------ star toggle (shared) */

/**
 * Star or unstar a photo for printing, with a snackbar and Undo.
 * Returns the new starred state.
 */
export async function toggleStar(id) {
  const p = await store.get('photos', id);
  if (!p) return false;
  const on = !p.starred;
  if (on) starFresh(id);
  await store.put('photos', { ...p, starred: on });
  snack(on ? 'Starred for printing.' : 'Taken off the print picks.', {
    undo: async () => { const now = await store.get('photos', id); if (now) await store.put('photos', { ...now, starred: !on }); },
  });
  return on;
}
/** Delegated click handler: root.addEventListener('click', starClick). Handles any [data-star] button. */
export function starClick(e) {
  const b = e.target.closest && e.target.closest('[data-star]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); // instant feedback; the re-render follows
  toggleStar(b.dataset.star);
}

/* ------------------------------------------------------------------ import: pick, decode, downscale, store */

const FULL_EDGE = 3000, FULL_Q = 0.92, THUMB_EDGE = 480, THUMB_Q = 0.82;

/** Read a JPEG's EXIF DateTimeOriginal (or DateTime) as "YYYY-MM-DD" and an ISO time, or null. */
async function exifDate(file) {
  try {
    if (!/jpe?g$/i.test(file.type || '') && !/\.jpe?g$/i.test(file.name || '')) return null;
    const buf = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (buf.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off + 4 < buf.byteLength) {
      const marker = buf.getUint16(off);
      const len = buf.getUint16(off + 2);
      if (marker === 0xFFE1 && buf.getUint32(off + 4) === 0x45786966) return readTiffDate(buf, off + 10);
      if ((marker & 0xFF00) !== 0xFF00) return null;
      off += 2 + len;
    }
  } catch { /* not a readable JPEG: fall back */ }
  return null;
}
function readTiffDate(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
  const str = (o, n) => { let s = ''; for (let i = 0; i < n - 1 && t + o + i < v.byteLength; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
  const scan = (ifd) => {
    const out = {};
    if (t + ifd + 2 > v.byteLength) return out;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (t + e + 12 > v.byteLength) break;
      const tag = u16(e), count = u32(e + 4);
      if (tag === 0x8769) out.exif = u32(e + 8);
      else if (tag === 0x9003 || tag === 0x0132) out[tag] = str(u32(e + 8), count);
    }
    return out;
  };
  const ifd0 = scan(u32(4));
  const sub = ifd0.exif ? scan(ifd0.exif) : {};
  const s = sub[0x9003] || ifd0[0x0132];
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
  if (!m || m[1] === '0000') return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return isNaN(d) ? null : { date: ymd(d), at: d.toISOString() };
}

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* try an <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}
function dims(src) { return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height }; }
function scaled(src, maxEdge, q) {
  const { w, h } = dims(src);
  const k = Math.min(1, maxEdge / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cw, ch);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the photo.'))), 'image/jpeg', q));
}

/**
 * Turn one image file into { full, thumb, w, h, date, takenAt }. Throws a readable Error for a file the phone
 * cannot decode (for example a HEIC picture on an older phone).
 */
export async function prepareImage(file) {
  let src;
  try { src = await decode(file); } catch { throw new Error(`${file.name || 'That file'} could not be read as a picture.`); }
  try {
    const { w, h } = dims(src);
    if (!w || !h) throw new Error(`${file.name || 'That file'} could not be read as a picture.`);
    const keep = file.type === 'image/jpeg' && Math.max(w, h) <= FULL_EDGE && file.size < 12 * 1024 * 1024;
    const full = keep ? file.slice(0, file.size, 'image/jpeg') : await scaled(src, FULL_EDGE, FULL_Q);
    const thumb = await scaled(src, THUMB_EDGE, THUMB_Q);
    const k = Math.min(1, FULL_EDGE / Math.max(w, h));
    const ex = await exifDate(file);
    const now = new Date(), todayStr = today();
    let date = todayStr, takenAt = now.toISOString();
    if (ex && ex.date <= todayStr) ({ date, at: takenAt } = ex);
    else if (file.lastModified && file.lastModified < now.getTime()) { const d = new Date(file.lastModified); date = ymd(d); takenAt = d.toISOString(); }
    return { full, thumb, w: Math.round(w * k), h: Math.round(h * k), date, takenAt };
  } finally { if (src && typeof src.close === 'function') src.close(); }
}

/** Store image files as photos of a plant. Resolves { added: [photo records], failed: [messages] }. */
export async function importFiles(files, plantId, { starred = false } = {}) {
  const added = [], failed = [];
  for (const file of Array.from(files || [])) {
    try {
      const img = await prepareImage(file);
      const photo = await store.put('photos', { plantId, date: img.date, takenAt: img.takenAt, starred, printed: false, caption: '', w: img.w, h: img.h });
      await store.put('blobs', { id: photo.id, full: img.full, thumb: img.thumb });
      added.push(photo);
    } catch (e) { failed.push((e && e.message) || 'One photo could not be added.'); }
  }
  return { added, failed };
}

/** Open the phone's picker (or camera). Resolves the chosen FileList, or [] if he backed out. */
export function pickFiles({ capture = false, multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) input.setAttribute('capture', 'environment');
    if (multiple && !capture) input.multiple = true;
    input.style.display = 'none';
    let done = false;
    const finish = (files) => { if (done) return; done = true; input.remove(); resolve(files); };
    input.addEventListener('change', () => finish(input.files ? Array.from(input.files) : []));
    input.addEventListener('cancel', () => finish([]));
    document.body.append(input);
    input.click();
  });
}

/**
 * The whole "Add photo" flow for one plant: choose camera or phone, import, snack with Undo.
 *   addPhotos(plant.id)                    asks Take a photo / Choose from phone
 *   addPhotos(plant.id, { capture: true }) straight to the camera
 * Resolves the new photo records ([] when he backed out).
 */
export async function addPhotos(plantId, { capture = null } = {}) {
  if (!plantId) { snack('Pick a plant first, then add its photo.'); return []; }
  let cam = capture;
  if (cam == null) {
    const pick = await menuSheet({
      title: 'Add photo',
      items: [
        { label: 'Take a photo', icon: 'camera', value: 'camera' },
        { label: 'Choose from phone', icon: 'image', value: 'pick' },
      ],
    });
    if (!pick) return [];
    cam = pick === 'camera';
  }
  // Android may close the app while the camera is open; remember whose photo it was so it can be put back (adoptRecovered)
  if (cam) remember(CAMERA_FOR, plantId);
  const files = await pickFiles({ capture: cam });
  if (cam) remember(CAMERA_FOR, null);
  if (!files.length) return [];
  return storeFiles(files, plantId);
}

const CAMERA_FOR = 'garden.cameraFor';
function remember(key, v) { try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* storage off */ } }
function recall(key) { try { return localStorage.getItem(key); } catch { return null; } }

/**
 * Photos the camera saved while Android had closed the app (bridge.recoveredPhotos()). Asks which plant they are of
 * (the plant the camera was opened for comes first) and stores them, with Undo. Resolves the new photo records.
 * Only Add or Discard settles them (bridge.forgetRecovered): with no plants yet, or when the sheet is closed some
 * other way (Back, another sheet), they stay waiting and are offered again next time.
 */
export async function adoptRecovered(files) {
  if (!files || !files.length) return [];
  const plants = await store.all('plants');
  if (!plants.length) return [];
  const want = recall(CAMERA_FOR);
  const pick = plants.some((p) => p.id === want) ? want : plants[0].id;
  const n = files.length;
  const res = await sheet({
    title: n === 1 ? 'Keep the photo you took?' : `Keep the ${n} photos you took?`,
    body: html`<p>The phone closed the journal while the camera was open. ${n === 1 ? 'The photo was' : 'The photos were'} kept.</p>
      <label class="field"><span class="field__label">Photo of</span>
      <select class="input" name="plantId">${plants.map((p) => html`<option value="${p.id}" ${p.id === pick ? raw('selected') : ''}>${plantName(p)}</option>`)}</select></label>`,
    actions: [{ label: 'Discard', value: 'discard' }, { label: n === 1 ? 'Add photo' : 'Add photos', value: 'add', kind: 'primary', icon: 'camera' }],
  });
  if (!res) return [];   // closed without a choice: keep them for next time
  if (res.action === 'discard') { remember(CAMERA_FOR, null); bridge.forgetRecovered(files); return []; }
  if (!res.data.plantId) return [];
  const added = await storeFiles(files, res.data.plantId);
  remember(CAMERA_FOR, null);
  bridge.forgetRecovered(files);
  return added;
}

async function storeFiles(files, plantId) {
  if (files.length > 1) snack(`Adding ${files.length} photos…`, { duration: 60000 });
  const { added, failed } = await store.batch(() => importFiles(files, plantId));
  if (added.length) {
    const ids = added.map((p) => p.id);
    const what = added.length === 1 ? 'Photo added.' : `Added ${added.length} photos.`;
    snack(failed.length ? `${what} ${failed.length} could not be read.` : what, {
      undo: () => store.batch(async () => { for (const id of ids) await store.deletePhoto(id); }),
    });
  } else if (failed.length) {
    snack(failed.length === 1 ? failed[0] : `None of the ${failed.length} files could be read as pictures.`, { duration: 6000 });
  }
  return added;
}

/* ------------------------------------------------------------------ pieces for plant.js */

/** Scroll every photo strip inside root to its newest print (call from mounted()). */
export function scrollStripToEnd(root) {
  for (const s of root.querySelectorAll('.ui3-strip')) s.scrollLeft = s.scrollWidth;
}

async function imgFor(photo, plant, cache, kind = 'thumb', cls = 'print__img') {
  const url = await cache.url(photo.id, kind);
  return url ? html`<img class="${cls}" src="${url}" alt="" decoding="async">` : flowerArt(plant && plant.color, { cls });
}

/**
 * The plant page's photo strip: dated prints, oldest to newest, star on each, newest last.
 * photos: that plant's photo records (any order). Resolves raw HTML; empty string when there are none.
 */
export async function photoStrip(plant, photos, cache) {
  if (!photos.length) return '';
  const list = [...photos].sort(byOldest);
  const now = today();
  const tiles = await Promise.all(list.map(async (p) => {
    const d = photoDate(p.date, now);
    return html`<div class="print-tile ui3-strip__tile">
      <a class="print print--strip print--captioned" href="#photo/${p.id}" aria-label="${plant.name}, ${d}${p.starred ? ', starred' : ''}${p.printed ? ', printed' : ''}">
        <span class="print__photo">${await imgFor(p, plant, cache)}${p.printed ? stamp('Printed', { left: true, onPhoto: true }) : ''}</span>
        <span class="date">${d}</span>
      </a>
      ${starButton(p.starred, { label: `${plant.name}, ${d}`, id: p.id })}
    </div>`;
  }));
  return html`<div class="print-strip ui3-strip">${tiles}</div>`;
}

function byOldest(a, b) { return (a.date || '').localeCompare(b.date || '') || (a.takenAt || '').localeCompare(b.takenAt || ''); }

/**
 * The whole timeline: months newest year first, each month in the order it happened, prints two across with tape.
 * Resolves raw HTML (an empty state when there are no photos).
 */
export async function timeline(plant, photos, cache) {
  if (!photos.length) {
    return emptyState({
      title: 'No photos of this plant yet.',
      text: 'Add one each time it changes: first shoots, buds, first flower, peak. They line up here by date.',
    });
  }
  const now = today();
  const years = new Map();
  for (const p of [...photos].sort(byOldest)) {
    const y = (p.date || now).slice(0, 4), m = Number((p.date || now).slice(5, 7)) - 1;
    if (!years.has(y)) years.set(y, new Map());
    const months = years.get(y);
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(p);
  }
  let i = 0;
  const out = [];
  for (const y of [...years.keys()].sort().reverse()) {
    for (const [m, list] of years.get(y)) {
      const tiles = await Promise.all(list.map(async (p) => {
        const n = i++;
        const d = photoDate(p.date, now);
        return html`<li class="print-tile ui3-tl__tile">
          <a class="print print--captioned ui3-tl__print" href="#photo/${p.id}" aria-label="${plant.name}, ${d}${p.caption ? `, ${p.caption}` : ''}${p.printed ? ', printed' : ''}">
            <span class="print__photo">${await imgFor(p, plant, cache)}${p.printed ? stamp('Printed', { left: true, onPhoto: true }) : ''}</span>
            <span class="date">${d}</span>
            ${p.caption ? html`<span class="ui3-tl__cap">${p.caption}</span>` : ''}
          </a>
          <span class="tape ui3-tl__tape${n % 2 ? ' ui3-tl__tape--r' : ''}" aria-hidden="true"></span>
          ${starButton(p.starred, { label: `${plant.name}, ${d}`, id: p.id })}
        </li>`;
      }));
      out.push(html`<section class="ui3-tl__month" aria-label="${MONTHS[m]} ${y}">
        <h2 class="section ui3-tl__head">${MONTHS[m]} <span class="ui3-tl__year">${y}</span><span class="ui3-tl__count"><span class="count">${list.length}</span> ${list.length === 1 ? 'photo' : 'photos'}</span></h2>
        <ul class="ui3-tl__grid">${tiles}</ul>
      </section>`);
    }
  }
  return html`<div class="ui3-tl">${out}</div>`;
}

/* ------------------------------------------------------------------ the screen (#photos/<plantId>, when routed) */

const caches = urlCache();

export async function render(root, params) {
  const plant = await store.get('plants', params && params.id);
  if (!plant) {
    root.innerHTML = emptyState({ title: 'That plant is not in the journal any more.', actions: html`<a class="btn btn--primary" href="#plants">Go to plants</a>` });
    return { title: 'Photos', back: true };
  }
  const gen = caches.start();
  const photos = await store.byIndex('photos', 'plantId', plant.id);
  const first = photos.length ? [...photos].sort(byOldest)[0] : null;
  const starred = photos.filter((p) => p.starred).length;
  const body = await timeline(plant, photos, caches);
  root.innerHTML = html`
    ${photos.length ? html`<p class="lede ui3-lede"><span class="count">${photos.length}</span> ${photos.length === 1 ? 'photo' : 'photos'} since <span class="ui3-lede__date">${shortDateYear(first.date)}</span>${starred ? html`, <span class="count">${starred}</span> starred` : ''}</p>` : ''}
    ${body}`;
  root.addEventListener('click', starClick);
  return {
    title: plantName(plant),
    back: true,
    fab: { label: 'Add photo', icon: 'camera', onClick: () => addPhotos(plant.id) },
    unmount: () => caches.release(gen),
  };
}

