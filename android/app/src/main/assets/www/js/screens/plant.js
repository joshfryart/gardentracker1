// Plant page (UI1): lead print, name, bloom status with its one-tap action, care tags, care note,
// bloom history (three comparable strips), photo timeline. Also the add/edit plant sheet, the care
// reminder editor and the add-photo flow, which Today and Plants reuse (exported below).

import {
  html, raw, icon, stamp, starButton, bloomStrip, stripLegend, flowerArt, emptyState,
  sheet, confirmSheet, menuSheet, snack,
  today, addDays, daysBetween, parseDate, ymd, shortDate, dayDate, shortDateYear,
  plantName, reminderTitle, doneWord, relativeDue, KIND,
} from '../ui.js';
import * as store from '../store.js';
import { catalogNotes } from '../catalog.js';
import * as bridge from '../bridge.js';
import { navigate, goBack } from '../app.js';
import { predictSeason } from './predict.js';                                  // UI2: same predictions as the Bloom chart
import { addPhotos, photoStrip, starClick, scrollStripToEnd, prepareImage, urlCache, photoDate } from './photos.js'; // UI3: one photo pipeline

/* ================================================================== dates said the way he says them */

/** "Fri Jul 24" when it is within a week of today, "Aug 5" further out, "May 22, 2027" in another year. */
export function nearDate(d, from = today()) {
  if (!d) return '';
  if (d.slice(0, 4) !== from.slice(0, 4)) return shortDateYear(d);
  return Math.abs(daysBetween(from, d)) <= 7 ? dayDate(d) : shortDate(d);
}

/* ================================================================== bloom: recorded vs predicted */
// Predictions are a simple average of earlier years (as the brief says). Dates are compared on a
// common non-leap calendar so Jul 25, 2024 and Jul 28, 2025 average to about Jul 26.
// Averages of dates round down: "about" is better early than late for someone waiting with a camera.

const REF = '2025';
const refDate = (d) => `${REF}-${d.slice(5) === '02-29' ? '02-28' : d.slice(5)}`; // a common calendar for comparing years

/** Predicted {open, peak, end} for `year` (real dates in `rec` win). predict.js does the sums, so Bloom and Today agree. */
export function predictYear(blooms, year, rec = null) {
  const p = predictSeason(blooms, year, rec);
  return { open: p.open || null, peak: p.peak || null, end: p.end || null };
}

/**
 * Where a plant stands on day T. state:
 *   'none'    no bloom dates at all
 *   'waiting' not open yet this year (pred.open is the guess, may be null)
 *   'open'    open, peak not reached (day = day of bloom, 1 = opened today)
 *   'past'    past its recorded peak, not ended
 *   'ended'   finished this year (recorded end, or well past the predicted end)
 */
export function bloomFacts(blooms, T = today()) {
  const year = Number(T.slice(0, 4));
  const rec = blooms.find((b) => +b.year === year) || null;
  const last = blooms.find((b) => +b.year === year - 1) || null;
  const pred = predictYear(blooms, year, rec);
  const f = { year, rec, last, pred, state: 'none', day: 0 };
  if (!blooms.length) return f;
  // like predict.js nextBloom: a season nobody marked counts as missed 3 weeks after it should have finished
  if (!rec || !rec.open || rec.open > T) { f.state = pred.open && addDays(pred.end || addDays(pred.open, 30), 21) < T ? 'ended' : 'waiting'; return f; }
  f.day = daysBetween(rec.open, T) + 1;
  if (rec.end && rec.end <= T) f.state = 'ended';
  else if (!rec.end && addDays(pred.end || addDays(rec.open, 60), 21) < T) f.state = 'ended';
  else if (rec.peak && rec.peak < T) f.state = 'past';
  else f.state = 'open';
  return f;
}

/** One line for a plant's bloom state: "Day 8, peak about Fri Jul 24", "Past peak, ends about Aug 5", "Opens about Sun Jul 26". */
export function bloomLine(f, T = today()) {
  const { state, rec, pred, day } = f;
  if (state === 'open') {
    if (rec.peak === T) return html`Peak today`;
    if (day === 1) return html`Opened today`;
    if (day === 2) return html`Opened yesterday`;
    if (pred.peak && pred.peak >= T) return html`Day ${day}, peak about <span class="date">${nearDate(pred.peak, T)}</span>`;
    return html`Day ${day}, peak any day now`;
  }
  if (state === 'past') return pred.end && !rec.end
    ? html`Past peak, ends about <span class="date">${nearDate(pred.end, T)}</span>`
    : html`Past peak`;
  if (state === 'waiting' && pred.open) {
    return pred.open >= T ? html`Opens about <span class="date">${nearDate(pred.open, T)}</span>` : html`Due to open, about <span class="date">${nearDate(pred.open, T)}</span>`;
  }
  if (state === 'ended' && rec?.open) return html`Bloomed <span class="date">${shortDate(rec.open)}</span> to <span class="date">${shortDate(rec.end || pred.end || rec.peak || rec.open)}</span>`;
  return '';
}

