// Garden Journal — Settings (UI3): backup and restore, beds, reminder hour, example garden, app version and updates.
//
// Update check contract (MainActivity.tell → window.GardenUpdate(state, text)): state is 'available' | 'current' |
// 'error', text is ready to show. Defined here on load; it fills the status line under "Check for updates" when
// Settings is showing, otherwise it shows a snackbar (the shell falls back to a toast only if this is missing).

import { html, icon, snack, today, shortDate, shortDateYear, timeOfDay, hourLabel, dayDate, sheet, confirmSheet } from '../ui.js';
import * as store from '../store.js';
import * as bridge from '../bridge.js';
import { rerender } from '../app.js';

let lastUpdate = null;   // { state, text, at } from the most recent check
let checking = false;
let checkSeq = 0;        // which update check is running, so an older check's timeout cannot end a newer one
let busy = '';           // 'backup' | 'check' | 'restore' while one runs (survives the re-render its own writes cause)

window.GardenUpdate = function GardenUpdate(state, text) {
  checking = false;
  lastUpdate = { state: String(state || 'error'), text: String(text || ''), at: new Date().toISOString() };
  const box = document.querySelector('[data-update-status]');
  if (box) {
    showUpdate(box);
    const btn = document.querySelector('[data-act="update"]');
    if (btn) btn.disabled = false;
  } else if (lastUpdate.text) snack(lastUpdate.text, { duration: 6000 });
  return true;
};
function showUpdate(box) {
  if (!lastUpdate) { box.hidden = true; return; }
  box.hidden = false;
  box.className = `ui3-update is-${lastUpdate.state}`;
  box.replaceChildren();
  box.insertAdjacentHTML('beforeend', String(html`${icon(lastUpdate.state === 'error' ? 'close' : 'check', { size: 'md' })}<span>${lastUpdate.text}</span>`));
}

/* ------------------------------------------------------------------ helpers */

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function lastBackupText(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d)) return null;
  return { day: d.getFullYear() === new Date().getFullYear() ? shortDate(d) : shortDateYear(d), time: timeOfDay(d) };
}

async function readBackupFile() {
  const files = await new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    let done = false;
    const finish = (f) => { if (done) return; done = true; input.remove(); resolve(f); };
    input.addEventListener('change', () => finish(input.files ? Array.from(input.files) : []));
    input.addEventListener('cancel', () => finish([]));
    document.body.append(input);
    input.click();
  });
  return files[0] || null;
}

/* ------------------------------------------------------------------ actions */

async function backupNow(btn) {
  if (busy) return;
  busy = 'backup';
  btn.disabled = true;
  btn.lastChild.textContent = 'Backing up…';
  try {
    const msg = await bridge.writeFile(bridge.backupName(), 'application/json', store.exportChunks({ photos: true }), 'backup');
    if (/^could not/i.test(msg || '')) throw new Error(msg);
    await store.setSetting('lastBackup', new Date().toISOString());
    snack(msg || 'Backup saved.', { duration: 6000 });
  } catch (e) {
    snack(`Backup did not finish. ${(e && e.message) || ''} Your garden is unchanged.`.replace(/\s+/g, ' ').trim(), { duration: 8000 });
  } finally {
    busy = '';
    rerender();
  }
}

// What the person sees when a backup cannot be restored. Nothing has changed in any of these cases.
function restoreProblem(e, name) {
  switch (e && e.kind) {
    case 'foreign': return `${name} is not a Garden Journal backup. Pick a file named garden-journal-backup with a date.`;
    case 'damaged': return `${name} is damaged: it is cut short or was changed. Nothing was changed. Try an older backup.`;
    case 'newer': return `${name} comes from a newer version of Garden Journal. Update the app, then restore it. Nothing was changed.`;
    case 'photo': return `A photo in ${name} is damaged, so nothing was changed. Try an older backup.`;
    case 'read': return `${name} could not be read, so nothing was changed. Pick it again.`;
    case 'changed': return `${name} changed while it was being restored, so nothing was changed. Try again.`;
    case 'space': return 'The phone ran out of room for the photos, so nothing was changed. Free some space and try again.';
    default: return `Restore stopped: ${(e && e.message) || 'the file could not be read'}. Nothing was changed.`;
  }
}
// progress on the Restore button (and the snack while restoring), without a re-render
let progressText = '';
function showProgress(text) {
  progressText = text;
  const label = document.querySelector('[data-act="restore"] span');
  if (label) label.textContent = text;
  if (busy === 'restore') {
    const sn = document.querySelector('#snack-layer .snack__text');
    if (sn && /^Restoring/.test(sn.textContent)) sn.textContent = text;
  }
}
function throttled(fn, ms = 250) {
  let last = 0;
  return (p) => { const t = Date.now(); if (t - last >= ms || p.done >= p.total) { last = t; fn(p); } };
}

