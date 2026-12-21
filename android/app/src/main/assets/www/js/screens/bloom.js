// Garden Journal — Bloom screen (UI2): the season chart, the year switch, and the mark-bloom / edit-season sheets.
//
// Route: #bloom            this year
//        #bloom?year=2025  an earlier season (recorded marks only)
//        #bloom?mark=ID    opens the mark-bloom sheet for that plant (handy from other screens)
// Exports for other screens:
//   markBloom({ plantId })       open the mark-bloom sheet (plant preselected); resolves after it closes
//   editSeason(plantId, year)    open the edit sheet for one plant's season (falls back to markBloom if none)
//
// One store row per plant and year: {plantId, year, open, peak, end, note}. `note` is an optional free-text
// field this screen adds to the row (one note per season); everything else is TEAM.md's model.

import {
  html, raw, el, icon, today, addDays, daysBetween, shortDate, dayDate, longDate, plantName,
  sheet, snack, stamp, bloomStrip, stripLegend, emptyState,
} from '../ui.js';
import * as store from '../store.js';
import { navigate } from '../app.js';
import { predictSeason, nextBloom } from './predict.js';

const STEP = 18.5;      // px per week column (the punched-hole pitch)
const STRIP_H = 22;
const DOT_R = 5.5;
const PAD = 12;         // paper margin inside the chart label
const KINDS = {
  open: { word: 'Opened', mark: 'Mark opened', done: 'Marked opened' },
  peak: { word: 'Peak', mark: 'Mark peak', done: 'Marked peak' },
  end: { word: 'Ended', mark: 'Mark ended', done: 'Marked ended' },
};

const scrollMemo = new Map();   // year → scrollLeft, so a re-render after an edit keeps the chart where it was
const handled = new Set();      // ?mark= hashes already acted on

/* ------------------------------------------------------------------ small helpers */