/** Weekly cells for bloomStrip over [start, start + 7*count). rec = recorded dates, pred = predicted (shown after T only). */
export function weekCells({ start, count, rec, pred, T }) {
  const cells = [];
  let ring = -1;
  const recOpen = rec?.open && rec.open <= T ? rec.open : null;
  const recEnd = recOpen ? (rec.end && rec.end <= T ? rec.end : T) : null;
  const pOpen = recOpen || pred?.open, pEnd = pred?.end || pred?.peak || pOpen;
  const pPeak = rec?.peak ? null : pred?.peak;
  for (let i = 0; i < count; i++) {
    const ws = addDays(start, i * 7), we = addDays(ws, 6);
    const has = (d) => d && d >= ws && d <= we;
    let s = 'off';
    if (recOpen && recOpen <= we && ws <= recEnd) s = has(rec.peak) ? 'peak' : 'on';
    else if (pred && pOpen && pEnd && we > (recEnd || addDays(T, -1)) && pOpen <= we && ws <= pEnd && !(rec?.end && rec.end <= T)) s = has(pPeak) ? 'pred-peak' : 'pred';
    if (has(pPeak) && s === 'on') ring = i;
    cells.push(s);
  }
  return { cells, ring };
}

/* ================================================================== names, photos, thumbs */

export function targetName(r, plants, beds) {
  if (!r?.target) return '';
  if (r.target.type === 'bed') return beds.find((b) => b.id === r.target.id)?.name || '';
  return plantName(plants.find((p) => p.id === r.target.id));
}

/** The photo that stands for a plant: the one picked in its form, else its newest starred, else its newest. */
export function coverOf(plant, photos) {
  const mine = photos.filter((p) => p.plantId === plant.id).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.takenAt || '').localeCompare(a.takenAt || ''));
  return mine.find((p) => p.id === plant.coverPhotoId) || mine.find((p) => p.starred) || mine[0] || null;
}

/** Object URLs for photo thumbs, revoked together when the screen goes. */
export function urlBag() {
  const urls = new Map();
  return {
    async thumb(photoId, which = 'thumb') {
      if (!photoId) return null;
      const key = `${photoId}:${which}`;
      if (urls.has(key)) return urls.get(key);
      try {
        const row = await store.get('blobs', photoId);
        const blob = row && (row[which] || row.thumb || row.full);
        const u = blob ? URL.createObjectURL(blob) : null;
        urls.set(key, u);
        return u;
      } catch { return null; }
    },
    revoke() { for (const u of urls.values()) if (u) URL.revokeObjectURL(u); urls.clear(); },
  };
}

/** A 48px row thumb: the photo if there is one, else the drawn flower in the plant's colour. */
export function thumbHtml(url, plant, cls = 'thumb') {
  return url ? html`<img class="${cls}" src="${url}" alt="" loading="lazy" decoding="async">` : flowerArt(plant?.color, { cls });
}

/* ---------------------------------------------------------------- picking and storing a photo */

/** Store a photo for a plant; cover:true makes it the plant's chosen cover. Resolves the photo record. */
export async function savePhoto(plantId, file, { date = null, starred = false, cover = false, img = null } = {}) {
  img = img || await prepareImage(file);
  return store.batch(async () => {
    const photo = await store.put('photos', { plantId, date: date || img.date, takenAt: img.takenAt, starred, printed: false, caption: '', w: img.w, h: img.h });
    await store.put('blobs', { id: photo.id, full: img.full, thumb: img.thumb });
    const plant = await store.get('plants', plantId);
    if (plant && cover) await store.put('plants', { ...plant, coverPhotoId: photo.id });
    return photo;
  });
}

/**
 * The Add photo FAB. With a plant in hand it is photos.js's own flow (camera or phone). From Today, one short sheet
 * asks which plant first; suggestId (what's in bloom) is preselected.
 */
export async function addPhotoFlow({ plantId = null, suggestId = null } = {}) {
  if (plantId) return addPhotos(plantId);
  const plants = await store.all('plants');
  if (!plants.length) { snack('Add a plant first, then its photos.'); return []; }
  const pick = suggestId || plants[0].id;
  const res = await sheet({
    title: 'Add photo',
    body: html`<label class="field"><span class="field__label">Photo of</span>
      <select class="input" name="plantId">${plants.map((p) => html`<option value="${p.id}" ${p.id === pick ? raw('selected') : ''}>${plantName(p)}</option>`)}</select></label>`,
    actions: [
      { label: 'Choose from phone', value: 'pick', icon: 'image' },
      { label: 'Take a photo', value: 'camera', kind: 'primary', icon: 'camera' },
    ],
  });
  if (!res || !res.data.plantId) return [];
  return addPhotos(res.data.plantId, { capture: res.action === 'camera' });
}