async function restore() {
  if (busy) return;
  const file = await readBackupFile();
  if (!file) return;
  // pass 1: read the whole file in pieces and check every record and photo before asking anything
  busy = 'check';
  const btns = [...document.querySelectorAll('[data-act="backup"],[data-act="restore"]')];
  btns.forEach((b) => { b.disabled = true; });
  showProgress('Checking backup…');
  let info;
  try {
    info = await store.checkBackup(file, {
      onProgress: throttled((p) => { if (p.total > 8e6) showProgress(`Checking backup… ${Math.floor((100 * p.done) / p.total)}%`); }),
    });
  } catch (e) {
    snack(restoreProblem(e, file.name), { duration: 8000 });
    return;
  } finally {
    busy = '';
    progressText = '';
    rerender();
  }
  const n = (k) => info.counts[k] || 0;
  const when = info.exported ? shortDateYear(info.exported) : 'an unknown date';
  const [plants, photos] = await Promise.all([store.all('plants'), store.all('photos')]);
  const ok = await confirmSheet({
    title: 'Replace the garden with this backup?',
    text: `The backup from ${when} has ${plural(n('plants'), 'plant')}, ${plural(n('photos'), 'photo')} and ${plural(n('blooms'), 'bloom record')}. `
      + `Everything in the journal now (${plural(plants.length, 'plant')}, ${plural(photos.length, 'photo')}) is replaced. Make a backup first if you might want it back.`,
    confirmLabel: 'Replace with backup',
    danger: true,
  });
  if (!ok) return;
  // pass 2: photos one at a time, then all the records at once
  busy = 'restore';
  rerender();
  snack('Restoring…', { duration: 600000 });
  try {
    const counts = await store.restoreBackup(file, info, {
      replace: true,
      onProgress: throttled((p) => { if (p.total > 1) showProgress(`Restoring… ${p.done} of ${p.total} photos`); }),
    });
    snack(`Restored ${plural(counts.plants || 0, 'plant')} and ${plural(counts.blobs || 0, 'photo')}.`, { duration: 6000 });
  } catch (e) {
    snack(restoreProblem(e, file.name), { duration: 10000 });
  } finally {
    busy = '';
    progressText = '';
    rerender();
  }
}

// Add a bed, or edit one (rename, with Delete bed at the bottom). Resolves { action: 'save', name } | { action: 'delete' } | null.
async function bedSheet({ title, name = '', label, canDelete = false }) {
  const beds = await store.all('beds');
  const res = await sheet({
    title,
    body: html`<label class="field"><span class="field__label">Bed name</span>
      <input class="input" name="name" value="${name}" maxlength="60" autocomplete="off" autocapitalize="sentences" autofocus placeholder="Herb pots"></label>`,
    actions: [
      canDelete ? { label: 'Delete bed', value: 'delete', kind: 'danger', icon: 'trash' } : { label: 'Cancel', value: null },
      {
        label, value: 'save', kind: 'primary',
        validate: (d) => {
          const v = d.name.trim();
          if (!v) return 'Give the bed a name.';
          if (v !== name && beds.some((b) => b.name.trim().toLowerCase() === v.toLowerCase())) return `There is already a bed called ${v}.`;
          return '';
        },
      },
    ],
  });
  if (!res) return null;
  return res.action === 'delete' ? { action: 'delete' } : { action: 'save', name: res.data.name.trim() };
}