const month = (d) => shortDate(d).split(' ')[0];
const monthStart = (d) => `${d.slice(0, 8)}01`;
const monthEnd = (d) => addDays(addMonths(monthStart(d), 1), -1);
function addMonths(first, n) {
  let y = +first.slice(0, 4), m = +first.slice(5, 7) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
const minD = (...ds) => ds.filter(Boolean).sort()[0] || null;
const maxD = (...ds) => ds.filter(Boolean).sort().pop() || null;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
/** "A", "A and B", "A, B and C" */
function listWords(xs) {
  if (xs.length < 2) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}
/** Common name in sentences ("Bee balm"); the cultivar only when two plants share a name. */
function shortNamer(plants) {
  const count = new Map();
  for (const p of plants) count.set(p.name, (count.get(p.name) || 0) + 1);
  return (p) => (count.get(p.name) > 1 ? plantName(p) : p.name);
}
function groupBlooms(blooms) {
  const by = new Map();
  for (const b of blooms) {
    if (!by.has(b.plantId)) by.set(b.plantId, []);
    by.get(b.plantId).push(b);
  }
  return by;
}

/* ------------------------------------------------------------------ one row of the chart */

/**
 * What to draw for one plant in `year`: recorded stretch, predicted stretch, peak, a short note and a sentence
 * for screen readers. Null when there is nothing to show for that year.
 */
function rowModel(plant, rows, year, now) {
  const thisYear = +now.slice(0, 4);
  const current = year === thisYear;
  const rec = rows.find((r) => +r.year === year) || null;
  if (!current && !(rec && rec.open)) return null; // earlier seasons: only what was recorded
  const pred = current ? predictSeason(rows, year, rec) : null;
  const m = { plant, rec, pred, current, recFrom: null, recTo: null, predFrom: null, predTo: null, peak: null, peakKind: null, note: null, noteKind: '', inBloom: false, day: 0 };

  if (rec && rec.open) {
    m.recFrom = rec.open;
    if (rec.end) m.recTo = rec.end;
    else if (current) m.recTo = minD(now, pred.end || addDays(rec.open, 60));
    else m.recTo = rec.peak || rec.open;
    if (m.recTo < m.recFrom) m.recTo = m.recFrom;
    if (current && !rec.end && pred.end && pred.end > m.recTo) { m.predFrom = addDays(m.recTo, 1); m.predTo = pred.end; }
    m.inBloom = current && !rec.end && rec.open <= now && m.recTo >= now;
    if (m.inBloom) m.day = daysBetween(rec.open, now) + 1;
  } else if (current && pred.open && pred.end && pred.end >= now) {
    m.predFrom = pred.open; m.predTo = pred.end;
  } else if (current && pred.open && !pred.end && pred.open >= now) {
    m.predFrom = pred.open; m.predTo = pred.open;
  }
  if (rec && rec.peak) { m.peak = rec.peak; m.peakKind = 'rec'; }
  else if (current && pred && pred.peak && (m.recFrom || m.predFrom) && !(rec && rec.end)) { m.peak = pred.peak; m.peakKind = 'pred'; }

  // the one short note on the row
  if (current) {
    const soon = (d) => d && d >= now && daysBetween(now, d) <= 7;
    if (m.peakKind === 'pred' && soon(m.peak) && (m.inBloom || soon(m.predFrom))) { m.note = 'Peak about'; m.noteDate = shortDate(m.peak); m.noteKind = 'soon'; }
    else if (!rec && soon(m.predFrom)) { m.note = 'Opens about'; m.noteDate = shortDate(m.predFrom); m.noteKind = 'soon'; }
    else if (m.inBloom) { m.note = `Day ${m.day}`; m.noteKind = 'day'; }
  }
  m.sort = m.recFrom || m.predFrom || '9999';
  m.summary = summarize(m, now);
  return m;
}

function summarize(m, now) {
  const { rec, pred, current } = m;
  const bits = [];
  if (rec && rec.open) bits.push(`Opened ${shortDate(rec.open)}`);
  if (rec && rec.peak) bits.push(`peak ${shortDate(rec.peak)}`);
  if (rec && rec.end) bits.push(`ended ${shortDate(rec.end)}`);
  let s = bits.join(', ');
  if (m.inBloom) s += `. In bloom now, day ${m.day}`;
  if (current && pred && pred.basis !== 'none' && !(rec && rec.end)) {
    const exp = [];
    if (!(rec && rec.open) && pred.open) exp.push(`opening about ${shortDate(pred.open)}`);
    if (!(rec && rec.peak) && m.peakKind === 'pred') exp.push(`peak about ${shortDate(m.peak)}`);
    if (pred.end && (m.predTo || !(rec && rec.open))) exp.push(`end about ${shortDate(pred.end)}`);
    if (exp.length) s += `${s ? '. ' : ''}Expected ${listWords(exp)}, from ${pred.years === 1 ? 'last year' : `${pred.years} earlier years`}`;
  }
  if (!s) s = current && rec === null && pred && pred.basis !== 'none' && pred.end && pred.end < now ? `Not marked this year` : 'No bloom marked yet';
  return `${s}.`;
}

/** The weekly states for bloomStrip, plus the ring index for a predicted peak that falls in a recorded week. */
function weeksFor(m, start, weeks) {
  const out = new Array(weeks).fill('off');
  let ring = -1;
  const span = (a, b, state) => {
    if (!a || !b) return;
    for (let i = 0; i < weeks; i++) {
      const ws = addDays(start, i * 7), we = addDays(ws, 6);
      if (ws <= b && we >= a && (state === 'on' || out[i] === 'off')) out[i] = state;
    }
  };
  span(m.predFrom, m.predTo, 'pred');
  span(m.recFrom, m.recTo, 'on');
  if (m.peak) {
    const i = Math.floor(daysBetween(start, m.peak) / 7);
    if (i >= 0 && i < weeks) {
      if (m.peakKind === 'rec') out[i] = 'peak';
      else if (out[i] === 'on') ring = i;
      else if (out[i] === 'pred') out[i] = 'pred-peak';
    }
  }
  return { states: out, ring };
}

/** Month range of the chart: whole months around everything drawn, at least four of them. */
function chartRange(models, year, now) {
  const ds = [];
  for (const m of models) ds.push(m.recFrom, m.recTo, m.predFrom, m.predTo, m.peak);
  let lo = minD(...ds), hi = maxD(...ds);
  if (!lo) { lo = `${year}-05-01`; hi = `${year}-09-30`; }
  let start = monthStart(lo), end = monthEnd(hi);
  if (+now.slice(0, 4) === year && now >= addDays(start, -31) && now <= addDays(end, 31)) {
    start = minD(start, monthStart(now)); end = maxD(end, monthEnd(now));
  }
  while (daysBetween(start, end) < 118) {
    if (end.slice(5, 7) !== '12') end = monthEnd(addMonths(monthStart(end), 1));
    else if (start.slice(5, 7) !== '01') start = addMonths(start, -1);
    else break;
  }
  return { start, end, weeks: Math.ceil((daysBetween(start, end) + 1) / 7) };
}

/* ------------------------------------------------------------------ the sentence above the chart */

function lede(models, year, now, plants, byPlant, nameOf) {
  const thisYear = +now.slice(0, 4);
  const withRec = models.filter((m) => m.rec && m.rec.open);
  if (year !== thisYear) {
    if (!withRec.length) return html`Nothing was marked in ${year}.`;
    const first = withRec.reduce((a, b) => (b.rec.open < a.rec.open ? b : a));
    const ends = withRec.filter((m) => m.rec.end);
    const last = ends.length ? ends.reduce((a, b) => (b.rec.end > a.rec.end ? b : a)) : null;
    return last
      ? html`In ${year} the first flowers opened <span class="date">${shortDate(first.rec.open)}</span> (${nameOf(first.plant)}) and the last finished <span class="date">${shortDate(last.rec.end)}</span> (${nameOf(last.plant)}).`
      : html`In ${year} the first flowers opened <span class="date">${shortDate(first.rec.open)}</span> (${nameOf(first.plant)}).`;
  }
  const soon = (d) => d && d >= now && daysBetween(now, d) <= 7;
  const peaking = models.filter((m) => m.peakKind === 'pred' && soon(m.peak) && (m.inBloom || soon(m.predFrom))).sort((a, b) => a.peak.localeCompare(b.peak));
  const opening = models.filter((m) => !m.rec && soon(m.predFrom)).sort((a, b) => a.predFrom.localeCompare(b.predFrom));
  const about = (list, key) => list.slice(0, 2).map((m, i) => html`${i ? ', and ' : ''}${nameOf(m.plant)}, about <span class="date">${dayDate(m[key])}</span>`);
  if (peaking.length || opening.length) {
    return html`${peaking.length ? html`Peaking this week: ${about(peaking, 'peak')}. ` : ''}${opening.length ? html`Opening: ${about(opening, 'predFrom')}.` : ''}`;
  }
  const blooming = models.filter((m) => m.inBloom);
  if (blooming.length) return html`In bloom now: ${listWords(blooming.map((m) => nameOf(m.plant)))}.`;
  if (!withRec.length && !models.some((m) => m.predFrom)) {
    return html`No blooms marked yet. Tap Mark bloom on the day a plant opens and the chart fills in from there.`;
  }
  // between flowers, or the season is done: point at the next opening
  const next = plants
    .map((p) => ({ p, n: nextBloom(byPlant.get(p.id) || [], now) }))
    .filter((x) => x.n.open && !x.n.opened && x.n.open >= now)
    .sort((a, b) => a.n.open.localeCompare(b.n.open))[0];
  const over = !models.some((m) => (m.recTo && m.recTo >= now) || (m.predTo && m.predTo >= now));
  if (!next) return over ? html`The season is over.` : html`Nothing in bloom today.`;
  if (next.n.year > thisYear) return html`The season is over. First to open next year: ${nameOf(next.p)}, about <span class="date">${shortDate(next.n.open)}</span>.`;
  return html`Nothing in bloom today. Next to open: ${nameOf(next.p)}, about <span class="date">${dayDate(next.n.open)}</span>.`;
}

/* ------------------------------------------------------------------ render */

export async function render(root, params) {
  const [plants, blooms, beds] = await Promise.all([store.all('plants'), store.all('blooms'), store.all('beds')]);
  const now = today();
  const thisYear = +now.slice(0, 4);
  const yearsSet = new Set(blooms.map((b) => +b.year).filter((y) => Number.isFinite(y) && y <= thisYear));
  yearsSet.add(thisYear);
  const years = [...yearsSet].sort((a, b) => b - a);
  let year = +(params.query && params.query.year) || thisYear;
  if (!yearsSet.has(year)) year = thisYear;

  if (!plants.length) {
    root.innerHTML = html`${emptyState({
      title: 'No plants yet.',
      text: 'Add your plants, then mark the day each one opens. The chart shows the season week by week, and from next year it predicts when each plant will flower.',
      actions: html`<a class="btn btn--primary" href="#plants">Go to plants</a><button type="button" class="btn btn--secondary" data-example>Show the example garden</button>`,
    })}`;
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-example]')) await store.loadExample();
    });
    return { title: 'Bloom', fab: null };
  }

  const byPlant = groupBlooms(blooms);
  const nameOf = shortNamer(plants);
  const models = plants
    .map((p) => rowModel(p, byPlant.get(p.id) || [], year, now))
    .filter(Boolean)
    .sort((a, b) => a.sort.localeCompare(b.sort) || a.plant.name.localeCompare(b.plant.name));
  const { start, end, weeks } = chartRange(models, year, now);
  const W = Math.round(weeks * STEP);
  const xOf = (d) => +(daysBetween(start, d) / 7 * STEP).toFixed(1);

  const monthsList = [];
  for (let m = start; m <= end; m = addMonths(m, 1)) monthsList.push(m);
  const showToday = year === thisYear && now >= start && now <= end;
  const todayX = showToday ? +((daysBetween(start, now) + 0.5) / 7 * STEP).toFixed(1) : null;
  const stampLeft = showToday && todayX + 124 > W;

  const longMonth = (d) => longDate(d).split(', ')[1].split(' ')[0];
  const anyPeak = models.some((m) => m.peak);
  const anyPredicted = models.some((m) => m.predFrom || m.peakKind === 'pred'); // the same test as the legend: say "dashed" only when dashes are drawn
  const caption = `Bloom chart, ${longMonth(start)} to ${longMonth(end)} ${year}, ${models.length} plant${models.length === 1 ? '' : 's'}.${showToday ? ` Today is ${shortDate(now)}.` : ''}${anyPredicted ? ' Predicted weeks are dashed.' : ''} Tap a plant to mark or edit its bloom.`;

  const rowsHtml = models.length
    ? models.map((m) => {
      const { states, ring } = weeksFor(m, start, weeks);
      const strip = bloomStrip(states, { color: m.plant.color || '#5E5142', ring, step: STEP, height: STRIP_H, r: DOT_R });
      return html`<li class="bl-row"><button type="button" class="bl-row__btn" data-plant="${m.plant.id}">
        <span class="bl-row__head"><span class="bl-row__name">${plantName(m.plant)}</span>${m.note ? html`<span class="bl-note${m.noteKind === 'day' ? ' bl-note--day' : ''}" aria-hidden="true">${m.note}${m.noteDate ? html` <span class="date">${m.noteDate}</span>` : ''}</span>` : ''}</span>
        <span class="sr-only">${m.summary}</span>${strip}</button></li>`;
    })
    : html`<li class="bl-none">Nothing was marked in ${year}.</li>`;

  root.innerHTML = html`
    <p class="lede bl-lede">${lede(models, year, now, plants, byPlant, nameOf)}</p>
    <section class="label bl-chart" aria-labelledby="bl-cap">
      <h2 class="sr-only" id="bl-cap">${caption}</h2>
      <div class="bl-scroll">
        <div class="bl-grid" style="width:${W + 2 * PAD}px">
          <div class="bl-months${showToday ? ' bl-months--today' : ''}" aria-hidden="true">
            ${monthsList.map((m) => html`<span class="bl-month" style="left:${PAD + Math.max(0, xOf(m))}px">${month(m)}</span>`)}
            ${showToday ? html`<span class="bl-stamp${stampLeft ? ' bl-stamp--left' : ''}" style="left:${PAD + todayX}px">${stamp(`Today ${shortDate(now)}`)}</span>` : ''}
          </div>
          ${monthsList.map((m) => html`<span class="bl-rule" aria-hidden="true" style="left:${PAD + Math.max(0, xOf(m))}px"></span>`)}
          ${showToday ? html`<span class="bl-today" aria-hidden="true" style="left:${PAD + todayX}px"></span>` : ''}
          <ul class="bl-rows" style="width:${W}px">${rowsHtml}</ul>
        </div>
      </div>
      ${models.some((m) => m.recFrom || m.predFrom) ? stripLegend({ peak: anyPeak, predicted: anyPredicted }) : ''}
    </section>`;

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-plant]');
    if (b) editSeason(b.dataset.plant, year);
  });

  const yearSwitch = years.length > 1 ? el('div', { class: 'chips bl-years', role: 'group', 'aria-label': 'Season' },
    years.map((y) => el('button', {
      type: 'button', class: 'chip chip--year', 'aria-pressed': y === year ? 'true' : 'false',
      onclick: () => navigate(y === thisYear ? '#bloom' : `#bloom?year=${y}`, { replace: true }),
    }, String(y)))) : null;

  // up to three years sit beside the title, as in the mockup; a fourth gets its own row above the lede
  const yearsInView = !!yearSwitch && years.length > 3;
  if (yearsInView) { yearSwitch.classList.add('bl-years--row'); root.prepend(yearSwitch); }

  const markId = params.query && params.query.mark;
  return {
    title: 'Bloom',
    actions: yearsInView ? null : yearSwitch,
    fab: { label: 'Mark bloom', icon: 'mark', onClick: () => markBloom({ plantId: suggestPlant(models) }) },
    mounted(r) {
      const sc = r.querySelector('.bl-scroll');
      if (sc) {
        if (scrollMemo.has(year)) sc.scrollLeft = scrollMemo.get(year);
        else if (todayX != null) sc.scrollLeft = Math.max(0, PAD + todayX - sc.clientWidth * 0.45);
        sc.addEventListener('scroll', () => scrollMemo.set(year, sc.scrollLeft), { passive: true });
      }
      if (markId && !handled.has(params.hash)) {
        handled.add(params.hash);
        navigate(year === thisYear ? '#bloom' : `#bloom?year=${year}`, { replace: true });
        if (plants.some((p) => p.id === markId)) markBloom({ plantId: markId });
        else snack('That plant is not in the journal any more.');
      }
    },
  };
}