/* ================================================================== the add / edit plant sheet */

const COLOURS = [
  ['#D0202E', 'Scarlet'], ['#8E1B2B', 'Crimson'], ['#D9467A', 'Rose pink'], ['#C9607E', 'Blush'], ['#B3477F', 'Mauve'],
  ['#6E4BB0', 'Violet'], ['#3C3399', 'Deep blue'], ['#5B8FD6', 'Sky blue'], ['#E0662A', 'Orange'], ['#E3A10C', 'Gold'],
  ['#F2E3B3', 'Cream'], ['#FFFFFF', 'White'], ['#B9CC6E', 'Lime'], ['#DDB79C', 'Café'],
];

/** Add (no plant) or edit a plant. Resolves the saved plant or null. opts.bedId preselects a bed when adding. */
export async function editPlant(plant = null, { bedId = null, preset = null } = {}) {
  const pre = !plant && preset ? preset : null; // a pick from the zone 5b list (catalog.js) fills the blanks
  const [beds, photos] = await Promise.all([store.all('beds'), plant ? store.byIndex('photos', 'plantId', plant.id) : []]);
  const bag = urlBag();
  const cover = plant ? coverOf(plant, photos) : null;
  const coverUrl = cover ? await bag.thumb(cover.id) : null;
  const colour = (plant?.color || pre?.color || '#C9607E').toUpperCase();
  const colours = COLOURS.some(([c]) => c === colour) ? COLOURS : [...COLOURS, [colour, 'This plant’s colour']];
  const bed = plant ? plant.bedId : (bedId || beds[0]?.id || '');
  let picked = null, pickedUrl = null;
  try {
    const res = await sheet({
      title: plant ? 'Edit plant' : 'Add plant',
      body: html`
        <label class="field"><span class="field__label">Name</span><input class="input" name="name" value="${plant?.name || pre?.name || ''}" autocomplete="off" autocapitalize="sentences" ${plant || pre ? '' : raw('autofocus')}></label>
        <label class="field"><span class="field__label">Variety</span><input class="input" name="cultivar" value="${plant?.cultivar || ''}" autocomplete="off"><span class="field__hint">Shown in quotes after the name. Leave it empty if you don’t know it.</span></label>
        <label class="field"><span class="field__label">Latin name</span><input class="input ui1-italic" name="latin" value="${plant?.latin || pre?.latin || ''}" autocomplete="off" autocapitalize="none"></label>
        <div class="field-row">
          <label class="field"><span class="field__label">Bed</span>
            <select class="input" name="bedId">${beds.map((b) => html`<option value="${b.id}" ${b.id === bed ? raw('selected') : ''}>${b.name}</option>`)}<option value="" ${!bed ? raw('selected') : ''}>No bed</option></select></label>
          <label class="field"><span class="field__label">Planted</span><input class="input" name="planted" value="${plant?.planted || ''}" autocomplete="off" placeholder="Month and year"></label>
        </div>
        <fieldset class="field ui1-fieldset"><legend class="field__label">Flower colour</legend>
          <div class="swatches">${colours.map(([c, name]) => html`<label class="swatch"><input type="radio" name="color" value="${c}" aria-label="${name}" ${c === colour ? raw('checked') : ''}><span style="--c:${c}"></span></label>`)}</div>
          <span class="field__hint">Used for its bloom marks.</span></fieldset>
        <div class="field"><span class="field__label">Photo</span>
          <div class="ui1-photo-field">
            <span class="ui1-photo-field__thumb" data-preview>${thumbHtml(coverUrl, plant || { color: colour })}</span>
            <label class="btn btn--secondary ui1-photo-field__btn">${icon('camera', { size: 'md' })}<span data-photo-label>${coverUrl ? 'Change photo' : 'Choose photo'}</span><input class="sr-only" type="file" accept="image/*" name="photo"></label>
          </div></div>
        <label class="field"><span class="field__label">Care notes</span><textarea class="input" name="notes" rows="4" placeholder="When to thin it, where the light is best, what eats it.">${plant?.notes || (pre ? catalogNotes(pre) : '')}</textarea></label>
        ${pre ? html`<fieldset class="field ui1-fieldset"><legend class="field__label">Care reminders</legend>
          <label class="check"><input type="checkbox" name="water" checked><span>Water every ${pre.waterDays} days</span></label>
          ${pre.feedDays ? html`<label class="check"><input type="checkbox" name="feed" checked><span>Feed every ${pre.feedDays} days</span></label>` : ''}
          <span class="field__hint">You can change how often on its page.</span></fieldset>` : ''}`,
      actions: [
        { label: 'Cancel', value: null },
        {
          label: plant ? 'Save plant' : 'Add plant', value: 'save', kind: 'primary',
          validate(data, form) {
            const bad = !data.name.trim();
            form.elements.name.setAttribute('aria-invalid', bad ? 'true' : 'false');
            if (bad) { form.elements.name.focus(); return 'Give the plant a name.'; }
            return '';
          },
        },
      ],
      onOpen(body) {
        const input = body.querySelector('input[name="photo"]');
        input.addEventListener('change', () => {
          picked = input.files && input.files[0] ? input.files[0] : null;
          if (pickedUrl) URL.revokeObjectURL(pickedUrl);
          pickedUrl = picked ? URL.createObjectURL(picked) : null;
          if (pickedUrl) {
            body.querySelector('[data-preview]').innerHTML = String(html`<img class="thumb" src="${pickedUrl}" alt="">`);
            body.querySelector('[data-photo-label]').textContent = 'Change photo';
          }
        });
        // a colour tap updates the drawn placeholder so he sees what the marks will look like
        body.querySelector('.swatches').addEventListener('change', (e) => {
          if (!picked && !coverUrl && e.target.name === 'color') body.querySelector('[data-preview]').innerHTML = String(flowerArt(e.target.value, { cls: 'thumb' }));
        });
      },
    });
    if (res?.action !== 'save') return null;
    const d = res.data;
    const rec = {
      ...(plant || { coverPhotoId: null }),
      name: d.name.trim(), cultivar: d.cultivar.trim(), latin: d.latin.trim(), planted: d.planted.trim(),
      bedId: d.bedId || null, notes: d.notes.trim(), color: d.color || colour,
      ...(pre ? { catalogId: pre.id } : {}),
    };
    const saved = await store.put('plants', rec);
    if (pre) {
      const target = { type: 'plant', id: saved.id };
      if (d.water) await store.put('reminders', store.newReminder({ kind: 'water', target, everyDays: pre.waterDays }));
      if (d.feed && pre.feedDays) await store.put('reminders', store.newReminder({ kind: 'feed', target, everyDays: pre.feedDays }));
    }
    if (picked) {
      try { await savePhoto(saved.id, picked, { cover: true }); } catch (e) { snack(e.message); }
    }
    snack(plant ? 'Plant saved.' : `${rec.name} added.`);
    return saved;
  } finally {
    bag.revoke();
    if (pickedUrl) URL.revokeObjectURL(pickedUrl);
  }
}

