// Pick a plant: a grid of plants that grow in zone 5b. A tap opens the Add plant sheet filled in from the list
// (name, Latin name, colour, care notes, watering and feeding). "Something else" opens it blank.
// Route: #catalog, or #catalog/<bedId> to add into a bed.

import { html, raw, icon, flowerArt } from '../ui.js';
import { CATALOG, SUN } from '../catalog.js';
import { editPlant } from './plant.js';
import { navigate } from '../app.js';

export const GROUPS = [
  ['perennial', 'Perennials'], ['shrub', 'Shrubs'], ['bulb', 'Bulbs'], ['annual', 'Annuals'],
  ['vegetable', 'Vegetables'], ['herb', 'Herbs'], ['fruit', 'Fruit'],
];
const GROUP_ONE = { perennial: 'Perennial', shrub: 'Shrub', bulb: 'Bulb', annual: 'Annual', vegetable: 'Vegetable', herb: 'Herb', fruit: 'Fruit' };
let group = '';  // kept between renders
let query = '';
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’']/g, '');

export async function render(root, params) {
  const bedId = params.id || null;
  const tile = (p) => {
    const hay = fold(`${p.name} ${p.latin} ${GROUP_ONE[p.group]}`);
    return html`<li data-hay="${hay}" data-group="${p.group}"><button type="button" class="cat-tile" data-pick="${p.id}">
      ${flowerArt(p.color, { cls: 'cat-tile__art' })}
      <span class="cat-tile__name">${p.name}</span>
      <span class="cat-tile__latin latin">${p.latin}</span>
      <span class="cat-tile__meta">${GROUP_ONE[p.group]}${p.tender ? ' · tender' : ''} · ${SUN[p.sun]}</span>
    </button></li>`;
  };

  root.innerHTML = html`
    <p class="lede">${CATALOG.length} plants that grow in zone 5b. Pick one and its page starts filled in. You can change anything after.</p>
    <div class="ui1-search cat-search" role="search">
      ${icon('search', { cls: 'ui1-search__icon' })}
      <label class="sr-only" for="cat-q">Find a plant</label>
      <input class="input ui1-search__input" id="cat-q" type="search" placeholder="Find a plant" autocomplete="off" enterkeyhint="search" value="${query}">
      <button type="button" class="btn btn--icon btn--plain ui1-search__clear" data-act="clear" aria-label="Clear search" ${query ? '' : raw('hidden')}>${icon('close', { size: 'md' })}</button>
    </div>
    <div class="chips cat-chips" role="group" aria-label="Kind of plant">
      <button type="button" class="chip" data-group-pick="" aria-pressed="${group ? 'false' : 'true'}">All</button>
      ${GROUPS.map(([g, label]) => html`<button type="button" class="chip" data-group-pick="${g}" aria-pressed="${group === g ? 'true' : 'false'}">${label}</button>`)}
    </div>
    <button type="button" class="btn btn--secondary cat-blank" data-act="blank">${icon('plus', { size: 'md' })}Something else, start blank</button>
    <ul class="cat-grid">${CATALOG.map(tile)}</ul>
    <div class="label label--pad ui1-nomatch" data-nomatch hidden><p>No plant in the list matches “<span data-q></span>”.</p><button type="button" class="btn btn--quiet" data-act="blank">Add it yourself</button></div>`;

  const input = root.querySelector('#cat-q');
  const apply = () => {
    const q = fold(query.trim());
    let shown = 0;
    for (const li of root.querySelectorAll('li[data-hay]')) {
      const hit = (!group || li.dataset.group === group) && (!q || li.dataset.hay.includes(q));
      li.hidden = !hit;
      if (hit) shown++;
    }
    for (const c of root.querySelectorAll('[data-group-pick]')) c.setAttribute('aria-pressed', c.dataset.groupPick === group ? 'true' : 'false');
    const none = root.querySelector('[data-nomatch]');
    none.hidden = shown > 0;
    none.querySelector('[data-q]').textContent = query.trim();
    root.querySelector('.ui1-search__clear').hidden = !query;
  };
  input.addEventListener('input', () => { query = input.value; apply(); });
  apply();

  let busy = false;
  const add = async (preset) => {
    if (busy) return;
    busy = true;
    try {
      const p = await editPlant(null, { bedId, preset });
      if (p) { query = ''; navigate(`#plant/${p.id}`, { replace: true }); }
    } finally { busy = false; }
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    if (b.dataset.act === 'clear') { query = ''; input.value = ''; input.focus(); apply(); return; }
    if (b.dataset.act === 'blank') { add(null); return; }
    if (b.dataset.groupPick !== undefined) { group = b.dataset.groupPick; apply(); return; }
    if (b.dataset.pick) add(CATALOG.find((p) => p.id === b.dataset.pick) || null);
  });

  return { title: 'Pick a plant', settings: false, back: true, fab: null };
}