/** The plant most likely to need a mark today: peaking or opening soon, else in bloom, else the first row. */
function suggestPlant(models) {
  const pick = models.find((m) => m.noteKind === 'soon') || models.find((m) => m.inBloom) || models[0];
  return pick ? pick.plant.id : null;
}

/* ------------------------------------------------------------------ mark bloom sheet */

/** Which mark comes next for this season: opened, then peak, then ended. */
function nextKind(rec) {
  if (!rec || !rec.open) return 'open';
  if (!rec.peak) return 'peak';
  if (!rec.end) return 'end';
  return 'end';
}

/** Problems with putting `date` into `field` of a season row, in plain words; '' when it fits. */
function orderProblem(rec, field, date) {
  const o = field === 'open' ? date : rec && rec.open;
  const p = field === 'peak' ? date : rec && rec.peak;
  const e = field === 'end' ? date : rec && rec.end;
  if (field === 'open' && p && date > p) return `It can't open after its peak on ${shortDate(p)}. Pick an earlier day, or edit the season.`;
  if (field === 'open' && e && date > e) return `It can't open after it ended on ${shortDate(e)}. Pick an earlier day, or edit the season.`;
  if (field === 'peak' && o && date < o) return `The peak can't come before it opened on ${shortDate(o)}.`;
  if (field === 'peak' && e && date > e) return `The peak can't come after it ended on ${shortDate(e)}.`;
  if (field === 'end' && (p || o) && date < (p || o)) return `It can't end before ${p ? 'its peak' : 'it opened'} on ${shortDate(p || o)}.`;
  return '';
}