/* ================================================================== care reminder editor */

async function askNotifyOnce() {
  if (await store.setting('notifyAsked', false)) return;
  await store.setSetting('notifyAsked', true);
  bridge.askNotify();
}

/**
 * New reminder for a target ({type:'plant'|'bed', id}) or edit an existing one. Resolves 'saved', 'deleted' or null.
 *   editReminder({ target: { type: 'plant', id }, name: 'Bee balm' })   ·   editReminder({ reminder, name })
 */
export async function editReminder({ reminder = null, target = reminder?.target, name = '', kind = 'water' } = {}) {
  const r = reminder || store.newReminder({ kind, target, everyDays: kind === 'feed' ? 14 : 3, nextDue: today() });
  const actions = [];
  if (reminder) actions.push({ label: 'Delete', value: 'delete', kind: 'danger', icon: 'trash' });
  else actions.push({ label: 'Cancel', value: null });
  actions.push({
    label: reminder ? 'Save' : 'Add reminder', value: 'save', kind: 'primary',
    validate(data, form) {
      const n = Number(data.everyDays);
      const fields = form.elements;
      const bad = (f, on) => fields[f] && fields[f].setAttribute('aria-invalid', on ? 'true' : 'false');
      bad('everyDays', false); bad('nextDue', false); bad('label', false);
      if (data.kind === 'other' && !String(data.label || '').trim()) { bad('label', true); return 'Say what the job is, like Deadhead or Stake.'; }
      if (!Number.isInteger(n) || n < 1 || n > 365) { bad('everyDays', true); return 'Every how many days? Enter a number from 1 to 365.'; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.nextDue || '')) { bad('nextDue', true); return 'Pick the day it is next due.'; }
      return '';
    },
  });
  const res = await sheet({
    title: reminder ? `Edit reminder for ${name}` : `New reminder for ${name}`,
    body: html`
      <fieldset class="ui1-fieldset"><legend class="field__label">What</legend>
        <div class="choices">${['water', 'feed', 'other'].map((k) => html`<label><input type="radio" name="kind" value="${k}" ${r.kind === k ? raw('checked') : ''}><span class="chip">${icon(KIND[k].icon === 'check' ? 'sprout' : KIND[k].icon, { size: 'md' })}${k === 'other' ? 'Other job' : KIND[k].verb}</span></label>`)}</div></fieldset>
      <label class="field" data-other ${r.kind === 'other' ? '' : raw('hidden')}><span class="field__label">Job</span><input class="input" name="label" value="${r.label || ''}" autocomplete="off" placeholder="Deadhead"></label>
      <div class="field-row">
        <label class="field ui1-every"><span class="field__label">Every</span><span class="ui1-every__row"><input class="input" type="number" name="everyDays" inputmode="numeric" min="1" max="365" step="1" value="${r.everyDays}"><span class="ui1-every__unit">days</span></span></label>
        <label class="field"><span class="field__label">${reminder ? 'Next due' : 'Starting'}</span><input class="input" type="date" name="nextDue" value="${r.nextDue}"></label>
      </div>
      <p class="field__hint ui1-every__hint">7 is weekly, 30 is monthly.</p>
      ${reminder ? html`<label class="check"><input type="checkbox" name="active" ${r.active !== false ? raw('checked') : ''}>Remind me</label>` : ''}`,
    actions,
    onOpen(body) {
      // a new interval counts on from the day it was last done, unless he has picked the date himself
      const every = body.querySelector('[name=everyDays]'), due = body.querySelector('[name=nextDue]');
      let dateTouched = false;
      due.addEventListener('input', () => { dateTouched = true; });
      every.addEventListener('input', () => {
        const n = Number(every.value);
        if (!reminder || !reminder.lastDone || dateTouched || !Number.isInteger(n) || n < 1 || n > 365) return;
        due.value = n === Number(reminder.everyDays) ? reminder.nextDue : addDays(ymd(new Date(reminder.lastDone)), n);
      });
      body.addEventListener('change', (e) => {
        if (e.target.name !== 'kind') return;
        const other = body.querySelector('[data-other]');
        other.hidden = e.target.value !== 'other';
        if (!other.hidden) other.querySelector('input').focus();
      });
    },
  });
  if (!res) return null;
  if (res.action === 'delete') {
    const before = reminder;
    await store.del('reminders', reminder.id);
    snack('Reminder deleted.', { undo: () => store.put('reminders', before) });
    return 'deleted';
  }
  const d = res.data;
  const next = {
    ...r, kind: d.kind || 'water', label: d.kind === 'other' ? d.label.trim() : '', everyDays: Number(d.everyDays), nextDue: d.nextDue,
    active: reminder ? !!d.active : true,
  };
  if (!reminder || next.nextDue !== reminder.nextDue) next.snoozedUntil = null;
  await store.put('reminders', next);
  if (!reminder) { await askNotifyOnce(); snack(`${reminderTitle(next)}, starting ${nearDate(next.nextDue)}.`); } else snack('Reminder saved.');
  return 'saved';
}

