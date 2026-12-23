// Garden Journal — shell: hash router, nav, FAB, header, Back, theme (lead). Guide: FOUNDATION.md.
//
// Routes:  #today  #plants  #plant/<id>  #bloom  #prints  #settings  #photo/<id>  #catalog[/<bedId>]
// A screen module (js/screens/<name>.js) exports:
//   export async function render(root, params) { root.innerHTML = html`…`; return { title, fab, … }; }

import { icon, html, raw, emptyState, sheetOpen, closeSheet, today } from './ui.js';
import * as bridge from './bridge.js';
import * as store from './store.js';

const ROUTES = {
  today: { tab: 'today', root: true, title: 'Today' },
  plants: { tab: 'plants', root: true, title: 'Plants' },
  plant: { tab: 'plants', title: 'Plant' },
  bloom: { tab: 'bloom', root: true, title: 'Bloom' },
  prints: { tab: 'prints', root: true, title: 'Print picks' },
  settings: { tab: null, title: 'Settings' },
  photos: { tab: 'plants', title: 'Photos' },
  catalog: { tab: 'plants', title: 'Pick a plant' },
  photo: { tab: undefined, title: 'Photo' }, // undefined = keep whichever tab was selected
};
const HOME = '#today';

const $ = (id) => document.getElementById(id);
let current = null;       // { hash, name, params, unmount }
let renderToken = 0;
let depth = 0;            // how many in-app steps Back can undo
let renderedDay = '';
const scrollMemo = new Map();

/* ------------------------------------------------------------------ routing */