function plantOptions(plants, beds, selected) {
  const bedName = new Map(beds.map((b) => [b.id, b.name]));
  const groups = new Map();
  for (const b of beds) groups.set(b.id, []);
  const loose = [];
  for (const p of plants) (groups.has(p.bedId) ? groups.get(p.bedId) : loose).push(p);
  const opt = (p) => html`<option value="${p.id}"${p.id === selected ? raw(' selected') : ''}>${plantName(p)}</option>`;
  return html`${[...groups].filter(([, ps]) => ps.length).map(([id, ps]) => html`<optgroup label="${bedName.get(id)}">${ps.map(opt)}</optgroup>`)}${loose.length ? html`<optgroup label="No bed">${loose.map(opt)}</optgroup>` : ''}`;
}

/**
 * Open the mark-bloom sheet. plantId preselects a plant. Writes one field (open, peak or end) of that plant's
 * season row for the chosen date's year, and offers Undo.
 */
export async function markBloom({ plantId = null } = {}) {
  const [plants, blooms, beds] = await Promise.all([store.all('plants'), store.all('blooms'), store.all('beds')]);
  if (!plants.length) { snack('Add a plant first, on the Plants tab.'); return null; }
  const now = today();
  const byPlant = groupBlooms(blooms);
  const first = plants.find((p) => p.id === plantId) || plants[0];
  const recFor = (pid, y) => (byPlant.get(pid) || []).find((r) => +r.year === y) || null;
  const startRec = recFor(first.id, +now.slice(0, 4));
  const kind0 = nextKind(startRec);

  const body = html`
    <label class="field"><span class="field__label">Plant</span>
      <select class="input" name="plantId">${plantOptions(plants, beds, first.id)}</select>
      <span class="field__hint" data-hint></span></label>
    <fieldset class="field bl-what"><legend class="field__label">What happened</legend>
      <div class="choices">${Object.entries(KINDS).map(([k, v]) => html`<label><input type="radio" name="kind" value="${k}"${k === kind0 ? raw(' checked') : ''}><span class="chip">${v.word}</span></label>`)}</div>
    </fieldset>
    <label class="field"><span class="field__label">Day</span>
      <input class="input" type="date" name="date" value="${now}" max="${now}" required></label>
    <label class="field"><span class="field__label">Note for this season (optional)</span>
      <textarea class="input bl-note-input" name="note" rows="2" maxlength="500" placeholder="Shot it at 7 am from the fence side"></textarea></label>`;

  let saved = null;
  const res = await sheet({
    title: 'Mark bloom',
    body,
    actions: [
      { label: 'Cancel', value: null },
      {
        label: KINDS[kind0].mark, value: 'save', kind: 'primary',
        validate(d) {
          if (!d.plantId) return 'Pick a plant.';
          if (!isDate(d.date)) return 'Pick the day it happened.';
          if (d.date > now) return 'Marks are for what has happened. Pick today or an earlier day.';
          return orderProblem(recFor(d.plantId, +d.date.slice(0, 4)), d.kind || 'open', d.date);
        },
      },
    ],
    onOpen(bodyEl) {
      const form = bodyEl.closest('form');
      const sel = bodyEl.querySelector('[name=plantId]');
      const date = bodyEl.querySelector('[name=date]');
      const note = bodyEl.querySelector('[name=note]');
      const hint = bodyEl.querySelector('[data-hint]');
      const primary = form.querySelector('.sheet__actions .btn--primary');
      let kindTouched = false, noteTouched = false;
      const refresh = () => {
        const y = isDate(date.value) ? +date.value.slice(0, 4) : +now.slice(0, 4);
        const rows = byPlant.get(sel.value) || [];
        const rec = recFor(sel.value, y);
        const bits = rec ? [rec.open && `opened ${shortDate(rec.open)}`, rec.peak && `peak ${shortDate(rec.peak)}`, rec.end && `ended ${shortDate(rec.end)}`].filter(Boolean) : [];
        if (bits.length) hint.textContent = `${y} so far: ${listWords(bits)}.`;
        else {
          const p = predictSeason(rows, y);
          hint.textContent = p.open ? `Nothing marked in ${y} yet. Usually opens about ${shortDate(p.open)}.` : `Nothing marked in ${y} yet.`;
        }
        if (!kindTouched) {
          const k = nextKind(rec);
          const radio = bodyEl.querySelector(`[name=kind][value=${k}]`);
          if (radio) radio.checked = true;
        }
        if (!noteTouched) note.value = (rec && rec.note) || '';
        const k = (bodyEl.querySelector('[name=kind]:checked') || {}).value || 'open';
        primary.lastChild.textContent = KINDS[k].mark;
      };
      sel.addEventListener('change', refresh);
      date.addEventListener('change', refresh);
      note.addEventListener('input', () => { noteTouched = true; });
      bodyEl.querySelectorAll('[name=kind]').forEach((r) => r.addEventListener('change', () => { kindTouched = true; refresh(); }));
      refresh();
    },
  });
  if (!res || res.action !== 'save') return null;

  const { plantId: pid, date, note } = res.data;
  const kind = res.data.kind || 'open';
  const y = +date.slice(0, 4);
  const before = recFor(pid, y);
  const next = before ? { ...before } : { plantId: pid, year: y, open: null, peak: null, end: null };
  next[kind] = date;
  let alsoOpened = false;
  if (kind !== 'open' && !next.open) { next.open = date; alsoOpened = true; }
  const text = String(note || '').trim();
  if (text) next.note = text; else delete next.note;
  saved = await store.put('blooms', next);
  const plant = plants.find((p) => p.id === pid);
  snack(`${KINDS[kind].done}, ${shortDate(date)}${alsoOpened ? ' (opened set to the same day)' : ''}.`, {
    undo: () => (before ? store.put('blooms', before) : store.del('blooms', saved.id)),
  });
  return { plant, record: saved };
}