/* ================================================================== the page */

let freshStamp = '';
const pageCache = urlCache(); // reminder id just marked from this page: its stamp presses once

export async function render(root, params) {
  const id = params.id;
  const plant = id ? await store.get('plants', id) : null;
  if (!plant) {
    root.innerHTML = html`${emptyState({ title: 'That plant isn’t in the journal.', text: 'It may have been deleted.', actions: html`<a class="btn btn--primary" href="#plants">Go to plants</a>` })}`;
    return { title: 'Plant', back: true };
  }
  const T = today();
  const [beds, rems, blooms, photos] = await Promise.all([
    store.all('beds'), store.remindersFor('plant', id), store.byIndex('blooms', 'plantId', id), store.byIndex('photos', 'plantId', id),
  ]);
  const bed = beds.find((b) => b.id === plant.bedId);
  const cache = pageCache, gen = cache.start();
  const lead = coverOf(plant, photos);
  const leadUrl = lead ? await cache.url(lead.id, 'full') : null;
  const strip = await photoStrip(plant, photos, cache);
  const facts = bloomFacts(blooms, T);
  const name = plantName(plant);
  const kindOrder = { water: 0, feed: 1, other: 2 };
  rems.sort((a, b) => (kindOrder[a.kind] ?? 3) - (kindOrder[b.kind] ?? 3) || a.everyDays - b.everyDays);
  const water = rems.find((r) => r.kind === 'water' && r.active !== false);
  const lastCare = rems.filter((r) => r.lastDone).sort((a, b) => b.lastDone.localeCompare(a.lastDone))[0];

  /* ---- status: one line, one mini strip, one action ---- */
  let action = null; // { label, field }
  let statusTitle = '';
  if (facts.state === 'open') {
    statusTitle = facts.day === 1 ? 'In bloom, opened today' : `In bloom, day ${facts.day}`;
    action = facts.rec.peak ? { label: 'Mark end', field: 'end' } : { label: 'Mark peak', field: 'peak' }; // also on the peak day itself: a storm can end it by evening
    if (facts.rec.peak === T) statusTitle = `At its peak, day ${facts.day}`;
  } else if (facts.state === 'past') {
    statusTitle = `Past peak, day ${facts.day}`;
    action = { label: 'Mark end', field: 'end' };
  } else if (facts.state === 'ended') {
    statusTitle = facts.rec?.open ? `Finished for ${facts.year}` : `No bloom marked in ${facts.year}`;
  } else if (facts.state === 'waiting') {
    statusTitle = 'Not open yet';
    action = { label: 'Mark open', field: 'open' };
  } else {
    statusTitle = 'No bloom dates yet';
    action = { label: 'Mark open', field: 'open' };
  }
  const statusLine = bloomLine(facts, T);
  let mini = '';
  if (facts.state !== 'none') {
    const anchor = facts.rec?.open || facts.pred.open;
    if (anchor && facts.state !== 'ended') {
      const start = addDays(anchor, -14);
      const { cells, ring } = weekCells({ start, count: 7, rec: facts.rec, pred: facts.pred, T });
      const label = facts.rec?.open
        ? `Opened ${shortDate(facts.rec.open)}${facts.rec.peak ? `, peak ${shortDate(facts.rec.peak)}` : facts.pred.peak ? `, peak predicted about ${shortDate(facts.pred.peak)}` : ''}`
        : `Predicted to open about ${shortDate(facts.pred.open)}`;
      mini = bloomStrip(cells, { color: plant.color, ring, label });
    }
  }

  /* ---- bloom history: one row per year on a shared calendar, so the years line up ---- */
  const years = [...new Set([facts.year, ...blooms.map((b) => +b.year)])].filter((y) => y <= facts.year).sort((a, b) => b - a).slice(0, 3);
  const showThisYear = !!(facts.rec?.open || facts.pred.open);
  const rowsFor = years.filter((y) => y !== facts.year || showThisYear);
  let history = '', histPred = false, histPeak = false;
  if (blooms.length) {
    const spans = rowsFor.map((y) => {
      const rec = blooms.find((b) => +b.year === y) || null;
      const pred = y === facts.year ? facts.pred : null;
      const a = rec?.open || pred?.open, z = rec?.end || pred?.end || rec?.peak || pred?.peak || a;
      return { y, rec, pred, a, z };
    }).filter((s) => s.a);
    if (spans.length) {
      const startRef = addDays(spans.reduce((m, s) => (refDate(s.a) < m ? refDate(s.a) : m), refDate(spans[0].a)), -7);
      const endRef = addDays(spans.reduce((m, s) => (refDate(s.z) > m ? refDate(s.z) : m), refDate(spans[0].z)), 7);
      const count = Math.min(18, Math.max(5, Math.ceil(daysBetween(startRef, endRef) / 7) + 1));
      const step = Math.max(14, Math.min(18, Math.floor(232 / count)));
      const toYear = (d, y) => (d ? `${y}-${d.slice(5)}` : d);
      history = spans.map(({ y, rec, pred }) => {
        const start = toYear(startRef, y);
        const isNow = y === facts.year;
        const { cells, ring } = weekCells({ start, count, rec: rec || {}, pred: isNow ? pred : null, T: isNow ? T : `${y}-12-31` });
        if (ring >= 0 || cells.some((c) => c.startsWith('pred'))) histPred = true;
        if (cells.some((c) => c.endsWith('peak'))) histPeak = true;
        let words;
        if (rec?.open && rec.peak && rec.end) words = html`<span class="date date--ink">${shortDate(rec.open)}</span> to <span class="date date--ink">${shortDate(rec.end)}</span>, peak <span class="date date--ink">${shortDate(rec.peak)}</span>`;
        else if (rec?.open && rec.peak) words = html`Opened <span class="date date--ink">${shortDate(rec.open)}</span>, peak <span class="date date--ink">${shortDate(rec.peak)}</span>`;
        else if (rec?.open) words = isNow && !rec.end ? html`Opened <span class="date date--ink">${shortDate(rec.open)}</span>, peak not marked yet` : html`Opened <span class="date date--ink">${shortDate(rec.open)}</span>`;
        else words = html`Predicted: opens about <span class="date date--ink">${shortDate(pred.open)}</span>`;
        const label = `${y}: ${String(words).replace(/<[^>]+>/g, '')}`;
        return html`<li class="ui1-hist__row">
          <span class="ui1-hist__year count">${y}</span>
          <span class="ui1-hist__main"><span class="ui1-hist__strip">${bloomStrip(cells, { color: plant.color, ring, step, label })}</span>
          <span class="ui1-hist__words">${words}</span></span></li>`;
      });
    }
  }

  /* ---- care tags ---- */
  const tags = rems.map((r) => {
    const due = r.active !== false && store.isDue(r, T);
    const sub = r.active === false ? html`Paused`
      : r.snoozedUntil && r.snoozedUntil > T ? html`Snoozed to <span class="date">${nearDate(r.snoozedUntil, T)}</span>`
        : due && r.nextDue < T ? html`<span class="is-overdue">${relativeDue(r.nextDue, T)}</span>`
          : due ? html`Due today`
            : html`Next <span class="date">${nearDate(r.nextDue, T)}</span>`;
    return html`<button type="button" class="tag${r.active === false ? ' is-paused' : ''}" data-rem="${r.id}" aria-label="${reminderTitle(r)}. Edit reminder"><span><span class="tag__title${r.kind === 'water' ? ' is-water' : ''}">${reminderTitle(r)}</span><span class="tag__sub">${sub}</span></span></button>`;
  });
  const watered = water && water.lastDone && ymd(new Date(water.lastDone)) === T;

  root.innerHTML = html`
    <div class="lead ui1-lead">
      <div class="print print--lead tilt-l">${leadUrl
        ? html`<img class="print__img" src="${leadUrl}" alt="${name}, ${lead.date ? photoDate(lead.date, T) : ''}">`
        : flowerArt(plant.color, { cls: 'print__img', label: `No photo of ${name} yet` })}</div>
      <span class="tape tape--l"></span><span class="tape tape--r"></span>
      <button type="button" class="btn btn--icon btn--float lead__back" data-act="back" aria-label="Back">${icon('back')}</button>
      <button type="button" class="btn btn--icon btn--float lead__more" data-act="more" aria-label="More options for ${name}">${icon('more')}</button>
      ${lead ? starButton(lead.starred, { large: true, id: lead.id, label: `${plant.name}, ${photoDate(lead.date, T)}` }) : ''}
    </div>

    <h1 class="plant-name ui1-name">${name}</h1>
    ${plant.latin && plant.latin !== plant.name ? html`<p class="latin">${plant.latin}</p>` : ''}
    ${bed || plant.planted ? html`<p class="ui1-where">${bed ? bed.name : ''}${bed && plant.planted ? ', planted ' : plant.planted ? 'Planted ' : ''}${plant.planted ? html`<span class="date date--ink">${plant.planted}</span>` : ''}</p>` : ''}

    <div class="label ui1-status">
      <div class="ui1-status__main">
        <div class="row__title">${statusTitle}</div>
        ${mini ? html`<div class="ui1-status__strip">${mini}</div>` : ''}
        ${!mini && statusLine && facts.state !== 'none' ? html`<div class="row__sub">${statusLine}</div>` : ''}
        ${facts.state === 'none' ? html`<div class="row__sub">Mark the day it opens and the journal starts predicting next year.</div>` : ''}
      </div>
      ${action ? html`<button type="button" class="btn ${action.field === 'peak' ? 'btn--primary' : 'btn--secondary'}" data-mark="${action.field}">${action.label}</button>` : ''}
    </div>

    <div class="ui1-care-head">
      <h2 class="section">Care</h2>
      ${lastCare ? stamp(`${doneWord(lastCare)} ${shortDate(ymd(new Date(lastCare.lastDone)))}`, { fresh: freshStamp === lastCare.id }) : ''}
      ${water && !watered ? html`<button type="button" class="btn btn--water" data-watered="${water.id}">${icon('drop', { size: 'md' })}Watered</button>` : ''}
    </div>
    ${tags.length ? html`<div class="tags ui1-tags">${tags}</div>` : ''}
    <div class="ui1-care-add">
      <button type="button" class="btn btn--plain ui1-add-rem" data-act="add-rem">${icon('plus', { size: 'md' })}${rems.length ? 'Add reminder' : 'Add a care reminder'}</button>
      ${plant.notes ? '' : html`<button type="button" class="btn btn--plain ui1-add-rem" data-act="edit">${icon('edit', { size: 'md' })}Add a care note</button>`}
    </div>

    ${plant.notes
      ? html`<div class="label label--pad tilt-r ui1-note"><p>${plant.notes}</p><button type="button" class="btn btn--icon btn--plain ui1-note__edit" data-act="edit" aria-label="Edit care notes">${icon('edit', { size: 'md' })}</button></div>`
      : ''}

    <h2 class="section">Bloom history</h2>
    ${history.length
      ? html`<div class="label ui1-hist"><ul class="ui1-hist__rows">${history}</ul><div class="ui1-hist__legend">${stripLegend({ peak: histPeak, predicted: histPred })}</div></div>`
      : html`<div class="label label--pad ui1-quiet"><p>No bloom dates yet. Use Mark open the day the first flower opens.</p></div>`}

    <div class="ui1-photos-head">
      <h2 class="section">Photos</h2>
      ${photos.length ? html`<span class="count">${photos.length}</span><a class="ui1-photos-all" href="#photos/${encodeURIComponent(plant.id)}">See all</a>` : ''}
    </div>
    ${strip ? html`<div class="ui1-strip">${strip}</div>`
      : html`<div class="label label--pad ui1-quiet"><p>No photos yet. Add photo puts the first one here, and on Today when it blooms.</p></div>`}
  `;

  /* ---- events ---- */
  root.addEventListener('click', starClick); // every star on the page: toggle, snack, Undo (photos.js)
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button, a');
    if (!t || !root.contains(t)) return;
    if (t.dataset.act === 'back') { goBack(); return; }
    if (t.dataset.act === 'more') {
      const pick = await menuSheet({
        title: name,
        items: [
          { label: 'Edit plant', icon: 'edit', value: 'edit' },
          { label: 'Add care reminder', icon: 'bell', value: 'add-rem' },
          { label: 'Bloom chart', icon: 'strip', value: 'bloom' },
          { label: 'Delete plant', icon: 'trash', value: 'delete', danger: true },
        ],
      });
      if (pick === 'edit') editPlant(plant);
      else if (pick === 'add-rem') editReminder({ target: { type: 'plant', id }, name: plant.name });
      else if (pick === 'bloom') navigate('#bloom');
      else if (pick === 'delete') deletePlantFlow(plant, photos.length, rems.length);
      return;
    }
    if (t.dataset.act === 'edit') { editPlant(plant); return; }
    if (t.dataset.act === 'add-rem') { editReminder({ target: { type: 'plant', id }, name: plant.name }); return; }
    if (t.dataset.rem) { const r = rems.find((x) => x.id === t.dataset.rem); if (r) editReminder({ reminder: r, name: plant.name }); return; }
    if (t.dataset.watered) {
      t.disabled = true;
      const r = rems.find((x) => x.id === t.dataset.watered);
      const done = await store.markDone(t.dataset.watered);
      if (done) { freshStamp = t.dataset.watered; snack(`${doneWord(r)}. Next ${nearDate(addDays(T, r.everyDays))}.`, { undo: () => store.undoDone(done.id) }); }
      return;
    }
    if (t.dataset.mark) { t.disabled = true; markBloom(plant, facts, t.dataset.mark); }
  });

  return {
    title: name,
    header: false,
    fab: { label: 'Add photo', icon: 'camera', onClick: () => addPhotos(id) },
    mounted(r) { freshStamp = ''; scrollStripToEnd(r); },
    unmount() { cache.release(gen); },
  };
}

