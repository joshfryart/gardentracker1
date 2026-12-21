// Plants (UI1): every plant, grouped by bed, each bed's own care reminders as tags under it. Search when the list is long.

import { html, raw, icon, emptyState, snack, today, addDays, plantName, reminderTitle, relativeDue, KIND } from '../ui.js';
import * as store from '../store.js';
import { bloomFacts, bloomLine, nearDate, coverOf, urlBag, thumbHtml, editPlant, editReminder } from './plant.js';
import { navigate } from '../app.js';

let query = ''; // kept between renders so a data change doesn't wipe the search
const SEARCH_FROM = 6;
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’']/g, '');

export async function render(root) {
  const T = today();
  const [plants, beds, reminders, blooms, photos, exampleLoaded] = await Promise.all([
    store.all('plants'), store.all('beds'), store.all('reminders'), store.all('blooms'), store.all('photos'), store.setting('exampleLoaded', false),
  ]);

  if (!plants.length) {
    root.innerHTML = html`${emptyState({
      title: 'No plants yet.',
      text: 'Add a plant to give it a page: its photos, watering and feeding, and the days it blooms.',
      actions: html`<button type="button" class="btn btn--primary" data-act="add">${icon('plus', { size: 'md' })}Add a plant</button>${exampleLoaded ? '' : html`<button type="button" class="btn btn--secondary" data-act="example">Load example garden</button>`}`,
    })}`;
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      if (b.dataset.act === 'add') { const p = await editPlant(null); if (p) navigate(`#plant/${p.id}`); }
      if (b.dataset.act === 'example') { b.disabled = true; await store.loadExample(); snack('Example garden loaded. Clear it any time in Settings.'); }
    });
    return { title: 'Plants', fab: { label: 'Add plant', icon: 'plus', onClick: addFlow } };
  }

  const bloomsBy = new Map();
  for (const b of blooms) { if (!bloomsBy.has(b.plantId)) bloomsBy.set(b.plantId, []); bloomsBy.get(b.plantId).push(b); }
  const dueFor = (type, id) => reminders.filter((r) => r.target?.type === type && r.target.id === id && store.isDue(r, T));

  const bag = urlBag();
  const thumbs = new Map(await Promise.all(plants.map(async (p) => [p.id, await bag.thumb(coverOf(p, photos)?.id)])));
  const groups = [...beds.map((b) => ({ bed: b, plants: plants.filter((p) => p.bedId === b.id) })),
    { bed: null, plants: plants.filter((p) => !p.bedId || !beds.some((b) => b.id === p.bedId)) }];

  const plantRow = (p) => {
    const f = bloomFacts(bloomsBy.get(p.id) || [], T);
    const showBloom = f.state === 'open' || f.state === 'past' || (f.state === 'waiting' && f.pred.open && f.pred.open <= addDays(T, 14));
    const due = dueFor('plant', p.id);
    const bed = beds.find((b) => b.id === p.bedId);
    const hay = fold([p.name, p.cultivar, p.latin, bed?.name].join(' '));
    let sub;
    if (showBloom) sub = html`<span class="row__sub">${f.state === 'waiting' ? '' : 'In bloom. '}${bloomLine(f, T)}</span>`;
    else if (p.latin && fold(p.latin) !== fold(p.name)) sub = html`<span class="row__sub latin ui1-latin">${p.latin}</span>`;
    else sub = '';
    const care = due.length ? html`<span class="row__meta${due[0].kind === 'water' ? ' is-water' : ''}">${icon(due[0].kind === 'feed' ? 'feed' : due[0].kind === 'water' ? 'drop' : 'sprout', { size: 'sm' })}<span>${due.map((r) => (r.kind === 'other' ? r.label || 'Job' : KIND[r.kind].verb)).join(', ')}</span>${due.some((r) => r.nextDue < T) ? html`<span class="is-overdue">${relativeDue(due.map((r) => r.nextDue).sort()[0], T)}</span>` : html`<span>today</span>`}</span>` : '';
    return html`<li data-hay="${hay}"><a class="row row--link" href="#plant/${p.id}">${thumbHtml(thumbs.get(p.id), p)}<span class="row__main"><span class="row__title">${plantName(p)}</span>${sub}${care}</span></a></li>`;
  };

  const bedTags = (bed) => reminders.filter((r) => r.target?.type === 'bed' && r.target.id === bed.id).map((r) => {
    const sub = r.active === false ? html`Paused`
      : store.isDue(r, T) ? (r.nextDue < T ? html`<span class="is-overdue">${relativeDue(r.nextDue, T)}</span>` : html`Due today`)
        : r.snoozedUntil && r.snoozedUntil > T ? html`Snoozed to <span class="date">${nearDate(r.snoozedUntil, T)}</span>`
          : html`Next <span class="date">${nearDate(r.nextDue, T)}</span>`;
    return html`<button type="button" class="tag${r.active === false ? ' is-paused' : ''}" data-rem="${r.id}" aria-label="${bed.name}: ${reminderTitle(r)}. Edit reminder"><span><span class="tag__title${r.kind === 'water' ? ' is-water' : ''}">${reminderTitle(r)}</span><span class="tag__sub">${sub}</span></span></button>`;
  });

  const bedCount = groups.filter((g) => g.bed && g.plants.length).length;
  root.innerHTML = html`
    <p class="lede">${plants.length} plant${plants.length === 1 ? '' : 's'}${bedCount ? ` in ${bedCount} bed${bedCount === 1 ? '' : 's'}` : ''}.</p>
    ${plants.length >= SEARCH_FROM ? html`
      <div class="ui1-search" role="search">
        ${icon('search', { cls: 'ui1-search__icon' })}
        <label class="sr-only" for="ui1-q">Find a plant</label>
        <input class="input ui1-search__input" id="ui1-q" type="search" placeholder="Find a plant" autocomplete="off" enterkeyhint="search" value="${query}">
        <button type="button" class="btn btn--icon btn--plain ui1-search__clear" data-act="clear" aria-label="Clear search" ${query ? '' : raw('hidden')}>${icon('close', { size: 'md' })}</button>
      </div>` : ''}
    ${groups.map(({ bed, plants: ps }) => {
      if (!bed && !ps.length) return '';
      const tags = bed ? bedTags(bed) : [];
      return html`<section class="ui1-bed" data-group>
        <div class="ui1-bed__head">
          <h2 class="group-title">${bed ? bed.name : 'No bed'}</h2>
          <span class="count ui1-bed__count" aria-label="${ps.length} plants">${ps.length}</span>
          ${bed ? html`<button type="button" class="btn btn--plain ui1-bed__care" data-bed-care="${bed.id}" aria-label="Add a care reminder for all of ${bed.name}">${icon('can', { size: 'md' })}<span>Bed care</span></button>` : ''}
        </div>
        ${ps.length ? html`<ul class="label rows">${ps.map(plantRow)}</ul>`
          : html`<div class="label label--pad ui1-bed__empty"><p>Nothing planted here yet.</p><button type="button" class="btn btn--quiet" data-add-to="${bed.id}">${icon('plus', { size: 'md' })}Add a plant here</button></div>`}
        ${tags.length ? html`<div class="tags ui1-bed__tags">${tags}</div>` : ''}
      </section>`;
    })}
    <div class="label label--pad ui1-nomatch" data-nomatch hidden><p>No plant matches “<span data-q></span>”.</p><button type="button" class="btn btn--quiet" data-act="clear">Clear search</button></div>`;

  /* ---- search filters in place, so the keyboard stays up ---- */
  const input = root.querySelector('#ui1-q');
  const apply = () => {
    const q = fold(query.trim());
    let shown = 0;
    for (const li of root.querySelectorAll('li[data-hay]')) {
      const hit = !q || li.dataset.hay.includes(q);
      li.hidden = !hit;
      if (hit) shown++;
    }
    for (const g of root.querySelectorAll('[data-group]')) {
      const rows = g.querySelectorAll('li[data-hay]');
      g.hidden = !!q && (!rows.length || [...rows].every((li) => li.hidden));
    }
    const none = root.querySelector('[data-nomatch]');
    none.hidden = !q || shown > 0;
    none.querySelector('[data-q]').textContent = query.trim();
    const clear = root.querySelector('.ui1-search__clear');
    if (clear) clear.hidden = !query;
  };
  if (input) {
    input.addEventListener('input', () => { query = input.value; apply(); });
    apply();
  }

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    if (b.dataset.act === 'clear') { query = ''; if (input) { input.value = ''; input.focus(); } apply(); return; }
    if (b.dataset.bedCare) {
      const bed = beds.find((x) => x.id === b.dataset.bedCare);
      editReminder({ target: { type: 'bed', id: bed.id }, name: bed.name });
      return;
    }
    if (b.dataset.rem) {
      const r = reminders.find((x) => x.id === b.dataset.rem);
      const bed = beds.find((x) => x.id === r?.target?.id);
      if (r) editReminder({ reminder: r, name: bed ? bed.name : '' });
      return;
    }
    if (b.dataset.addTo) { const p = await editPlant(null, { bedId: b.dataset.addTo }); if (p) navigate(`#plant/${p.id}`); }
  });

  return {
    title: 'Plants',
    fab: { label: 'Add plant', icon: 'plus', onClick: addFlow },
    unmount() { bag.revoke(); },
  };
}

async function addFlow() {
  const p = await editPlant(null);
  if (p) navigate(`#plant/${p.id}`);
}