/* ------------------------------------------------------------------ edit one season */

/** Edit (or delete) one plant's season. With nothing recorded that year, opens the mark-bloom sheet instead. */
export async function editSeason(plantId, year) {
  const [plant, rows] = await Promise.all([store.get('plants', plantId), store.byIndex('blooms', 'plantId', plantId)]);
  if (!plant) return null;
  year = +year;
  const rec = rows.find((r) => +r.year === year);
  if (!rec) {
    if (year === +today().slice(0, 4)) return markBloom({ plantId });
    return null;
  }
  const now = today();
  const lo = `${year}-01-01`, hi = minD(`${year}-12-31`, now);
  const dateField = (name, label) => html`<label class="field"><span class="field__label">${label}</span>
    <input class="input" type="date" name="${name}" value="${rec[name] || ''}" min="${lo}" max="${hi}"></label>`;

  const res = await sheet({
    title: plantName(plant),
    body: html`
      <p class="meta bl-edit-intro">The <span class="date date--ink">${year}</span> season. Clear a day to take that mark off.</p>
      <div class="bl-edit-dates">${dateField('open', 'Opened')}${dateField('peak', 'Peak')}${dateField('end', 'Ended')}</div>
      <label class="field"><span class="field__label">Note for this season (optional)</span>
        <textarea class="input" name="note" rows="2" maxlength="500">${rec.note || ''}</textarea></label>
      <a class="btn btn--quiet bl-plant-link" href="#plant/${plant.id}">${icon('sprout', { size: 'md' })}Open the plant page</a>`,
    actions: [
      { label: 'Delete season', value: 'delete', kind: 'danger', icon: 'trash' },
      {
        label: 'Save', value: 'save', kind: 'primary',
        validate(d) {
          for (const k of ['open', 'peak', 'end']) {
            if (d[k] && !isDate(d[k])) return 'One of the days is not a full date.';
            if (d[k] && d[k].slice(0, 4) !== String(year)) return `Keep the days in ${year}.`;
            if (d[k] && d[k] > now) return 'Marks are for what has happened. Pick today or an earlier day.';
          }
          if (!d.open && !d.peak && !d.end) return 'All three days are empty. To remove the season, use Delete season.';
          if (!d.open) return 'Add the day it opened, or clear the other days.';
          if (d.peak && d.peak < d.open) return 'The peak comes before the opening day. Check the two days.';
          if (d.end && d.end < (d.peak || d.open)) return `It ends before ${d.peak ? 'its peak' : 'it opened'}. Check the days.`;
          return '';
        },
      },
    ],
  });
  if (!res) return null;
  const before = { ...rec };
  if (res.action === 'delete') {
    await store.del('blooms', rec.id);
    snack(`Deleted the ${year} season for ${plant.name}.`, { undo: () => store.put('blooms', before) });
    return null;
  }
  const d = res.data;
  const next = { ...rec, open: d.open || null, peak: d.peak || null, end: d.end || null };
  const text = String(d.note || '').trim();
  if (text) next.note = text; else delete next.note;
  const changed = ['open', 'peak', 'end', 'note'].some((k) => (next[k] || null) !== (rec[k] || null));
  if (!changed) return rec;
  const saved = await store.put('blooms', next);
  snack(`Saved the ${year} season for ${plant.name}.`, { undo: () => store.put('blooms', before) });
  return saved;
}