async function deleteBed(bed) {
  const [beds, plants] = await Promise.all([store.all('beds'), store.byIndex('plants', 'bedId', bed.id)]);
  const others = beds.filter((b) => b.id !== bed.id);
  const rems = await store.remindersFor('bed', bed.id);
  if (!plants.length) {
    const ok = await confirmSheet({
      title: `Delete ${bed.name}?`,
      text: rems.length ? `Its ${rems.length === 1 ? 'reminder goes' : `${rems.length} reminders go`} with it. No plants are in it.` : 'No plants are in it.',
      confirmLabel: 'Delete bed', danger: true,
    });
    if (!ok) return;
    await store.deleteBed(bed.id, null);
    snack(`${bed.name} deleted.`);
    return;
  }
  if (!others.length) { snack(`Add another bed first, so ${bed.name}’s plants have somewhere to go.`, { duration: 6000 }); return; }
  const res = await sheet({
    title: `Delete ${bed.name}?`,
    body: html`<p>${plants.length === 1 ? 'One plant is' : `${plants.length} plants are`} in it. ${plants.length === 1 ? 'It keeps its' : 'They keep their'} photos, notes and reminders.</p>
      <label class="field"><span class="field__label">Move ${plants.length === 1 ? 'it' : 'them'} to</span>
        <select class="input" name="to">${others.map((b) => html`<option value="${b.id}">${b.name}</option>`)}</select></label>
      ${rems.length ? html`<p class="field__hint">${rems.length === 1 ? 'The bed’s own reminder is' : `The bed’s ${rems.length} reminders are`} deleted with it.</p>` : ''}`,
    actions: [{ label: 'Cancel', value: null }, { label: 'Delete bed', value: 'del', kind: 'danger' }],
  });
  if (!res || res.action !== 'del') return;
  const to = others.find((b) => b.id === res.data.to) || others[0];
  await store.deleteBed(bed.id, to.id);
  snack(`${bed.name} deleted. Plants moved to ${to.name}.`, { duration: 5000 });
}

/* ------------------------------------------------------------------ screen */

