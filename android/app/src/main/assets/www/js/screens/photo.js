// Garden Journal — one photo (UI3): the print taped to the bench, its plant and date, his note, star,
// printed, share, save to the phone, use as the plant's cover, delete (with Undo).

import { html, raw, icon, snack, today, longDate, plantName, flowerArt, starButton, stamp, emptyState, sheet, confirmSheet } from '../ui.js';
import * as store from '../store.js';
import * as bridge from '../bridge.js';
import { urlCache, starClick, printFit } from './photos.js';
import { photoFileName } from './prints.js';
import { goBack } from '../app.js';

const cache = urlCache();
let toggling = false;

function yearOf(d) { return (d || '').slice(0, 4); }

export async function render(root, params) {
  const gen = cache.start();
  const photo = await store.get('photos', params && params.id);
  if (!photo) {
    root.innerHTML = emptyState({
      title: 'This photo is not in the journal any more.',
      text: 'It may have been deleted, or it came from a backup that was replaced.',
      actions: html`<a class="btn btn--primary" href="#prints">Print picks</a><a class="btn btn--secondary" href="#plants">Plants</a>`,
    });
    return { title: 'Photo', unmount: () => cache.release(gen) };
  }
  const plant = (await store.get('plants', photo.plantId)) || { id: '', name: 'Unknown plant', color: '' };
  const url = await cache.url(photo.id, 'full');
  const small = url ? await cache.url(photo.id, 'thumb') : ''; // shown under the full picture while that one decodes
  const fit = url ? printFit(photo.w, photo.h) : null;
  const isCover = plant.coverPhotoId === photo.id;
  const ar = photo.w && photo.h ? Math.round((photo.w / photo.h) * 1000) / 1000 : 100 / 114;
  const portrait = photo.w && photo.h ? photo.h > photo.w : true;
  const dateText = yearOf(photo.date) === yearOf(today()) ? longDate(photo.date) : `${longDate(photo.date)}, ${yearOf(photo.date)}`;

  root.innerHTML = html`
    <figure class="ui3-photo${portrait ? ' is-portrait' : ''}">
      <div class="ui3-photo__frame" style="--ar:${ar}">
        <div class="print ui3-photo__print">
          <span class="print__photo">
            ${url
              ? html`<img class="ui3-photo__img" src="${url}" decoding="async"${small && small !== url ? raw(` style="background-image:url('${small}')"`) : ''} alt="${photo.caption || `${plant.name}, ${dateText}`}">`
              : flowerArt(plant.color, { cls: 'ui3-photo__img', label: `${plant.name}, no picture saved` })}
            ${photo.printed ? stamp('Printed', { left: true, onPhoto: true }) : ''}
          </span>
        </div>
        <span class="tape tape--l" aria-hidden="true"></span><span class="tape tape--r" aria-hidden="true"></span>
        ${starButton(photo.starred, { label: `${plant.name}, ${dateText}`, id: photo.id, large: true })}
      </div>
    </figure>

    <section class="label label--pad ui3-photo__info" aria-label="About this photo">
      ${plant.id ? html`<a class="ui3-photo__plant" href="#plant/${plant.id}">${plantName(plant)}${icon('chevron', { size: 'md' })}</a>` : html`<p class="ui3-photo__plant">${plant.name}</p>`}
      <p class="ui3-photo__when">Taken <span class="date">${dateText}</span></p>
      ${fit ? html`<p class="ui3-photo__size">${icon('printer', { size: 'sm' })}<span><span class="date date--ink">${photo.w} × ${photo.h}</span> pixels. ${fit.text}</span></p>` : ''}
      ${photo.caption ? html`<p class="ui3-photo__note">${photo.caption}</p>` : html`<p class="ui3-photo__note is-empty">No note yet.</p>`}
      <div class="ui3-photo__row">
        <button type="button" class="btn btn--quiet" data-act="edit">${icon('edit', { size: 'md' })}${photo.caption ? 'Edit note or date' : 'Add a note'}</button>
      </div>
      <div class="ui3-photo__row ui3-photo__flags">
        <button type="button" class="btn btn--secondary ui3-toggle" data-act="printed" aria-pressed="${photo.printed ? 'true' : 'false'}">${icon(photo.printed ? 'check' : 'printer', { size: 'md' })}${photo.printed ? 'Printed' : 'Mark printed'}</button>
        ${plant.id ? (isCover
          ? html`<span class="ui3-photo__cover">${icon('check', { size: 'sm' })}Cover photo for this plant</span>`
          : html`<button type="button" class="btn btn--secondary" data-act="cover">${icon('image', { size: 'md' })}Use as cover photo</button>`) : ''}
      </div>
    </section>

    <div class="ui3-photo__out">
      <button type="button" class="btn btn--primary" data-act="share"${url ? '' : ' disabled'}>${icon('share', { size: 'md' })}Share</button>
      <button type="button" class="btn btn--secondary" data-act="save"${url ? '' : ' disabled'}>${icon('download', { size: 'md' })}Save to phone</button>
    </div>
    <div class="ui3-photo__danger">
      <button type="button" class="btn btn--danger" data-act="delete">${icon('trash', { size: 'md' })}Delete photo</button>
    </div>`;

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) { starClick(e); return; }
    const act = b.dataset.act;
    if (act === 'printed' || act === 'cover') { // a double tap must not toggle twice on stale data
      if (toggling) return;
      toggling = true;
      setTimeout(() => { toggling = false; }, 400);
    }
    const cur = await store.get('photos', photo.id);
    if (!cur) return;

    if (act === 'printed') {
      await store.put('photos', { ...cur, printed: !cur.printed });
      snack(cur.printed ? 'Marked not printed.' : 'Marked printed.', { undo: async () => { const p = await store.get('photos', cur.id); if (p) await store.put('photos', { ...p, printed: cur.printed }); } });
    } else if (act === 'cover') {
      const pl = await store.get('plants', cur.plantId);
      if (!pl) return;
      await store.put('plants', { ...pl, coverPhotoId: cur.id });
      snack('Cover photo set.', { undo: async () => { const p = await store.get('plants', pl.id); if (p) await store.put('plants', { ...p, coverPhotoId: pl.coverPhotoId ?? null }); } });
    } else if (act === 'edit') {
      const res = await sheet({
        title: 'Note and date',
        body: html`
          <label class="field"><span class="field__label">Note</span>
            <textarea class="input" name="caption" rows="3" maxlength="400" placeholder="What you saw: the light, the stage, the bee.">${cur.caption || ''}</textarea></label>
          <label class="field"><span class="field__label">Taken on</span>
            <input class="input" type="date" name="date" value="${cur.date || today()}" max="${today()}" required></label>`,
        actions: [
          { label: 'Cancel', value: null },
          { label: 'Save', value: 'save', kind: 'primary', validate: (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? (d.date > today() ? 'That date is still to come. Pick the day it was taken.' : '') : 'Pick the day it was taken.') },
        ],
      });
      if (res && res.action === 'save') {
        await store.put('photos', { ...cur, caption: res.data.caption.trim(), date: res.data.date });
        snack('Saved.');
      }
    } else if (act === 'share' || act === 'save') {
      const row = await store.get('blobs', cur.id);
      const blob = row && (row.full || row.thumb);
      if (!blob) { snack('This photo has no picture saved.'); return; }
      b.disabled = true;
      try {
        const name = photoFileName(cur, plant.id ? plant : null);
        const msg = act === 'share' ? await bridge.shareFile(name, 'image/jpeg', blob) : await bridge.saveFile(name, 'image/jpeg', blob);
        if (msg) snack(msg);
      } catch (err) {
        snack(`Could not ${act === 'share' ? 'share' : 'save'} the photo. ${(err && err.message) || ''}`.trim());
      } finally { b.disabled = false; }
    } else if (act === 'delete') {
      const ok = await confirmSheet({
        title: 'Delete this photo?',
        text: `It comes off ${plant.name}’s page${cur.starred ? ' and out of Print picks' : ''}. You can undo right after.`,
        confirmLabel: 'Delete photo',
        danger: true,
      });
      if (!ok) return;
      const [blobs, pl] = await Promise.all([store.get('blobs', cur.id), store.get('plants', cur.plantId)]);
      await store.deletePhoto(cur.id);
      goBack();
      snack('Photo deleted.', {
        undo: () => store.batch(async () => {
          await store.put('photos', cur);
          if (blobs) await store.put('blobs', blobs);
          if (pl && pl.coverPhotoId === cur.id) { const p = await store.get('plants', pl.id); if (p) await store.put('plants', { ...p, coverPhotoId: cur.id }); }
        }),
      });
    }
  });

  return {
    title: plant.name,
    back: true,
    fab: null,
    unmount: () => cache.release(gen),
  };
}