/** "#plant/abc?tab=care" → { name:'plant', params:{ id:'abc', query:{tab:'care'}, route:'plant', hash } } */
export function parseHash(hash) {
  const h = String(hash || '').replace(/^#\/?/, '');
  const [path, qs = ''] = h.split('?');
  const [rawName, ...rest] = path.split('/');
  const name = ROUTES[rawName] ? rawName : 'today';
  let id = rest.join('/');
  try { id = decodeURIComponent(id); } catch { /* keep as typed */ }
  const query = {};
  for (const [k, v] of new URLSearchParams(qs)) query[k] = v;
  return { name, params: { id: id || null, query, route: name, hash: `#${h}` } };
}

/**
 * Go to a screen. navigate('#plant/' + id) pushes (Back returns here); navigate('#bloom', { replace:true }) swaps.
 * Plain <a href="#plant/ID"> links work too and are the preferred way to link rows.
 */
export function navigate(hash, { replace = false } = {}) {
  if (!hash.startsWith('#')) hash = `#${hash}`;
  if (replace) {
    history.replaceState({ i: depth }, '', hash);
    route(false);
  } else if (location.hash === hash) {
    rerender();
  } else {
    location.hash = hash; // fires hashchange → route()
  }
}

/** In-app Back: closes a sheet, else steps back, else goes to Today. Returns false when there is nothing left (the app may close). */
export function goBack() {
  if (sheetOpen()) { closeSheet(); return true; }
  // a screen can take Back first (leave a selection mode); its onBack() returns true when it did
  if (current && typeof current.onBack === 'function') { try { if (current.onBack()) return true; } catch (e) { console.warn(e); } }
  if (depth > 0) { history.back(); return true; }
  if (parseHash(location.hash).name !== 'today') { navigate(HOME, { replace: true }); return true; }
  return false;
}
window.GardenBack = goBack; // called by the Android shell on system Back

function onHashChange() {
  if (sheetOpen()) closeSheet();
  const st = history.state;
  const traversal = !!st && typeof st.i === 'number';
  if (traversal) depth = st.i;
  else { depth += 1; history.replaceState({ i: depth }, '', location.hash); }
  route(traversal);
}

async function route(restoreScroll) {
  const view = $('view');
  if (current) scrollMemo.set(current.hash, view.scrollTop);
  const { name, params } = parseHash(location.hash || HOME);
  await show(name, params, { scrollTop: restoreScroll ? scrollMemo.get(params.hash) || 0 : 0, focus: true });
}

/** Re-run the current screen's render (keeps scroll). Happens by itself after every store `change`. */
export function rerender() {
  if (!current) return Promise.resolve();
  // Render whatever the hash says now: if a navigation is still loading, this must not put the old screen back.
  const { name, params } = parseHash(location.hash || HOME);
  const same = name === current.name && params.hash === current.hash;
  return show(name, params, { scrollTop: same ? $('view').scrollTop : 0, focus: false });
}

async function show(name, params, { scrollTop = 0, focus = false } = {}) {
  const token = ++renderToken;
  const def = ROUTES[name];
  const root = document.createElement('div');
  root.className = `view view--${name}${focus ? ' view--enter' : ''}`;   // turned to, not re-rendered: settles in (base.css)
  let result = {};
  let mod = null;
  try {
    mod = await import(`./screens/${name}.js`);
  } catch (e) {
    console.warn(`Screen "${name}" is not available yet`, e);
    root.innerHTML = emptyState({ title: 'This page is still being built.', text: 'The rest of the journal works as usual.' });
  }
  if (mod) {
    try {
      result = (await mod.render(root, params)) || {};
    } catch (e) {
      console.error(`Screen "${name}" failed to render`, e);
      root.innerHTML = html`${emptyState({
        title: 'This page could not be shown.',
        text: 'Your garden data is safe. Try again, or go back to Today.',
        actions: raw('<button type="button" class="btn btn--primary" data-retry>Try again</button><a class="btn btn--secondary" href="#today">Today</a>'),
      })}`;
      root.querySelector('[data-retry]').addEventListener('click', () => rerender());
      result = {};
    }
  }
  if (token !== renderToken) return; // a newer navigation won

  if (current && typeof current.unmount === 'function') { try { current.unmount(); } catch (e) { console.warn(e); } }
  const view = $('view');
  const keep = !focus && sameScreen(name, params) ? focusKey(view) : null; // a re-render must not drop keyboard focus
  view.replaceChildren(root);
  view.scrollTop = scrollTop;
  current = { hash: params.hash, name, params, unmount: result.unmount, onBack: result.onBack };
  renderedDay = today();

  applyChrome(name, def, result);
  if (typeof result.mounted === 'function') { try { result.mounted(root); } catch (e) { console.error(e); } }
  if (focus && !sheetOpen()) view.focus({ preventScroll: true });
  else if (keep && !sheetOpen()) refocus(root, keep);
}

function sameScreen(name, params) { return !!current && current.name === name && current.hash === params.hash; }
/** A selector that finds "the same" control in the next render: its id, or its data-* attributes. */
function focusKey(view) {
  const a = document.activeElement;
  if (!a || a === view || !view.contains(a)) return null;
  if (a.id) return { sel: `#${CSS.escape(a.id)}`, caret: a.selectionStart ?? null };
  const data = [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
  return data ? { sel: a.tagName.toLowerCase() + data, caret: null } : null;
}
function refocus(root, { sel, caret }) {
  let el = null;
  try { el = root.querySelector(sel); } catch { return; }
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  if (caret != null && typeof el.setSelectionRange === 'function') { try { el.setSelectionRange(caret, caret); } catch { /* not a text field */ } }
}

/* ------------------------------------------------------------------ header, nav, FAB */

function applyChrome(name, def, r) {
  const app = $('app');
  const title = r.title || def.title;
  document.title = `${title} · Garden Journal`;

  // header
  const showHeader = r.header !== false;
  $('header').hidden = !showHeader;
  app.classList.toggle('no-header', !showHeader);
  $('title').textContent = title;
  $('back').hidden = !(r.back ?? !def.root);
  $('settings-link').hidden = !(def.root && r.settings !== false);
  const slot = $('header-actions');
  slot.replaceChildren();
  if (r.actions instanceof Node) slot.append(r.actions);
  else if (r.actions) slot.innerHTML = String(r.actions);
  $('header').classList.toggle('has-actions', slot.childNodes.length > 0);
  $('header').classList.toggle('has-settings', !$('settings-link').hidden);

  // nav selection (shape + weight + colour; aria-current for screen readers)
  if (def.tab !== undefined) {
    for (const a of document.querySelectorAll('#nav .nav__item')) {
      if (a.dataset.tab === def.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }

  // FAB
  const fabSlot = $('fab-slot');
  fabSlot.replaceChildren();
  const fab = r.fab;
  app.classList.toggle('has-fab', !!fab);
  if (fab) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fab';
    b.innerHTML = html`${fab.icon ? icon(fab.icon) : ''}<span>${fab.label}</span>`;
    if (typeof fab.onClick === 'function') b.addEventListener('click', (e) => fab.onClick(e));
    fabSlot.append(b);
  }
}

function wireChrome() {
  $('back').addEventListener('click', () => goBack());
  // Bottom-nav tabs swap in place instead of piling up history: Back from a tab goes to Today, then out.
  $('nav').addEventListener('click', (e) => {
    const a = e.target.closest('a.nav__item');
    if (!a || e.defaultPrevented) return;
    e.preventDefault();
    const hash = a.getAttribute('href');
    if (location.hash === hash) { $('view').scrollTo({ top: 0, behavior: 'smooth' }); return; }
    scrollMemo.delete(hash);
    navigate(hash, { replace: true });
  });
}

/* ------------------------------------------------------------------ theme */

function applyTheme() {
  const night = !!bridge.isNight();
  const was = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = night ? 'dark' : 'light';
  bridge.setBars(night);
  return was !== undefined && was !== (night ? 'dark' : 'light');
}

/* ------------------------------------------------------------------ boot */

/**
 * Camera photos Android kept while it had closed the app: ask which plant they belong to. One ask at a time (they
 * stay waiting until added or discarded, so two at once would offer the same photos twice); a photo that arrives
 * during an ask is offered right after it.
 */
let adopting = null, adoptAgain = false;
function adoptRecovered() {
  if (adopting) { adoptAgain = true; return adopting; }
  adopting = (async () => {
    do {
      adoptAgain = false;
      try {
        if (typeof bridge.recoveredPhotos !== 'function') return;
        const files = await bridge.recoveredPhotos();
        if (!files || !files.length) continue;
        const photos = await import('./screens/photos.js');
        await photos.adoptRecovered(files);
      } catch (e) { console.warn('recovered photos', e); }
    } while (adoptAgain);
  })().finally(() => { adopting = null; });
  return adopting;
}

let rerenderQueued = false;
function queueRerender() {
  if (rerenderQueued) return;
  rerenderQueued = true;
  requestAnimationFrame(() => { rerenderQueued = false; rerender(); });
}

function boot() {
  applyTheme();
  wireChrome();
  if (!location.hash) history.replaceState({ i: 0 }, '', HOME);
  else if (!history.state || typeof history.state.i !== 'number') history.replaceState({ i: 0 }, '', location.hash);
  else depth = history.state.i;

  window.addEventListener('hashchange', onHashChange);
  // store.js dispatches `change` on window after writes. Form controls also bubble a `change` up to window,
  // so only react when window itself is the target.
  window.addEventListener('change', (e) => { if (e.target === window) queueRerender(); });
  if (typeof matchMedia === 'function') {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (applyTheme()) queueRerender(); });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const themeChanged = applyTheme();
    bridge.scheduleReminders().catch((e) => console.warn(e));   // keep the 30-day window rolling
    // a new day: Today must not show yesterday; Settings shows whether notifications were just turned on
    if (themeChanged || renderedDay !== today() || (current && current.name === 'settings')) queueRerender();
  });

  // left open past midnight with no other event, Today must still turn the page
  setInterval(() => {
    if (document.visibilityState === 'visible' && renderedDay && renderedDay !== today()) queueRerender();
  }, 30000);

  window.__store = store; // used by the CI smoke test (tools/smoke.mjs)
  route(false).finally(() => { document.body.dataset.ready = '1'; adoptRecovered(); });
  window.addEventListener('garden:recovered', () => adoptRecovered()); // bridge.js fires it when the shell hands one over
  bridge.scheduleReminders().catch((e) => console.warn(e));
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}