export async function render(root) {
  const [beds, plants, hour, lastBackup, example, tokenRow] = await Promise.all([
    store.all('beds'), store.all('plants'), store.setting('reminderHour', 8), store.setting('lastBackup', null),
    store.setting('exampleLoaded', false), store.get('settings', 'updateToken'),
  ]);
  const perBed = new Map(beds.map((b) => [b.id, 0]));
  for (const p of plants) if (perBed.has(p.bedId)) perBed.set(p.bedId, perBed.get(p.bedId) + 1);
  const unbedded = plants.filter((p) => !perBed.has(p.bedId)).length;
  const exPlants = plants.filter((p) => p.example).length;
  const lb = lastBackupText(lastBackup);
  const stale = !lastBackup || (Date.now() - new Date(lastBackup).getTime()) > 14 * 86400000;
  const alarms = bridge.scheduledAlarms();
  const next = alarms.find((a) => a.at > Date.now());
  const native = bridge.isNative();
  // 'on' | 'off' | 'unknown'; Android asks at most twice, after that only the phone's settings can turn them on
  const notify = native && typeof bridge.notifyState === 'function' ? bridge.notifyState() : 'unknown';
  const version = bridge.version();
  const hours = Array.from({ length: 18 }, (_, i) => i + 5); // 5 am to 10 pm
  if (!hours.includes(Number(hour))) hours.unshift(Number(hour));

  root.innerHTML = html`
    <h2 class="section">Backup</h2>
    <section class="label label--pad ui3-set" aria-label="Backup">
      <p class="ui3-set__lead">${lb
        ? html`Last backup <span class="date">${lb.day}</span> at <span class="date">${lb.time}</span>.${stale && plants.length ? ' Time for a new one.' : ''}`
        : 'No backup yet.'}</p>
      <p class="ui3-set__text">A backup keeps every plant, reminder, bloom record and photo.</p>
      <div class="ui3-set__actions">
        <button type="button" class="btn btn--primary" data-act="backup"${busy ? ' disabled' : ''}>${icon('download', { size: 'md' })}<span>${busy === 'backup' ? 'Backing up…' : 'Back up now'}</span></button>
        <button type="button" class="btn btn--secondary" data-act="restore"${busy ? ' disabled' : ''}>${icon('upload', { size: 'md' })}<span>${busy === 'restore' || busy === 'check' ? progressText || (busy === 'check' ? 'Checking backup…' : 'Restoring…') : 'Restore a backup'}</span></button>
      </div>
      <p class="field__hint ui3-set__hint">Saved in Downloads/Garden Journal/Backups. The newest 14 are kept.</p>
    </section>

    <h2 class="section">Beds</h2>
    <ul class="label rows ui3-beds" aria-label="Beds">
      ${beds.map((b) => {
        const n = perBed.get(b.id);
        return html`<li><button type="button" class="row ui3-bed" data-bed-edit="${b.id}">
          <span class="hole" aria-hidden="true"></span>
          <span class="row__main"><span class="sr-only">Edit </span><span class="row__title">${b.name}</span><span class="sr-only">, </span><span class="row__sub">${n ? html`<span class="count ui3-n">${n}</span> ${n === 1 ? 'plant' : 'plants'}` : 'No plants yet'}</span></span>
          <span class="ui3-bed__edit" aria-hidden="true">${icon('edit', { size: 'md' })}</span>
        </button></li>`;
      })}
      <li><button type="button" class="row ui3-addbed" data-act="addbed">${icon('plus')}<span class="row__title">Add a bed</span></button></li>
    </ul>
    ${unbedded ? html`<p class="ui3-note">${unbedded === 1 ? 'One plant has' : `${unbedded} plants have`} no bed. Give ${unbedded === 1 ? 'it one' : 'them one'} from ${unbedded === 1 ? 'its' : 'their'} plant page.</p>` : ''}

    <h2 class="section">Reminders</h2>
    <section class="label label--pad ui3-set" aria-label="Reminders">
      <label class="field ui3-field-first"><span class="field__label">Morning reminder at</span>
        <select class="input ui3-hour" name="reminderHour" data-setting="reminderHour">
          ${hours.map((h) => html`<option value="${h}"${Number(hour) === h ? ' selected' : ''}>${hourLabel(h)}</option>`)}
        </select>
        <span class="field__hint">One notification a morning lists everything due that day.</span></label>
      <p class="ui3-set__next">${next
        ? html`Next: <span class="date">${dayDate(new Date(next.at))}</span>, ${next.title}.`
        : 'Nothing due in the next 30 days.'}</p>
      ${!native ? '' : notify === 'on'
        ? html`<p class="meta">Notifications are on.</p>`
        : notify === 'off'
          ? html`<p class="meta">Notifications are off for Garden Journal, so reminders can’t show.</p><div class="ui3-set__actions"><button type="button" class="btn btn--secondary" data-act="notify-settings">${icon('bell', { size: 'md' })}Turn on in phone settings</button></div>`
          : html`<div class="ui3-set__actions"><button type="button" class="btn btn--secondary" data-act="notify">${icon('bell', { size: 'md' })}Allow notifications</button></div>`}
    </section>

    <h2 class="section">Example garden</h2>
    <section class="label label--pad ui3-set" aria-label="Example garden">
      ${example && exPlants
        ? html`<p class="ui3-set__lead">The example garden is in the journal: ${plural(exPlants, 'plant')}.</p>
          <p class="ui3-set__text">Removing it leaves your own plants and beds as they are.</p>
          <div class="ui3-set__actions"><button type="button" class="btn btn--danger" data-act="clear-example">${icon('trash', { size: 'md' })}Remove example garden</button></div>`
        : html`<p class="ui3-set__text">Ten sample plants in four beds, with three years of bloom records, to see how the journal works.</p>
          <div class="ui3-set__actions"><button type="button" class="btn btn--secondary" data-act="load-example">${icon('sprout', { size: 'md' })}Load example garden</button></div>`}
    </section>

    <h2 class="section">App</h2>
    <section class="label label--pad ui3-set" aria-label="App">
      <p class="ui3-set__lead">Garden Journal <span class="ui3-version">${version === 'dev' ? 'browser preview' : version}</span></p>
      <div class="ui3-set__actions">
        <button type="button" class="btn btn--secondary" data-act="update"${checking ? ' disabled' : ''}>${icon('download', { size: 'md' })}<span>${checking ? 'Checking…' : 'Check for updates'}</span></button>
      </div>
      <p data-update-status hidden role="status"></p>
      <details class="ui3-token"${tokenRow && tokenRow.value ? ' open' : ''}>
        <summary><span>Update token</span>${icon('chevron', { size: 'md' })}</summary>
        <label class="field ui3-field-first"><span class="field__label">GitHub token, only if the app’s repo is private</span>
          <input class="input" type="password" name="updateToken" data-setting="updateToken" value="${(tokenRow && tokenRow.value) || ''}" autocomplete="off" spellcheck="false" autocapitalize="off">
          <span class="field__hint">Kept on this phone only, never in a backup. Leave empty for a public repo.</span></label>
      </details>
    </section>`;

  const status = root.querySelector('[data-update-status]');
  showUpdate(status);

  root.addEventListener('change', async (e) => {
    const f = e.target.closest('[data-setting]');
    if (!f) return;
    if (f.dataset.setting === 'reminderHour') {
      const h = Number(f.value);
      await store.setSetting('reminderHour', h);
      snack(`Reminders now come at ${hourLabel(h)}.`);
    } else if (f.dataset.setting === 'updateToken') {
      await store.setSetting('updateToken', f.value.trim());
      snack(f.value.trim() ? 'Token saved. It is used on the next check.' : 'Token removed.');
    }
  });

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act],[data-bed-edit]');
    if (!t) return;
    if (t.dataset.bedEdit) {
      const bed = beds.find((b) => b.id === t.dataset.bedEdit);
      if (!bed) return;
      const res = await bedSheet({ title: 'Edit bed', name: bed.name, label: 'Save', canDelete: true });
      if (res?.action === 'delete') await deleteBed(bed);
      else if (res && res.name !== bed.name) { await store.put('beds', { ...bed, name: res.name }); snack(`Renamed to ${res.name}.`); }
      return;
    }
    switch (t.dataset.act) {
      case 'backup': return backupNow(t);
      case 'restore': return restore();
      case 'addbed': {
        const name = (await bedSheet({ title: 'Add a bed', label: 'Add bed' }))?.name;
        if (name) {
          const order = beds.reduce((m, b) => Math.max(m, b.order ?? 0), -1) + 1;
          await store.put('beds', { name, order });
          snack(`${name} added.`);
        }
        return;
      }
      case 'notify': bridge.askNotify(); return;
      case 'notify-settings': if (typeof bridge.openNotifySettings === 'function') bridge.openNotifySettings(); return;
      case 'load-example': {
        await store.loadExample();
        snack('Example garden loaded. Remove it here any time.');
        return;
      }
      case 'clear-example': {
        const ok = await confirmSheet({
          title: 'Remove the example garden?',
          text: `The ${exPlants} example plants go, with their reminders, bloom records and any photos you added to them. Your own plants and the beds stay.`,
          confirmLabel: 'Remove example garden', danger: true,
        });
        if (!ok) return;
        const r = await store.clearExample();
        snack(`Example garden removed (${plural(r.plants, 'plant')}).`);
        return;
      }
      case 'update': {
        if (!native) {
          window.GardenUpdate('error', 'Update checks work in the Android app, not in a browser preview.');
          return;
        }
        checking = true;
        const seq = ++checkSeq;
        t.disabled = true;
        t.lastChild.textContent = 'Checking…';
        lastUpdate = null;
        showUpdate(status);
        // bridge.checkUpdate('') would clear a token the phone already holds, so with no token stored here
        // call the shell with no argument: it then keeps and uses its saved one.
        const tok = await store.get('settings', 'updateToken');
        if (tok && typeof tok.value === 'string') bridge.checkUpdate(tok.value);
        else if (window.GardenApp && typeof window.GardenApp.checkUpdate === 'function') window.GardenApp.checkUpdate(undefined);
        // the shell itself may take up to ~40 s on a slow line (10 s connect + 30 s read), more with a redirect
        setTimeout(() => { if (checking && seq === checkSeq) window.GardenUpdate('error', 'No answer from the update check. Try again when you are online.'); }, 90000);
        return;
      }
      default:
    }
  });

  return { title: 'Settings', back: true, settings: false, fab: null };
}

