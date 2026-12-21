// Garden Journal — Print picks (UI3): every starred photo across the garden, ready to send to the print shop.
// Filters: All / To print / Printed, and one plant when the picks span several. "Pick prints" lets him tick a few
// and share them in one go (to the print shop's app or mail), save them to Downloads, or mark them printed.

import { html, raw, icon, snack, today, plantName, flowerArt, starButton, stamp, emptyState, menuSheet } from '../ui.js';
import * as store from '../store.js';
import * as bridge from '../bridge.js';
import { urlCache, starClick, photoDate, printFit } from './photos.js';
import { rerender } from '../app.js';

const cache = urlCache();
// UI-only state survives re-renders (store changes), not app restarts
const ui = { filter: 'all', plant: '', picking: false, picked: new Set() };

/* ------------------------------------------------------------------ file names + multi-file out */

const safe = (s) => String(s || '').replace(/[‘’']/g, '').replace(/[^A-Za-z0-9._ -]+/g, ' ').replace(/\s+/g, ' ').trim();
/** "Bee balm Jacob Cline 2026-07-19.jpg" (a second shot that day gets " 2"). */
export function photoFileName(photo, plant, taken = new Set()) {
  const base = safe(`${plant ? plant.name : 'Garden'}${plant && plant.cultivar ? ` ${plant.cultivar}` : ''} ${photo.date || today()}`) || 'Garden photo';
  let name = `${base}.jpg`, n = 2;
  while (taken.has(name)) name = `${base} ${n++}.jpg`;
  taken.add(name);
  return name;
}

/** Several photos out in one go: one share sheet with all of them, or all saved together (bridge.writeFiles). */
async function writePhotos(items, how) {
  const files = items.map((it) => ({ name: it.name, mime: 'image/jpeg', data: it.blob }));
  if (files.length > 1 && !bridge.isNative()) { await bridge.writeFiles(files, 'save'); return `Downloaded ${files.length} photos`; }
  return bridge.writeFiles(files, how);
}

async function sendOut(ids, how) {
  const [photos, plants] = await Promise.all([Promise.all(ids.map((id) => store.get('photos', id))), store.all('plants')]);
  const byId = new Map(plants.map((p) => [p.id, p]));
  const taken = new Set();
  const items = [];
  let missing = 0;
  for (const p of photos) {
    if (!p) continue;
    const row = await store.get('blobs', p.id);
    if (!row || !(row.full || row.thumb)) { missing++; continue; }
    items.push({ name: photoFileName(p, byId.get(p.plantId), taken), blob: row.full || row.thumb });
  }
  if (!items.length) { snack(missing ? 'Those picks have no picture saved, only the drawn placeholder.' : 'Nothing picked yet.'); return false; }
  try {
    const msg = await writePhotos(items, how);
    const extra = missing ? ` ${missing} had no picture saved.` : '';
    if (msg || extra) snack(`${msg || ''}${extra}`.trim());
    return true;
  } catch (e) {
    snack(`Could not ${how === 'share' ? 'share' : 'save'} the photos. ${e && e.message ? e.message : ''}`.trim());
    return false;
  }
}

/** The star drawn as a picture (not a button), for the empty state's "off → on" hint. */
const starShape = (on) => raw(String(starButton(on)).replace(/^<button[^>]*?>/, `<span class="star" aria-pressed="${on}">`).replace(/<\/button>$/, '</span>'));

/* ------------------------------------------------------------------ screen */

export async function render(root) {
  const gen = cache.start();
  const [starred, plants] = await Promise.all([store.byIndex('photos', 'starred', true), store.all('plants')]);
  const byId = new Map(plants.map((p) => [p.id, p]));
  const picks = starred.filter((p) => byId.has(p.plantId)); // a photo of a deleted plant is gone with it
  for (const id of [...ui.picked]) if (!picks.some((p) => p.id === id)) ui.picked.delete(id);

  const printed = picks.filter((p) => p.printed).length;
  const plantIds = [...new Set(picks.map((p) => p.plantId))];
  if (ui.plant && !plantIds.includes(ui.plant)) ui.plant = '';
  const inPlant = ui.plant ? picks.filter((p) => p.plantId === ui.plant) : picks;
  const counts = { all: inPlant.length, todo: inPlant.filter((p) => !p.printed).length, printed: inPlant.filter((p) => p.printed).length };
  const shown = inPlant.filter((p) => ui.filter === 'all' || (ui.filter === 'printed' ? p.printed : !p.printed));
  const now = today();

  if (!picks.length) {
    ui.picking = false;
    root.innerHTML = html`
      <div class="empty ui3-empty">
        <p class="empty__title">No picks yet.</p>
        <p class="empty__text">Star a photo on any plant page and it lands here, ready to send to the print shop.</p>
        <div class="ui3-empty__how" aria-hidden="true">${starShape(false)}<span class="ui3-empty__arrow">${icon('chevron', { size: 'md' })}</span>${starShape(true)}</div>
        <div class="empty__actions"><a class="btn btn--primary" href="#plants">${icon('flower', { size: 'md' })}Go to plants</a></div>
      </div>`;
    return { title: 'Print picks', fab: null, unmount: () => cache.release(gen) };
  }

  const tiles = await Promise.all(shown.map(async (p) => {
    const plant = byId.get(p.plantId);
    const d = photoDate(p.date, now);
    const url = await cache.url(p.id, 'thumb');
    const img = url ? html`<img class="print__img" src="${url}" alt="" decoding="async">` : flowerArt(plant.color, { cls: 'print__img' });
    const label = `${plant.name}, ${d}${p.printed ? ', printed' : ''}`;
    const on = ui.picked.has(p.id);
    const inner = html`<span class="print__photo">${img}${p.printed ? stamp('Printed', { left: true, onPhoto: true }) : ''}</span>
        <span class="print__name">${plant.name}</span><span class="date">${d}</span>`;
    if (ui.picking) {
      return html`<li class="print-tile ui3-pick${on ? ' is-picked' : ''}">
        <button type="button" class="print print--captioned ui3-pick__print" data-pick="${p.id}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${label}">
          ${inner}<span class="ui3-pick__box" aria-hidden="true">${on ? icon('check', { size: 'md' }) : ''}</span>
        </button>
      </li>`;
    }
    return html`<li class="print-tile">
      <a class="print print--captioned" href="#photo/${p.id}" aria-label="${label}${p.caption ? `. ${p.caption}` : ''}">${inner}</a>
      ${starButton(true, { label: `${plant.name}, ${d}`, id: p.id })}
    </li>`;
  }));

  const chip = (key, label) => html`<button type="button" class="chip" data-filter="${key}" aria-pressed="${ui.filter === key ? 'true' : 'false'}">${ui.filter === key ? icon('check', { size: 'md' }) : ''}${label} <b>${counts[key]}</b></button>`;
  const plantChip = plantIds.length > 1
    ? html`<button type="button" class="chip ui3-plantchip" data-plantfilter aria-pressed="${ui.plant ? 'true' : 'false'}" aria-haspopup="dialog">${icon('flower', { size: 'md' })}${ui.plant ? byId.get(ui.plant).name : 'Every plant'}</button>`
    : '';
  const emptyFilter = !shown.length
    ? emptyState(ui.filter === 'printed'
      ? { title: 'Nothing printed yet.', text: 'Open a pick and mark it printed once the print is in your hands.' }
      : { title: 'Everything here is printed.', text: 'Star more photos on the plant pages to fill the next order.' })
    : '';

  const n = ui.picked.size;
  const smallOnes = shown.filter((p) => ui.picked.has(p.id) && printFit(p.w, p.h)?.small).length;
  const allShown = shown.length > 0 && shown.every((p) => ui.picked.has(p.id));
  const tray = ui.picking ? html`
    <div class="label ui3-tray" role="region" aria-label="Picked prints">
      <div class="ui3-tray__top">
        <p class="ui3-tray__count" aria-live="polite">${n ? html`<span class="count">${n}</span> picked` : 'Tap the prints to send.'}${smallOnes ? html`<span class="ui3-tray__note">${smallOnes === 1 ? (n === 1 ? 'It is a small file for printing.' : '1 is a small file for printing.') : `${smallOnes} are small files for printing.`}</span>` : ''}</p>
        <button type="button" class="btn btn--quiet" data-act="printed"${n ? '' : ' disabled'}>${icon('printer', { size: 'md' })}Mark printed</button>
      </div>
      <div class="ui3-tray__actions">
        <button type="button" class="btn btn--primary" data-act="share"${n ? '' : ' disabled'}>${icon('share', { size: 'md' })}Share</button>
        <button type="button" class="btn btn--secondary" data-act="save"${n ? '' : ' disabled'}>${icon('download', { size: 'md' })}Save to phone</button>
      </div>
    </div>` : '';

  root.innerHTML = html`
    <div class="ui3-head">
      ${ui.picking
        ? html`<div class="ui3-tally"><button type="button" class="btn btn--plain ui3-pickall" data-pickall="${allShown ? 'none' : 'all'}"${shown.length ? '' : ' disabled'}>${allShown ? 'Clear picks' : html`Pick all <span class="count">${shown.length}</span>`}</button></div>`
        : html`<p class="ui3-tally"><span class="count">${picks.length}</span> ${picks.length === 1 ? 'pick' : 'picks'}, <span class="count">${printed}</span> printed</p>`}
      <button type="button" class="btn btn--plain ui3-picktoggle" data-picktoggle aria-pressed="${ui.picking ? 'true' : 'false'}">${ui.picking ? html`${icon('check', { size: 'md' })}Done` : 'Pick prints'}</button>
    </div>
    <div class="chips ui3-chips" role="group" aria-label="Show">${chip('all', 'All')}${chip('todo', 'To print')}${chip('printed', 'Printed')}${plantChip}</div>
    ${shown.length ? html`<ul class="print-grid ui3-grid${ui.picking ? ' is-picking' : ''}">${tiles}</ul>` : emptyFilter}
    ${tray}`;

  root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-picktoggle]')) {
      ui.picking = !ui.picking;
      if (!ui.picking) ui.picked.clear();
      rerender();
      return;
    }
    const all = e.target.closest('[data-pickall]');
    if (all) { // everything on show (the filter chips narrow it: To print, one plant)
      if (all.dataset.pickall === 'all') for (const p of shown) ui.picked.add(p.id); else ui.picked.clear();
      rerender();
      return;
    }
    const f = e.target.closest('[data-filter]');
    if (f) { ui.filter = f.dataset.filter; rerender(); return; }
    if (e.target.closest('[data-plantfilter]')) {
      const v = await menuSheet({
        title: 'Show picks of',
        items: [{ label: `Every plant (${picks.length})`, icon: ui.plant ? 'flower' : 'check', value: '*' },
          ...plantIds.map((id) => byId.get(id)).sort((a, b) => a.name.localeCompare(b.name)).map((pl) => ({
            label: `${plantName(pl)} (${picks.filter((p) => p.plantId === pl.id).length})`, icon: ui.plant === pl.id ? 'check' : 'flower', value: pl.id,
          }))],
      });
      if (v) { ui.plant = v === '*' ? '' : v; rerender(); }
      return;
    }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      const id = pick.dataset.pick;
      if (ui.picked.has(id)) ui.picked.delete(id); else ui.picked.add(id);
      rerender();
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      const ids = [...ui.picked];
      if (!ids.length) return;
      if (act.dataset.act === 'printed') {
        const before = await Promise.all(ids.map((id) => store.get('photos', id)));
        await store.batch(async () => { for (const p of before) if (p) await store.put('photos', { ...p, printed: true }); });
        ui.picked.clear();
        ui.picking = false;
        snack(ids.length === 1 ? 'Marked printed.' : `Marked ${ids.length} printed.`, {
          undo: () => store.batch(async () => { for (const p of before) if (p) { const cur = await store.get('photos', p.id); if (cur) await store.put('photos', { ...cur, printed: p.printed }); } }),
        });
        return;
      }
      act.disabled = true;
      const ok = await sendOut(ids, act.dataset.act);
      act.disabled = false;
      if (ok && act.dataset.act === 'save') { ui.picked.clear(); ui.picking = false; rerender(); }
      return;
    }
    starClick(e);
  });

  return {
    title: 'Print picks',
    fab: null,
    // Back leaves pick mode before it leaves the screen; leaving the screen drops the half-made pick
    onBack() {
      if (!ui.picking) return false;
      ui.picking = false; ui.picked.clear(); rerender();
      return true;
    },
    unmount: () => {
      cache.release(gen);
      if (!/^#prints(\?|$)/.test(location.hash)) { ui.picking = false; ui.picked.clear(); }
    },
  };
}
