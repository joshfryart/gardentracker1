# Foundation guide (for the three screen devs)

Lead-owned files: `index.html`, `css/tokens.css`, `css/base.css`, `js/app.js`, `js/ui.js`, `js/store.js`, `js/bridge.js`, `fonts/`.
You own your `js/screens/*.js` (plus `predict.js` / `photos.js`) and your marked section of `css/screens.css`.
If you need a change in a lead file, say so in your report; don't edit it.

## 1. Shape of a screen module

```js
// js/screens/today.js
import { html, icon, snack, today, longDate } from '../ui.js';
import * as store from '../store.js';

export async function render(root, params) {
  // params = { id, query, route, hash }   e.g. #plant/abc?tab=care → id 'abc', query {tab:'care'}
  const due = await store.dueReminders();            // 1. await all data first
  root.innerHTML = html`<p class="lede">…</p>`;      // 2. then write the DOM once
  root.addEventListener('click', onClick);           // 3. delegate events on root (it is thrown away on re-render)
  return {
    title: longDate(today()),                        // shell header h1 + document title
    fab: { label: 'Add photo', icon: 'camera', onClick() { … } },   // or null / omit for no FAB
    // optional:
    // header: false      hide the shell header and draw your own (plant page: lead photo with .lead__back / .lead__more)
    // actions: html`…`   extra controls in the header (string, html`` or Node)
    // back: true|false   override the back arrow (default: shown on plant, photo, settings)
    // settings: false    hide the Settings icon (default: shown on the four tabs)
    // mounted(root) {}   runs after root is in the document (measure, focus, scroll)
    // unmount() {}       runs before the next render replaces you (revoke object URLs here)
    // onBack() {}        Back asks you first; return true if you used it (see "Back" below)
  };
}
```

