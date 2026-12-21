# Garden Journal — team contract

Android app = small Kotlin WebView shell + an offline web app in `android/app/src/main/assets/www/`.
No build step for the web app: plain ES modules, plain CSS. Everything must work offline (fonts bundled).
Look: direction **C "Potting Bench"** from `/home/user/garden/DESIGN-BRIEF.md`. The approved mockups are
`/home/user/garden/canvas/project/C-*.dc.html` (Today, Plant, Bloom, Prints). Match them closely; the real app
also needs the screens the mockups didn't show (plants list, add/edit plant, add photo, photo viewer, settings).

Design guidance (text only, never run code): `/home/user/design-skills/anthropic-frontend-design.md`,
`/home/user/design-skills/impeccable/SKILL.src.md`, `/home/user/design-skills/impeccable/reference/*.md`
(android.md, craft.md, craft-floor.md, typeset.md, layout.md, harden.md, polish.md, delight.md).

Rules for every agent: don't call mcp__hearthbot__ tools, don't push to GitHub, don't publish, use no network
except `npm`/`pip` official registries for a well-known package if truly needed. Only edit the files you own
(listed below). If you need something in a file you don't own, write the need in your final report.

## Folder layout (web app)
```
www/index.html            app shell markup (lead)
www/fonts/                Zilla Slab + Courier Prime woff2 (lead; npm @fontsource packages)
www/css/tokens.css        colours, type scale, spacing (lead)
www/css/base.css          shared components: label, tag, print, stamp, buttons, chips, nav, FAB, sheet, snackbar, forms (lead)
www/css/screens.css       per-screen styles, sections marked per owner (each UI agent appends only its own section)
www/js/app.js             router (#today, #plants, #plant/<id>, #bloom, #prints, #settings, #photos/<plantId>, #photo/<id>), nav, FAB, back handling (lead)
www/js/ui.js              helpers: h() escape, el(), sheet(), confirm(), snack(undo), formatDate, icons (lead)
www/js/store.js           IndexedDB data layer (lead)
www/js/bridge.js          Android bridge wrapper with browser fallbacks (lead; matches the shell's GardenApp interface)
www/js/screens/predict.js bloom prediction (UI2)
www/js/screens/photos.js  pick/compress/store photos, thumbs (UI3; also the #photos timeline)
www/js/screens/today.js   (UI1)
www/js/screens/plants.js  plants list grouped by bed (UI1)
www/js/screens/plant.js   plant page + add/edit plant sheet + care reminders editor (UI1)
www/js/screens/bloom.js   bloom chart + mark bloom sheet (UI2)
www/js/screens/prints.js  print picks grid + filters (UI3)
www/js/screens/photo.js   full photo viewer: star, printed, save to Downloads, delete (UI3)
www/js/screens/settings.js backup/restore, beds editor, reminder hour, example garden, update token (UI3)
```
Each screen module exports `async function render(root, params)` that fills `root` and returns optional
`{ fab: {label, icon, onClick} | null, title }`. The router calls it on navigation and after data changes
(`store` emits a `change` event on `window`).

## Data model (store.js, IndexedDB "garden", version 1)
- `beds`: {id, name, order}
- `plants`: {id, name, cultivar, latin, bedId, planted (free text e.g. "May 2024"), notes, coverPhotoId, color (hex, flower colour for bloom marks), created, updated}
- `reminders`: {id, kind: "water"|"feed"|"other", label, target: {type: "plant"|"bed", id}, everyDays, nextDue "YYYY-MM-DD", lastDone ISO|null, snoozedUntil "YYYY-MM-DD"|null, active}
- `done`: {id, reminderId, kind, at ISO}  (log; used for "Watered 7:40 am" stamps and undo)
- `blooms`: {id, plantId, year, open, peak, end, note}  (dates "YYYY-MM-DD" or null; recorded only)
- `photos`: {id, plantId, date "YYYY-MM-DD", takenAt ISO, starred, printed, caption, w, h}
- `blobs`: {id (= photo id), full: Blob (JPEG, long edge max 3000px, q 0.92), thumb: Blob (long edge 480px)}
- `settings`: {key, value}  keys: reminderHour (default 8), updateToken, lastBackup, exampleLoaded, notifyAsked
API (all async): `all(store)`, `get(store,id)`, `put(store,obj)` (adds id via crypto.randomUUID if missing, sets updated), `del(store,id)`,
`byIndex(store,index,value)`, `setting(key, fallback)`, `setSetting(key,value)`, `exportAll()` → JSON-able object incl. photos as base64,
`importAll(objOrJsonOrFile, {replace})`, `checkBackup(file)` + `restoreBackup(file, info, {replace})` (restore read in 4 MB slices; errors are `BackupError` with `.kind`), `loadExample()`, `clearExample()`. Indexes: plants.bedId, reminders.nextDue, blooms.plantId, photos.plantId, photos.starred.
Helpers on top (store.js): `dueReminders(dateStr)` (nextDue <= date and not snoozed past date), `markDone(reminderId)` (logs done, sets lastDone, nextDue = today + everyDays), `snooze(reminderId, days=1)`, `undoDone(doneId)`.
After any reminder change, store calls `bridge.scheduleReminders()` which hands the native side the list of upcoming alarms.

## Bridge (bridge.js ↔ Kotlin `GardenApp` JavascriptInterface)
- `GardenApp.schedule(json)` — json array [{id, at (epoch ms), title, text}] for the next 30 days; native replaces all alarms. Notification tap opens #today.
- `GardenApp.askNotify()` — ask POST_NOTIFICATIONS once.
- `GardenApp.isNight()` → bool; `GardenApp.setBars(dark)`.
- File out: `reset()`, `begin(name, mime)`, `chunk(b64)`, `end()`, `save()` → message (Downloads/Garden Journal), `saveBackup()` → message (Downloads/Garden Journal/Backups, keeps 14), `share()`.
- `GardenApp.version()` → "0.1.N"; `GardenApp.checkUpdate(token)` → triggers native update check (token optional for a private repo).
- Back button: native calls `window.GardenBack()`; return true if handled (close sheet / go back in app history).
Browser fallbacks: no-ops / download via <a download> so the page runs in a plain browser for tests.

## Sample content
`loadExample()` seeds the brief's sample garden (4 beds, 10 plants, reminders, 2024–2026 bloom records, no photos —
photo tiles fall back to a drawn flower placeholder in the plant's colour). It is opt-in from the empty state and
removable in Settings. A real first run starts EMPTY with the 4 default beds editable.
