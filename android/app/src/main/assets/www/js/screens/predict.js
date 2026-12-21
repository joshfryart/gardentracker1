// Garden Journal — bloom prediction (UI2). Pure helpers: no DOM, no store, safe to import anywhere (and in node).
//
// Input is a plant's bloom log: store `blooms` rows {plantId, year, open, peak, end}, dates "YYYY-MM-DD" or null.
// Pass ONE plant's rows. Years are compared by "season day" (day of the year with Feb 29 folded onto Feb 28),
// so Jul 26 is the same season day in 2024 and 2026.
//
//   seasonDay('2026-07-26')                → 206           (Jan 1 = 0; Mar 1 is always 59)
//   onSeasonDay(2026, 206)                 → '2026-07-26'
//   typicalBloom(rows, { before: 2026 })   → { open, peakAfter, endAfter, from, to, years } or null
//        open/from/to are season days (average, earliest, latest opening); peakAfter/endAfter are days after opening.
//   predictSeason(rows, 2026, thisYearRow?) → { year, open, peak, end, from, to, years, basis, anchored }
//        Dates expected for that year, from the years before it only. When this year's row already has `open`
//        (or `peak`), the rest is counted on from the real date, so "peak about Jul 24" follows a late or early start.
//        basis: 'average' (2+ years) · 'single' (1 year: last year's dates moved to this year) · 'none' (no history;
//        open/peak/end are null unless the row gave them).
//   nextBloom(rows, today)                 → the season to look forward to: this year's if it has not ended
//        (and is not long overdue), else next year's. Same shape as predictSeason plus { record, opened }.
//   bloomState(row, prediction, today)     → { state: 'waiting'|'open'|'over', day?, opens?, inDays?, peak?, peaked? }
//        day = "day 8" counting the opening day as day 1.

import { addDays, daysBetween } from '../ui.js';

const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334]; // non-leap month starts
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const valid = (d) => typeof d === 'string' && DATE.test(d);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Day of the season for a "YYYY-MM-DD": Jan 1 = 0, Feb 29 counts as Feb 28. Null for anything else. */
export function seasonDay(date) {
  const m = valid(date) && DATE.exec(date);
  if (!m) return null;
  const mo = +m[2] - 1, d = +m[3];
  return CUM[mo] + Math.min(d, mo === 1 ? 28 : 31) - 1;
}

/** "YYYY-MM-DD" for season day n (rounded) in `year`; puts the leap day back so Mar 1 stays Mar 1. */
export function onSeasonDay(year, n) {
  let k = Math.round(n);
  if (isLeap(year) && k >= 59) k += 1;
  return addDays(`${year}-01-01`, k);
}

/** Rows that belong to a season and have at least one usable date, oldest first. */
function seasons(rows, before) {
  return (rows || [])
    .filter((r) => r && Number.isFinite(+r.year) && (before == null || +r.year < before))
    .filter((r) => valid(r.open) || valid(r.peak) || valid(r.end))
    .sort((a, b) => a.year - b.year);
}

/**
 * What a typical season looks like for this plant, from its log (optionally only years before `before`).
 * Null when no year has an opening date. Durations come only from years that recorded both ends of them.
 */
export function typicalBloom(rows, { before = null } = {}) {
  const list = seasons(rows, before);
  const opens = [], toPeak = [], toEnd = [], peakToEnd = [];
  for (const r of list) {
    const o = seasonDay(r.open), p = seasonDay(r.peak), e = seasonDay(r.end);
    if (o != null) opens.push(o);
    if (o != null && p != null && p >= o) toPeak.push(p - o);
    if (o != null && e != null && e >= o) toEnd.push(e - o);
    if (p != null && e != null && e >= p) peakToEnd.push(e - p);
  }
  if (!opens.length) return null;
  const peakAfter = toPeak.length ? Math.round(mean(toPeak)) : null;
  let endAfter = toEnd.length ? Math.round(mean(toEnd)) : null;
  if (endAfter == null && peakAfter != null && peakToEnd.length) endAfter = peakAfter + Math.round(mean(peakToEnd));
  return {
    open: Math.round(mean(opens)),
    peakAfter,
    endAfter: endAfter != null && peakAfter != null ? Math.max(endAfter, peakAfter) : endAfter,
    peakToEnd: peakToEnd.length ? Math.round(mean(peakToEnd)) : null,
    from: Math.min(...opens),
    to: Math.max(...opens),
    years: opens.length,
  };
}

/**
 * Expected dates for `year`, from the years before it. `actual` is that year's own row (or {open, peak}) if any:
 * real dates always win, and the missing ones are counted on from them.
 */
export function predictSeason(rows, year, actual = null) {
  year = +year;
  const t = typicalBloom(rows, { before: year });
  const realOpen = actual && valid(actual.open) ? actual.open : null;
  const realPeak = actual && valid(actual.peak) ? actual.peak : null;
  const realEnd = actual && valid(actual.end) ? actual.end : null;
  const out = { year, open: realOpen, peak: realPeak, end: realEnd, from: null, to: null, years: 0, basis: 'none', anchored: !!(realOpen || realPeak) };
  if (!t) return out;
  out.years = t.years;
  out.basis = t.years >= 2 ? 'average' : 'single';
  out.from = onSeasonDay(year, t.from);
  out.to = onSeasonDay(year, t.to);
  if (!out.open) out.open = realPeak && t.peakAfter != null ? addDays(realPeak, -t.peakAfter) : onSeasonDay(year, t.open);
  if (realPeak && out.open > realPeak) out.open = realPeak;
  if (!out.peak && t.peakAfter != null) out.peak = addDays(out.open, t.peakAfter);
  if (!out.end) {
    if (realPeak && t.peakToEnd != null) out.end = addDays(realPeak, t.peakToEnd);
    else if (t.endAfter != null) out.end = addDays(out.open, t.endAfter);
  }
  // keep the order open <= peak <= end whatever the log says
  if (out.peak && out.peak < out.open) out.peak = out.open;
  if (out.end && out.end < (out.peak || out.open)) out.end = out.peak || out.open;
  return out;
}

/**
 * The season worth looking forward to on `today`: this year's while it is still to come or under way,
 * otherwise next year's. A season that never got marked is treated as missed 3 weeks after its expected end.
 */
export function nextBloom(rows, today) {
  const y = +String(today).slice(0, 4);
  const record = (rows || []).find((r) => +r.year === y) || null;
  const thisYear = predictSeason(rows, y, record);
  const opened = !!(record && valid(record.open) && record.open <= today);
  const ended = !!(record && valid(record.end) && record.end <= today);
  // how long ago this year's season should have finished (negative while it is still due or under way)
  const due = thisYear.end || (thisYear.open && addDays(thisYear.open, opened ? 60 : 30));
  const overBy = due ? daysBetween(due, today) : -1;
  if (!ended && overBy <= 21) return { ...thisYear, record, opened };
  return { ...predictSeason(rows, y + 1), record: null, opened: false };
}

/** Where a plant stands on `today`, from this year's row and its prediction. */
export function bloomState(row, prediction, today) {
  if (row && valid(row.end) && row.end <= today) return { state: 'over', ended: row.end };
  if (row && valid(row.open) && row.open <= today) {
    return {
      state: 'open',
      day: daysBetween(row.open, today) + 1,
      peaked: valid(row.peak) && row.peak <= today,
      peak: (row && valid(row.peak) ? row.peak : prediction && prediction.peak) || null,
    };
  }
  const opens = (prediction && prediction.open) || null;
  return { state: 'waiting', opens, inDays: opens ? daysBetween(today, opens) : null };
}