Rules that matter:
- `root` is a fresh, **detached** `<div class="view view--<route>">` each time. It is attached only after `render` resolves, so don't measure layout or call `document.getElementById` for your own nodes inside `render`; use `root.querySelector`, or `mounted()`.
- `render` runs again after every data change (store emits `change`) and when the day or theme changes. Scroll position is kept. Keep `render` idempotent; keep UI-only state (selected year, filter) in a module variable or in the hash query.
- Do not listen for `change` on `window` yourself for inputs: form controls bubble a native `change` there. The shell only reacts when `event.target === window`.
- Navigation: plain links `<a href="#plant/${id}">` (preferred), or `import { navigate, goBack, rerender } from '../app.js'`. `navigate('#photo/'+id)` pushes; `navigate('#prints', {replace:true})` swaps. Bottom-nav tabs replace rather than push. System Back → `goBack()`: closes a sheet, else steps back, else goes to Today, else lets the app close.
- **Back** (`goBack()`, the header and lead-photo arrows, Android's system Back) runs in this order: an open sheet closes; else the current screen's `onBack()` is called and, if it returns `true`, Back stops there; else history steps back; else the app goes to Today; else it lets Android close the app. Use `onBack` for a mode inside one screen that Back should leave before it leaves the screen, and nothing else:
  ```js
  onBack() {                       // Print picks: leave pick mode first
    if (!ui.picking) return false; // not in a mode: let Back carry on
    ui.picking = false; ui.picked.clear(); rerender();
    return true;
  }
  ```
  It must be synchronous, return `true` only when it changed something he can see, and never open a sheet or ask a question (a hook that throws is skipped). The hook is taken from the latest `render` result, so return it from every render while the mode is on. Sheets need nothing: Back already closes them.
- A screen turned to gets the class `view--enter` (a 160ms settle); a re-render does not, so nothing flickers after a data change. Don't add entrance animations of your own to rows or tiles: they would replay on every re-render. To play something once after an action, use the `fresh` pattern (`stamp(…, {fresh:true})`, `starFresh(id)`).
- A screen whose module is missing or throws shows a calm paper note; the rest of the app keeps running.
- Never put user text into HTML without `html```/`esc()`.

## 2. Tokens (`css/tokens.css`)

Use variables, never hex; the dark theme (`[data-theme=dark]`, set by the shell from `GardenApp.isNight()`) swaps them.

| Token | Use |
|---|---|
| `--kraft` | app ground. On it: only `--ink` text (any size) or `--indigo` (18px+, or bold 14px+) |
| `--paper` | label paper: every text-bearing surface |
| `--ink` / `--faded` | text / secondary text (faded on paper only) |
| `--indigo` | action, dates, selected, as text or border. `--indigo-fill` + `--on-indigo` for filled buttons |
| `--verdigris` | water, done (paper only) · `--rust` overdue, destructive (paper only) · `--gold` star only |
| `--rule` | hairline between rows · `--hole` punched holes · `--press` pressed wash · `--photo-ground` behind photos |
| `--edge` | the one shadow (hard 1px paper edge). No other shadows, no blur |
| type | `--t-title` 30/34 · `--t-plant` 28/32 · `--t-section` 20/24 · `--t-row` 18/22 · `--t-latin` · `--t-body` 16/24 · `--t-label` 14/18 · `--t-button` · `--t-stamp` (Courier Prime 700 14/16) · `--t-count`; use as `font:var(--t-row)` |
| space | `--s1` 4 · `--s2` 8 · `--s3` 12 · `--s4` 16 · `--s5` 20 · `--s6` 24 · `--s8` 32 · `--margin` 16 · `--gap` 12 (kraft between paper pieces) |
| shape | `--r-paper` 2px · `--r-btn` 6px · `--r-stamp` 3px · `--target` 48px |

Nothing below 13px. Courier Prime (`--mono`) is for dates, counts and intervals only. Use `min-height`, never `height`, on anything holding text (1.3x font scale must wrap, not clip).

## 3. Components (`css/base.css`)

**Paper**
- `.label` a piece of cut paper (paper ground, 2px corners, edge shadow). `.label--pad` adds 12/14 padding.
- `.stack` column of paper pieces with 12px of kraft between. `.cluster` wrapping row, 8px gaps. `.grow` takes the free space.
- `.tilt-l` (-0.6°) / `.tilt-r` (0.5°): static notes and photos only. Never tilt list rows or anything tappable in a list.

**Type helpers** `.title` `.plant-name` `.section` (h2, margin 14/8) `.group-title` (bed name over its rows) `.latin` `.lede` (summary line under the title, on kraft) `.meta` (14px faded, paper only) `.date` (inline stamped date, indigo Courier) `.date--ink` (same in text colour, e.g. "planted May 2024") `.count` · tones `.is-water` `.is-done` `.is-overdue` (always with words).

**Rows: one list on one label** (don't box each row)
```html
<ul class="label rows">
  <li class="row">
    <div class="row__main">
      <div class="row__title">Hydrangea ‘Limelight’</div>
      <div class="row__meta is-water">${icon('drop',{size:'sm'})}<span>Water.</span><span class="is-overdue">1 day overdue</span></div>
      <div class="row__sub">Last <span class="date">Sat Jul 18</span></div>
    </div>
    <div class="row__actions">
      <button class="btn btn--icon btn--done" aria-label="Mark watered: Hydrangea">${icon('check')}</button>
      <button class="btn btn--icon btn--snooze" aria-label="Snooze to tomorrow">${icon('snooze')}</button>
    </div>
  </li>
  <li><a class="row row--link" href="#plant/ID">${flowerArt(color,{cls:'thumb'})}<span class="row__main">…</span></a></li>
</ul>
```
`.row--link` is a whole-row link led by a 48px `.thumb` (use on `<img class="thumb">` too). Done state: replace the two buttons with `${stamp('Watered Jul 21', {fresh:true})}` and a `.row__meta.is-done` line "Watered 7:40 am" with a check icon.

**Reminder tag** (punched hole is drawn for you)
```html
<div class="tags">
  <button class="tag"><span><span class="tag__title is-water">Water every 4 days</span><span class="tag__sub">Next <span class="date">Thu Jul 23</span></span></span></button>
</div>
```
`.tag--wide` = full-width slip at body size ("Opening next" on Today). `.tag.is-paused` = inactive reminder (dashed outline). `.hole` is the bare 8px hole if you need one elsewhere.

**Stamp** `stamp('Watered Jul 21')` → indigo box, Courier Prime, rotated 3°. Options `{left:true}` (-4°), `{onPhoto:true}` (paper ground; the "Printed" stamp), `{fresh:true}` (plays the press once; use only right after the action).

**Print** (photo with paper border)
```html
<div class="print-grid">                     <!-- 3 columns -->
  <div class="print-tile">
    <a class="print print--captioned" href="#photo/ID">
      <span class="print__photo"><img class="print__img" src="…" alt="">${printed ? stamp('Printed',{left:true,onPhoto:true}) : ''}</span>
      <span class="print__name">Bee balm</span><span class="date">Jul 19</span>
    </a>
    ${starButton(true, {label:'Bee balm, Jul 19', id: photo.id})}
  </div>
</div>
```
`.print__img` is 100:114 portrait, cover-cropped; use `flowerArt(plant.color,{cls:'print__img'})` when there is no photo. `.print-strip` = horizontal scrolling timeline (bleeds to the screen edges) of `.print.print--strip` (112px wide). Lead photo:
```html
<div class="lead">
  <div class="print print--lead tilt-l"><img class="print__img" …></div>   <!-- 152:100 landscape -->
  <span class="tape tape--l"></span><span class="tape tape--r"></span>
  <button class="btn btn--icon btn--float lead__back" aria-label="Back">${icon('back')}</button>
  <button class="btn btn--icon btn--float lead__more" aria-label="More options">${icon('more')}</button>
  ${starButton(photo.starred, {large:true, id: photo.id})}
</div>
```

**Star** `starButton(on, {label, id, large})` → `<button class="star" data-star="ID" aria-pressed>`, 48px hit area. On = gold foil tilted 8°; off = dashed outline, upright. You handle the click (delegate on `[data-star]`), write the photo, and `snack('Starred for printing.', {undo})`; `photos.js` `starClick` does all of that, and calls `starFresh(id)` so the sticker presses on once in the next render.

**Buttons** (all 48px min) `.btn` + one of `--primary` (indigo fill) · `--secondary` (paper, faded border) · `--water` (verdigris outline; "Watered") · `--danger` (rust outline) · `--quiet` (indigo text button, paper only) · `--plain` (bare, for icon buttons on kraft). Square icon buttons: `.btn.btn--icon` + `--done` / `--snooze` / `--float` / `--plain`, always with `aria-label`. `.btn--block` full width. Button text names the action; no arrows, no exclamation marks.

**Chips** `<button class="chip" aria-pressed="true">${icon('check',{size:'md'})}All <b>9</b></button>`; selected = indigo fill + weight (+ check icon for filters). `.chip--year` = Courier year switch. Wrap in `.chips`. In forms use `.choices`: `<label><input type="radio" name="kind" value="water"><span class="chip">Water</span></label>`.

**Bloom strip** `bloomStrip(weeks, {color, ring, label, step, height, r})` → SVG of weekly punched circles. States: `'off'` hole, `'on'` in bloom, `'peak'` larger, `'pred'` dashed + pale, `'pred-peak'`; `ring: i` adds the dashed "peak expected" ring. `stripLegend()` gives the 3-mark legend; leave out a mark the chart does not draw with `stripLegend({ predicted: false })` (a past year) or `{ peak: false }`. For your own chart SVG (UI2), reuse the classes inside an `<svg class="strip" style="--c:FILL;--cs:STROKE">`: `.off .on .pred .ring .edge .line .line--pred`, and get FILL/STROKE from `markColors(plant.color)` (it darkens pale colours such as white phlox to an edge that shows on paper, in both themes).

**Forms** (inside sheets or on a label)
```html
<label class="field"><span class="field__label">Name</span><input class="input" name="name" autocomplete="off"></label>
<div class="field-row"> …two .field side by side… </div>
<label class="field"><span class="field__label">Bed</span><select class="input" name="bedId">…</select><span class="field__hint">…</span></label>
<label class="check"><input type="checkbox" name="active" checked>Remind me</label>
<div class="swatches"><label class="swatch"><input type="radio" name="color" value="#D0202E" aria-label="Scarlet"><span style="--c:#D0202E"></span></label>…</div>
```
Inputs are 16px, 48px tall; `textarea.input` grows. Errors: `<span class="field__error">` (rust, with words) and `aria-invalid="true"` on the input.

**Photos while they load** a real `<img class="print__img">` or `<img class="thumb">` shows blank print paper (`--rule`) until it decodes; the green `--photo-ground` is only for the drawn `flowerArt` placeholder. The one-photo page lays the full picture over its thumb (`style="background-image:url(thumb)"`), so there is something to see at once.

**Stamped text** `.date`, `.stamp` and `.count` pull their words together (`word-spacing`), because Courier's space is a whole character wide. Put new Courier text in one of those classes instead of setting `font-family:var(--mono)` by hand.

**Empty state** (a blank tag, punched at the top) `emptyState({title:'No picks yet.', text:'Star a photo on any plant page.', actions: html`<a class="btn btn--primary" href="#plants">Go to plants</a>`})`.

**Shell pieces you don't build:** bottom nav, FAB (from `render`'s return), header, sheet and snackbar layers. The view already has 16px side margins and leaves room under the last row for the FAB.

## 4. `ui.js`

| Function | What it does |
|---|---|
| `html\`…\`` | escapes every `${}`; nested `html`, `raw()`, `icon()` etc. pass through; arrays join; null/false → nothing. Assign with `root.innerHTML = html\`…\`` |
| `esc(s)` (alias `h`) · `raw(s)` | escape text · mark trusted HTML (never user text) |
| `el(tag, attrs, ...children)` | small DOM builder; `onclick` etc. become listeners |
| `icon(name, {size:'sm'|'md', label})` | 24px stroke SVG (16 / 20). Names: `drop can feed sprout bud flower mark camera image star check snooze clock back more plus close chevron settings calendar strip print printer trash edit download upload share bell search bed` |
| `today()` | local "YYYY-MM-DD" (never use `toISOString().slice(0,10)`: that is UTC) |
| `addDays(d, n)` · `daysBetween(a, b)` · `parseDate(d)` · `ymd(Date)` | date maths on "YYYY-MM-DD" |
| `shortDate(d)` "Jul 21" · `dayDate(d)` "Fri Jul 24" · `longDate(d)` "Tuesday, July 21" · `shortDateYear(d)` "Jul 21, 2025" · `timeOfDay(iso)` "7:40 am" · `hourLabel(8)` "8 am" · `formatDate(d, 'short'|'day'|'long'|'year'|'time')` | |
| `relativeDue(due, from?)` | "1 day overdue" / "Due today" / "Tomorrow" / "In 4 days" |
| `relativePast(d, from?)` | "today" / "yesterday" / "3 days ago" |
| `plantName(p)` | "Bee balm ‘Jacob Cline’" (curly single quotes) |
| `KIND[kind]` | `{verb:'Water', done:'Watered', todo, icon:'drop'}` for water / feed / other |
| `reminderTitle(r)` · `intervalText(n)` · `doneWord(r)` · `careSummary(list)` | "Water every 4 days" · "monthly" · "Watered" · "3 to water, 1 to feed" |
| `sheet({title, body, actions, onOpen})` | bottom sheet; resolves `null` (dismissed) or `{action, data, form}`; see below |
| `confirmSheet({title, text, confirmLabel, danger})` (alias `confirm`) | resolves `true` / `false` |
| `menuSheet({title, items:[{label, icon, value, danger}]})` | overflow menu; resolves value or `null` |
| `snack(text, {undo})` | snackbar above the nav; `undo` is a function |
| `sheetOpen()` · `closeSheet()` | used by Back handling |
| `starFresh(id)` | the star for that photo presses on once in the next render (call right after starring) |
| `starButton` · `stamp` · `bloomStrip` · `stripLegend` · `flowerArt` · `emptyState` · `markColors` · `contrast` · `isDark` | component builders described above |

```js
const res = await sheet({
  title: 'Add plant',
  body: html`<label class="field"><span class="field__label">Name</span><input class="input" name="name" autofocus></label>`,
  actions: [
    { label: 'Cancel', value: null },
    { label: 'Save', value: 'save', kind: 'primary', validate: (data) => data.name.trim() ? '' : 'Give the plant a name.' },
  ],
  onOpen(bodyEl, close) { /* wire dynamic bits; close({action:'x'}) closes early */ },
});
if (res?.action === 'save') await store.put('plants', { name: res.data.name.trim(), bedId });
```
`data` holds every named field (checkbox → boolean, radio → value, same name twice → array). The primary action is also triggered by Enter. `validate` may be async and returns an error message to keep the sheet open. Destructive things: `confirmSheet({…, danger:true})` first, or do it and offer `snack(…, {undo})`.

## 5. `store.js` (IndexedDB "garden" v1)

Records are as in TEAM.md. All functions are async. Every write emits one coalesced `change` on `window`, which re-renders the current screen: after a write you don't repaint by hand.

| Function | Notes |
|---|---|
| `all(store)` | beds sorted by `order`, plants by name, photos newest first |
| `get(store, id)` · `put(store, obj)` · `del(store, id)` | `put` adds `id`, `created`, `updated` and resolves the stored record |
| `byIndex(store, index, value)` | `('plants','bedId',id)` `('blooms','plantId',id)` `('photos','plantId',id)` `('photos','starred',true)` `('reminders','nextDue',date)` |
| `setting(key, fallback)` · `setSetting(key, value)` | keys: `reminderHour` (8), `updateToken`, `lastBackup`, `exampleLoaded` |
| `batch(async () => {…})` | several writes, one `change` |
| `dueReminders(date = today())` | active, `nextDue <= date`, not snoozed past it; most overdue first |
| `isDue(r, date)` | same test for one reminder (sync) |
| `markDone(reminderId)` | logs to `done`, sets `lastDone`, `nextDue = today + everyDays`; resolves the done record |
| `undoDone(doneId)` | removes the log entry and restores the reminder's dates |
| `snooze(reminderId, days = 1)` | sets `snoozedUntil`; resolves the reminder as it was (undo with `put('reminders', before)`) |
| `doneOn(date = today())` | done-log entries of that local day, newest first (for "Watered 7:40 am") |
| `remindersFor('plant'|'bed', id)` · `newReminder({kind, target, everyDays, nextDue})` | |
| `deletePlant(id)` · `deletePhoto(id)` · `deleteBed(id, moveToBedId)` | cascading deletes; use these, not `del`, for those three |
| `exportAll({photos})` · `exportChunks()` · `importAll(objOrJsonOrFile, {replace})` · `checkBackup(file, {onProgress})` · `restoreBackup(file, info, {replace, onProgress})` | backup and restore; restore reads a File in slices (pass 1 checks and counts, pass 2 writes, all or nothing); errors are `BackupError` with `.kind` (foreign, damaged, newer, photo, read, changed) |
| `loadExample()` · `clearExample()` | sample garden in / out (setting `exampleLoaded`) |

```js
const done = await store.markDone(r.id);
snack(`${doneWord(r)}.`, { undo: () => store.undoDone(done.id) });

const photo = await store.put('photos', { plantId, date: today(), takenAt: new Date().toISOString(), starred: false, printed: false, caption: '', w, h });
await store.put('blobs', { id: photo.id, full: fullBlob, thumb: thumbBlob });
```
Things to know:
- `photos.starred` stays a boolean for you; `put` mirrors it into a hidden `starKey` so the index works. Always write photos through `put('photos', …)`.
- Example records carry `example: true`; don't strip it when you edit one (spread the record: `put('plants', {...plant, notes})`).
- `done` rows carry a `prev` field used by `undoDone`.
- The example garden is anchored to the real date: bloom records for this year and the two before, and this year only up to today (so in July the bee balm has opened but not peaked; in winter the whole year is recorded). Reminder dates are relative to the day it is loaded: 3 to water and 1 to feed due, one of them a day overdue.
- Reminders, plants, beds or `reminderHour` changing reschedules the notifications by itself.

## 6. `bridge.js`

| Function | Notes |
|---|---|
| `isNative()` | true inside the Android shell |
| `scheduleReminders()` | already called by store and on app resume; you rarely need it |
| `scheduledAlarms()` | the last list handed to Android: `[{id, at, title, text}]`, one per day (for a "next reminder" line in Settings) |
| `askNotify()` | ask for notification permission; call when he first adds a reminder |
| `saveFile(name, mime, blob)` | to Downloads/Garden Journal; resolves the message to show in a `snack` |
| `shareFile(name, mime, blob)` | Android share sheet |
| `writeFiles([{name, mime, data}], 'save'|'share')` | several files as one batch (one share sheet for all the picked prints) |
| `backupName()` | `garden-journal-backup-YYYY-MM-DD.json`, the one name for backup files |
| `saveBackup({photos})` | streams a full backup to Downloads/Garden Journal/Backups, sets `lastBackup`, resolves the message |
| `version()` · `checkUpdate(token)` | "0.1.N" ("dev" in a browser) · native update check |
| `isNight()` · `setBars(dark)` | used by the shell |

In a plain browser the file functions download instead, and the rest are no-ops, so every screen can be tested in Chrome from a local static server (ES modules don't load from `file://`).

## 7. House rules (from the brief; reviewers will check)

- One loud thing per screen: the stamp or the strip. Everything else stays quiet. Flower colour leads.
- Text on kraft is soil ink or (large/bold) indigo only. Verdigris, rust and faded ink live on paper.
- Meaning never by colour alone: overdue says so in words, done has a check and words, predicted is dashed, starred is filled.
- 48px targets, 8px apart; real `<button>` / `<a>`; `aria-label` on every icon-only button; `aria-pressed` on toggles.
- Sentence case, his voice, no exclamation marks: "Watered", "Mark peak", "Snooze to tomorrow"; confirmations reuse the word ("Watered 7:40 am").
- No emoji or unicode glyph icons, no gradients, no blur, no soft shadows, no cards in cards, no all-caps labels.
