// Today (UI1): what needs doing (done / snooze, the stamp when it's done), what's in bloom, what opens next.

import { html, icon, stamp, emptyState, snack, confirmSheet, today, addDays, longDate, shortDate, timeOfDay, ymd, plantName, reminderTitle, doneWord, relativeDue, careSummary, KIND } from '../ui.js';
import * as store from '../store.js';
import { bloomFacts, bloomLine, predictYear, nearDate, targetName, coverOf, urlBag, thumbHtml, addPhotoFlow, editPlant } from './plant.js';
import { navigate } from '../app.js';

const fresh = new Set(); // done ids just stamped: their stamp presses once, then stays still
const kindIcon = (k) => (k === 'water' ? 'drop' : k === 'feed' ? 'feed' : 'sprout');

export async function render(root) {
  const T = today();
  const [plants, beds, reminders, due, doneToday, blooms, photos] = await Promise.all([
    store.all('plants'), store.all('beds'), store.all('reminders'), store.dueReminders(T), store.doneOn(T), store.all('blooms'), store.all('photos'),
  ]);
  const title = longDate(T);

  /* ---- first run: nothing in the journal yet ---- */
  if (!plants.length && !reminders.length) {
    root.innerHTML = html`
      <p class="lede">Nothing in the journal yet.</p>
      ${emptyState({
        title: 'Start with one plant.',
        text: 'Give it a name and a bed, then add its watering. What needs doing shows here each morning. Or load the example garden to look around; you can clear it in Settings.',
        actions: html`<button type="button" class="btn btn--primary" data-act="add-plant">${icon('plus', { size: 'md' })}Add a plant</button><button type="button" class="btn btn--secondary" data-act="example">Load example garden</button>`,
      })}`;
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]');
      if (!b) return;
      if (b.dataset.act === 'add-plant') { const p = await editPlant(null); if (p) navigate(`#plant/${p.id}`); }
      if (b.dataset.act === 'example') { b.disabled = true; await store.loadExample(); snack('Example garden loaded. Clear it any time in Settings.'); }
    });
    return { title, fab: null };
  }

  const name = (r) => targetName(r, plants, beds);
  const live = (r) => !!name(r);
  const byId = new Map(reminders.map((r) => [r.id, r]));

  /* ---- the care list: due (most overdue first), snoozed, then done today with its stamp ---- */
  const dueRows = due.filter(live);
  const snoozed = reminders.filter((r) => r.active !== false && r.nextDue && r.nextDue <= T && r.snoozedUntil && r.snoozedUntil > T && live(r));
  const seen = new Set();
  const doneRows = doneToday.filter((d) => {
    const r = byId.get(d.reminderId);
    if (!r || !live(r) || seen.has(d.reminderId) || dueRows.some((x) => x.id === r.id)) return false;
    seen.add(d.reminderId);
    return true;
  });

  const rowDue = (r) => {
    const late = r.nextDue < T;
    const verb = r.kind === 'other' ? (r.label || 'Job') : KIND[r.kind].verb;
    const meta = late
      ? html`<div class="row__meta${r.kind === 'water' ? ' is-water' : ''}">${icon(kindIcon(r.kind), { size: 'sm' })}<span>${verb}.</span><span class="is-overdue">${relativeDue(r.nextDue, T)}</span></div>`
      : html`<div class="row__meta${r.kind === 'water' ? ' is-water' : ''}">${icon(kindIcon(r.kind), { size: 'sm' })}<span class="ui1-meta-text">${reminderTitle(r)}</span></div>
        ${r.lastDone ? html`<div class="row__sub">Last <span class="date">${nearDate(ymd(new Date(r.lastDone)), T)}</span></div>` : ''}`;
    const what = `${doneWord(r) === 'Done' ? 'done' : doneWord(r).toLowerCase()}: ${name(r)}`;
    return html`<li class="row">
      <div class="row__main"><div class="row__title">${name(r)}</div>${meta}</div>
      <div class="row__actions">
        <button type="button" class="btn btn--icon btn--done" data-done="${r.id}" aria-label="Mark ${what}">${icon('check')}</button>
        <button type="button" class="btn btn--icon btn--snooze" data-snooze="${r.id}" aria-label="Snooze to tomorrow: ${name(r)}">${icon('snooze')}</button>
      </div></li>`;
  };
  const rowSnoozed = (r) => html`<li class="row ui1-row--snoozed">
      <div class="row__main"><div class="row__title">${name(r)}</div>
        <div class="row__meta">${icon('snooze', { size: 'sm' })}<span class="ui1-meta-text">${reminderTitle(r)}, snoozed to <span class="date">${nearDate(r.snoozedUntil, T)}</span></span></div></div>
      <button type="button" class="btn btn--quiet" data-unsnooze="${r.id}" aria-label="Do it today: ${name(r)}">Do today</button></li>`;
  const rowDone = (d) => {
    const r = byId.get(d.reminderId);
    const word = r.kind === 'other' ? (r.label || 'Done') : doneWord(r);
    return html`<li class="row ui1-row--done">
      <div class="row__main"><div class="row__title">${name(r)}</div>
        <div class="row__meta is-done">${icon('check', { size: 'sm' })}<span class="ui1-meta-text">${r.kind === 'other' ? `${word}, done` : word} ${timeOfDay(d.at)}</span></div></div>
      <button type="button" class="ui1-stamp-btn" data-undo="${d.id}" aria-label="${word} at ${timeOfDay(d.at)}. Undo">${stamp(`${r.kind === 'other' ? 'Done' : word} ${shortDate(T)}`, { fresh: fresh.has(d.id) })}</button></li>`;
  };

  // summary line: what is still to do, and how much is done
  const left = careSummary(dueRows);
  let lede;
  if (left) lede = `${left}${doneRows.length ? `, ${doneRows.length} done` : ''}.`;
  else if (doneRows.length) lede = 'All done for today.';
  else if (reminders.some((r) => r.active !== false)) lede = 'Nothing due today.';
  else lede = 'No care reminders yet.';

  let care;
  if (dueRows.length || snoozed.length || doneRows.length) {
    care = html`<ul class="label rows ui1-due" aria-label="Care today">${dueRows.map(rowDue)}${snoozed.map(rowSnoozed)}${doneRows.map(rowDone)}</ul>`;
  } else if (reminders.some((r) => r.active !== false)) {
    const next = reminders.filter((r) => r.active !== false && r.nextDue > T && live(r)).sort((a, b) => a.nextDue.localeCompare(b.nextDue))[0];
    care = next ? html`<p class="ui1-next-care">Next: ${next.kind === 'other' ? (next.label || 'Job') : KIND[next.kind].verb.toLowerCase()} ${name(next)}, <span class="ui1-ink-date">${nearDate(next.nextDue, T)}</span>.</p>` : '';
  } else {
    care = html`<div class="label label--pad ui1-quiet"><p>Add watering and feeding on a plant’s page, or for a whole bed on Plants. They show up here the day they’re due.</p>
      <a class="btn btn--quiet ui1-quiet__go" href="#plants">Go to plants</a></div>`;
  }

  /* ---- in bloom now, and what opens next ---- */
  const bloomsBy = new Map();
  for (const b of blooms) { if (!bloomsBy.has(b.plantId)) bloomsBy.set(b.plantId, []); bloomsBy.get(b.plantId).push(b); }
  const facts = plants.map((p) => ({ p, f: bloomFacts(bloomsBy.get(p.id) || [], T) }));
  const inBloom = facts.filter(({ f }) => f.state === 'open' || f.state === 'past').sort((a, b) => {
    const pa = a.f.state === 'past' ? 1 : 0, pb = b.f.state === 'past' ? 1 : 0;
    if (pa !== pb) return pa - pb;
    return (a.f.pred.peak || a.f.rec.open).localeCompare(b.f.pred.peak || b.f.rec.open);
  });
  let next = facts.filter(({ f }) => f.state === 'waiting' && f.pred.open && f.pred.open >= addDays(T, -3))
    .sort((a, b) => a.f.pred.open.localeCompare(b.f.pred.open))[0];
  let nextYear = false;
  if (!next && !inBloom.length) { // the season is over: look to next year
    const y = Number(T.slice(0, 4)) + 1;
    next = plants.map((p) => ({ p, f: { pred: predictYear(bloomsBy.get(p.id) || [], y), last: (bloomsBy.get(p.id) || []).find((b) => +b.year === y - 1) } }))
      .filter(({ f }) => f.pred.open).sort((a, b) => a.f.pred.open.localeCompare(b.f.pred.open))[0];
    nextYear = !!next;
  }

  const bag = urlBag();
  const thumbs = await Promise.all(inBloom.map(({ p }) => bag.thumb(coverOf(p, photos)?.id)));
  const bloomList = inBloom.length ? html`
    <h2 class="section">In bloom now</h2>
    <ul class="label rows">${inBloom.map(({ p, f }, i) => html`
      <li><a class="row row--link" href="#plant/${p.id}">${thumbHtml(thumbs[i], p)}<span class="row__main"><span class="row__title">${plantName(p)}</span><span class="row__sub">${bloomLine(f, T)}</span></span></a></li>`)}
    </ul>` : '';
  const nextSlip = next ? html`
    <a class="tag tag--wide ui1-next" href="#plant/${next.p.id}">
      <span><span class="ui1-next__title"><b>${nextYear ? 'First to open next year:' : 'Opening next:'}</b> ${plantName(next.p)}</span>
      <span class="tag__sub">About <span class="date">${nextYear ? shortDate(next.f.pred.open) : nearDate(next.f.pred.open, T)}</span>.${next.f.last?.open ? html` ${nextYear ? 'This year it opened' : 'Last year'} <span class="date">${shortDate(next.f.last.open)}</span>.` : ''}</span></span>
    </a>` : '';

  root.innerHTML = html`
    <p class="lede">${lede}</p>
    ${care}
    ${bloomList}
    ${nextSlip}`;

  /* ---- actions ---- */
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    if (b.dataset.done) {
      b.disabled = true;
      const r = byId.get(b.dataset.done);
      const d = await store.markDone(b.dataset.done);
      if (!d) return;
      fresh.add(d.id);
      snack(`${r.kind === 'other' ? `${r.label || 'Job'} done` : doneWord(r)}. Next ${nearDate(addDays(T, r.everyDays), T)}.`, { undo: () => store.undoDone(d.id) });
    } else if (b.dataset.snooze) {
      b.disabled = true;
      const before = await store.snooze(b.dataset.snooze, 1, T);
      if (before) snack(`Snoozed to tomorrow: ${name(before)}.`, { undo: () => store.put('reminders', before) });
    } else if (b.dataset.unsnooze) {
      const r = byId.get(b.dataset.unsnooze);
      if (r) await store.put('reminders', { ...r, snoozedUntil: null });
    } else if (b.dataset.undo) {
      const d = doneToday.find((x) => x.id === b.dataset.undo);
      const r = d && byId.get(d.reminderId);
      if (!r) return;
      const word = r.kind === 'other' ? `${r.label || 'Job'} done` : doneWord(r);
      const ok = await confirmSheet({ title: `Take back “${word}” for ${name(r)}?`, text: 'It goes back on today’s list.', confirmLabel: 'Take it back' });
      if (ok) await store.undoDone(d.id);
    }
  });

  const suggest = inBloom[0]?.p.id || null;
  return {
    title,
    fab: plants.length ? { label: 'Add photo', icon: 'camera', onClick: () => addPhotoFlow({ suggestId: suggest }) } : null,
    mounted() { fresh.clear(); },
    unmount() { bag.revoke(); },
  };
}