let marking = false; // one mark at a time: a double tap must not write two rows for the same season
/** Mark open / peak / end today for this year's record, with undo. */
async function markBloom(plant, facts, field) {
  if (marking) return;
  marking = true;
  try { await markBloomNow(plant, facts, field); } finally { marking = false; }
}
async function markBloomNow(plant, facts, field) {
  const T = today();
  // read the season fresh: the page may be a render behind
  const before = (await store.byIndex('blooms', 'plantId', plant.id)).find((b) => +b.year === facts.year) || null;
  const rec = before ? { ...before } : { plantId: plant.id, year: facts.year, open: null, peak: null, end: null };
  if (field === 'open') rec.open = T;
  if (field === 'peak') { rec.peak = T; if (!rec.open) rec.open = T; }
  if (field === 'end') { rec.end = T; if (!rec.open) rec.open = T; }
  if (plant.example) rec.example = true;
  const saved = await store.put('blooms', rec);
  const word = { open: 'Marked open', peak: 'Marked peak', end: 'Marked the end' }[field];
  snack(`${word}, ${shortDate(T)}.`, { undo: () => (before ? store.put('blooms', before) : store.del('blooms', saved.id)) });
}

async function deletePlantFlow(plant, nPhotos, nRems) {
  const bits = [];
  if (nPhotos) bits.push(`${nPhotos} photo${nPhotos === 1 ? '' : 's'}`);
  if (nRems) bits.push(`${nRems} reminder${nRems === 1 ? '' : 's'}`);
  bits.push('bloom dates');
  const list = bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0];
  const ok = await confirmSheet({
    title: `Delete ${plantName(plant)}?`,
    text: `Its ${list} go with it. You can undo right after.`,
    confirmLabel: 'Delete plant',
    danger: true,
  });
  if (!ok) return;
  const snap = await store.deletePlant(plant.id);
  navigate('#plants', { replace: true });
  snack(`${plant.name} deleted.`, { undo: () => store.restore(snap) });
}
