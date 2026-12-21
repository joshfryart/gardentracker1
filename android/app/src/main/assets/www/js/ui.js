// Garden Journal — UI helpers (lead). See FOUNDATION.md.
// No imports: safe to load anywhere (and in node for tests; DOM is only touched inside functions).

/* ------------------------------------------------------------------ escaping + templates */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape text for HTML (content or attribute). null/undefined/false → ''. */
export function esc(v) {
  if (v == null || v === false) return '';
  return String(v).replace(/[&<>"']/g, (c) => ESC[c]);
}
export const h = esc; // TEAM.md name

class Raw {
  constructor(s) { this.s = String(s); }
  toString() { return this.s; }
}
/** Mark a string as already-safe HTML so `html` will not escape it. Never pass user text. */
export function raw(s) { return s instanceof Raw ? s : new Raw(s == null ? '' : s); }

function part(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}
/**
 * Tagged template that escapes every interpolation.
 *   root.innerHTML = html`<h2>${plant.name}</h2>${rows.map(r => html`<li>${r.title}</li>`)}`;
 * Nested html`` results, raw() values and icon() output pass through; arrays are joined;
 * null/undefined/false render as nothing.
 */
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}

/** Small element builder: el('button', {class:'btn', onclick: fn, 'aria-label':'Back'}, 'text' | Node | Raw | [..]). */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else if (c instanceof Raw) node.insertAdjacentHTML('beforeend', c.s);
    else if (typeof Node !== 'undefined' && c instanceof Node) node.appendChild(c);
    else node.appendChild(document.createTextNode(String(c)));
  };
  children.forEach(add);
  return node;
}

/* ------------------------------------------------------------------ dates (local time, never UTC) */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const p2 = (n) => String(n).padStart(2, '0');

/** Date → "YYYY-MM-DD" in local time. */
export function ymd(d) { return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; }
/** Today in local time as "YYYY-MM-DD". */
export function today() { return ymd(new Date()); }
/** "YYYY-MM-DD" (or Date, or ISO string) → Date at local noon (noon dodges DST edges). */
export function parseDate(v) {
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate(), 12);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12);
  const d = new Date(v);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
}
/** addDays("2026-07-21", 3) → "2026-07-24". Negative n goes back. */
export function addDays(dateStr, n) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
/** Whole days from a to b (b - a). daysBetween("2026-07-20","2026-07-21") → 1. */
export function daysBetween(a, b) {
  const x = parseDate(a), y = parseDate(b);
  return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 86400000);
}
/** "Jul 21" */
export function shortDate(v) { const d = parseDate(v); return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`; }
/** "Fri Jul 24" */
export function dayDate(v) { const d = parseDate(v); return `${DAYS[d.getDay()].slice(0, 3)} ${shortDate(d)}`; }
/** "Tuesday, July 21" */
export function longDate(v) { const d = parseDate(v); return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`; }
/** "Jul 21, 2025" — for dates in another year. */
export function shortDateYear(v) { const d = parseDate(v); return `${shortDate(d)}, ${d.getFullYear()}`; }
/** "7:40 am" from an ISO timestamp or Date. */
export function timeOfDay(v) {
  const d = v instanceof Date ? v : new Date(v);
  const hr = d.getHours();
  return `${hr % 12 || 12}:${p2(d.getMinutes())} ${hr < 12 ? 'am' : 'pm'}`;
}
/** "8 am", "12 pm" for an hour 0–23 (reminder hour setting). */
export function hourLabel(hr) { return `${hr % 12 || 12} ${hr < 12 ? 'am' : 'pm'}`; }
/**
 * How a due date reads next to today: "1 day overdue", "3 days overdue", "Due today", "Tomorrow", "In 4 days".
 * relativeDue("2026-07-20", "2026-07-21") → "1 day overdue"
 */
export function relativeDue(dateStr, from = today()) {
  const n = daysBetween(from, dateStr);
  if (n < 0) return `${-n} day${n === -1 ? '' : 's'} overdue`;
  if (n === 0) return 'Due today';
  if (n === 1) return 'Tomorrow';
  return `In ${n} days`;
}
/** How a past date reads: "today", "yesterday", "3 days ago". */
export function relativePast(dateStr, from = today()) {
  const n = daysBetween(dateStr, from);
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  return `${n} days ago`;
}
/** One formatter for all styles: formatDate(d, 'short'|'day'|'long'|'year'|'time'). */
export function formatDate(v, style = 'short') {
  return { short: shortDate, day: dayDate, long: longDate, year: shortDateYear, time: timeOfDay }[style](v);
}

/* ------------------------------------------------------------------ care words (one voice everywhere) */

/** Words and icon per reminder kind. KIND.water.done → "Watered". */
export const KIND = {
  water: { verb: 'Water', done: 'Watered', todo: 'to water', icon: 'drop' },
  feed: { verb: 'Feed', done: 'Fed', todo: 'to feed', icon: 'feed' },
  other: { verb: 'Do', done: 'Done', todo: 'other', icon: 'check' },
};
/** intervalText(1) → "daily", 7 → "weekly", 30 → "monthly", 4 → "every 4 days". */
export function intervalText(everyDays) {
  const n = Number(everyDays);
  if (n === 1) return 'daily';
  if (n === 7) return 'weekly';
  if (n >= 28 && n <= 31) return 'monthly';
  return `every ${n} days`;
}
/** reminderTitle({kind:'water', everyDays:3}) → "Water every 3 days"; kind 'other' uses its label ("Deadhead weekly"). */
export function reminderTitle(r) {
  const verb = r.kind === 'other' ? (r.label || 'Job') : KIND[r.kind].verb;
  return `${verb} ${intervalText(r.everyDays)}`;
}
/** What the stamp and snackbar say when it is done: "Watered", "Fed", or the label for 'other'. */
export function doneWord(r) { return r.kind === 'other' ? 'Done' : (KIND[r.kind] || KIND.other).done; }
/** careSummary(reminders) → "3 to water, 1 to feed" (adds "2 other jobs"); "" when the list is empty. */
export function careSummary(reminders) {
  const n = { water: 0, feed: 0, other: 0 };
  for (const r of reminders) n[r.kind in n ? r.kind : 'other']++;
  const parts = [];
  if (n.water) parts.push(`${n.water} to water`);
  if (n.feed) parts.push(`${n.feed} to feed`);
  if (n.other) parts.push(`${n.other} other job${n.other === 1 ? '' : 's'}`);
  return parts.join(', ');
}
/** Display name: plantName({name:'Bee balm', cultivar:'Jacob Cline'}) → "Bee balm ‘Jacob Cline’". */
export function plantName(p) {
  if (!p) return '';
  return p.cultivar ? `${p.name} ‘${p.cultivar}’` : p.name;
}

/* ------------------------------------------------------------------ icons: 24px, 2px stroke, round caps */

const ICONS = {
  drop: '<path d="M12 3.5c3.5 4.5 6 7.5 6 10.5a6 6 0 0 1-12 0c0-3 2.5-6 6-10.5z"/>',
  can: '<path d="M7 10h8v9H7zM15 12l5-3M20 9l1.5 1.5M19 7.5L21.5 10M7 12H5a2 2 0 0 0 0 4h2M9 10V7.5h4V10"/>',
  feed: '<path d="M7 8h10l-1 12H8zM9 8V5h6v3M10 13h4"/>',
  sprout: '<path d="M12 21v-9M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 14c0-4 3-6 7-6 0 4-3 6-7 6z"/>',
  bud: '<path d="M12 21v-7M12 14c-3 0-4.5-2.5-4.5-5.5C7.5 6 9.5 4 12 3c2.5 1 4.5 3 4.5 5.5 0 3-1.5 5.5-4.5 5.500zM12 3v6M8 18c1.5-1 2.7-1 4 0"/>',
  flower: '<circle cx="12" cy="9" r="2.2"/><path d="M12 6.800c-1-2.3-.3-3.8 0-3.800s1 1.5 0 3.800zM14.1 8.300c1.9-1.6 3.6-1.4 3.7-1.100s-1 1.6-3.2 2.800zM13.3 10.800c2.3.9 3 2.4 2.8 2.700s-1.8.2-3.7-1.400zM10.7 10.800c-2.3.9-3 2.4-2.8 2.700s1.8.2 3.7-1.400zM9.9 8.300C8 6.7 6.3 6.9 6.2 7.200s1 1.6 3.2 2.800zM12 13.500V21M12 18c1.5-1.6 3-2 4.5-1.5"/>',
  mark: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" class="solid"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 16l4.5-5 3.5 3.5 2.5-2.500L20 16"/><circle cx="15.5" cy="9" r="1.2"/>',
  star: '<path d="M12 2.800l2.8 5.8 6.3.9-4.6 4.4 1.1 6.300L12 17.200l-5.6 3 1.1-6.3-4.6-4.4 6.3-.900z"/>',
  check: '<path d="M5 12.500l4.5 4.500L19 7.5"/>',
  snooze: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.500V13l2.5 2M5 4L3 6M19 4l2 2"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.500V12l3 2.5"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  more: '<circle cx="12" cy="5.5" r="1.2" class="solid"/><circle cx="12" cy="12" r="1.2" class="solid"/><circle cx="12" cy="18.5" r="1.2" class="solid"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  settings: '<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  strip: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><circle cx="7.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="2.2" class="solid"/><circle cx="16.5" cy="12" r="1.6"/>',
  print: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 16h16M7 13l3-4 3 3 2-2 2 3"/>',
  printer: '<path d="M7 8V4h10v4M7 17H5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-2M7 14h10v6H7z"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  edit: '<path d="M5 19l1-4L16.5 4.500l3 3L9 18zM14.5 6.500l3 3"/>',
  download: '<path d="M12 4v11M7 10.500l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9.500l5-5 5 5M5 20h14"/>',
  share: '<circle cx="6.5" cy="12" r="2.5"/><circle cx="17" cy="6" r="2.5"/><circle cx="17" cy="18" r="2.5"/><path d="M8.7 10.800l6.1-3.500M8.7 13.200l6.1 3.5"/>',
  bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.500h-15zM10 20.500h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  bed: '<path d="M3 17h18M5 17v-4h14v4M8 13c0-3 1-5 4-6 3 1 4 3 4 6"/>',
};
/** Names available to icon(). */
export const iconNames = Object.keys(ICONS);

/**
 * Inline stroke SVG. icon('drop') · icon('check', {size:'sm'}) (16px) · {size:'md'} (20px) · {label:'Overdue'} for a
 * meaningful icon (otherwise aria-hidden; put the words on the button's aria-label). Returns raw HTML for html``.
 */
export function icon(name, { size, label, cls } = {}) {
  const body = ICONS[name] || ICONS.mark;
  const c = `icon${size ? ` icon--${size}` : ''}${cls ? ` ${esc(cls)}` : ''}`;
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return raw(`<svg class="${c}" viewBox="0 0 24 24" ${a11y} focusable="false">${body}</svg>`);
}

const freshStar = { id: '', until: 0 };
/** Call right after starring a photo: its star presses on once in the next render, like the date stamp. */
export function starFresh(id) { freshStar.id = String(id || ''); freshStar.until = Date.now() + 1500; }

const STAR_PATH = 'M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.900z';
/**
 * Foil star toggle button (48px hit area). on → gold sticker tilted 8°, off → dashed ink outline, upright.
 *   html`<div class="print-tile">…${starButton(photo.starred, {label: 'Bee balm, Jul 19', id: photo.id})}</div>`
 * Renders <button class="star" data-star="ID" aria-pressed>. Toggle it in your click handler (delegate on [data-star]).
 */
export function starButton(on, { label = '', id = '', large = false } = {}) {
  const fresh = on && id && id === freshStar.id && Date.now() < freshStar.until;
  if (fresh) freshStar.until = Math.min(freshStar.until, Date.now() + 300); // this render only (lead print and its strip tile both press)
  const text = on ? `Starred for printing${label ? `: ${label}` : ''}. Remove star` : `Star for printing${label ? `: ${label}` : ''}`;
  return raw(`<button type="button" class="star${large ? ' star--lg' : ''}${fresh ? ' star--fresh' : ''}" aria-pressed="${on ? 'true' : 'false'}" aria-label="${esc(text)}"${id ? ` data-star="${esc(id)}"` : ''}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${STAR_PATH}"/></svg></button>`);
}

/** Rubber stamp box: stamp('Watered Jul 21') · {left:true} tilts the other way · {onPhoto:true} gets a paper ground · {fresh:true} plays the press once. */
export function stamp(text, { left = false, onPhoto = false, fresh = false } = {}) {
  return raw(`<span class="stamp${left ? ' stamp--left' : ''}${onPhoto ? ' stamp--on-photo' : ''}${fresh && !left ? ' stamp--fresh' : ''}">${esc(text)}</span>`);
}

/* ------------------------------------------------------------------ colour helpers for bloom marks */

function rgb(hex) {
  let s = String(hex || '').replace('#', '');
  if (s.length === 3) s = s.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(s)) s = '5E5142';
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}
const toHex = (c) => '#' + c.map((v) => p2(Math.round(v).toString(16))).join('').toUpperCase();
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
/** WCAG contrast ratio of two hex colours. */
export function contrast(a, b) {
  const x = lum(rgb(a)), y = lum(rgb(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** True when the dark theme is showing. */
export function isDark() {
  if (typeof document === 'undefined') return false;
  const t = document.documentElement.dataset.theme;
  if (t) return t === 'dark';
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}
/**
 * A flower colour made safe to draw on label paper: { fill, stroke, edged }.
 * fill is the plant's own colour; stroke is the same colour pulled toward ink until it shows 3:1 on paper
 * (so white phlox gets an ink edge, gold daylily a darker gold one). edged = the fill itself was too pale.
 */
export function markColors(hex, dark = isDark()) {
  const paper = dark ? '#43382C' : '#F6F1E4';
  const ink = dark ? [241, 232, 214] : [94, 81, 66];
  const fill = toHex(rgb(hex));
  const edged = contrast(fill, paper) < 3;
  let c = rgb(hex), t = 0;
  while (contrast(toHex(c), paper) < 3 && t < 1) {
    t += 0.1;
    c = rgb(hex).map((v, i) => v + (ink[i] - v) * t);
  }
  return { fill, stroke: toHex(c), edged };
}

/**
 * The bloom strip: one punched circle per week.
 *   bloomStrip(['off','off','on','on','pred','pred','pred'], { color: plant.color, ring: 3, label: 'Opened Jul 14, peak about Jul 24' })
 * States: 'off' hole · 'on' in bloom (recorded) · 'peak' recorded peak week (larger) · 'pred' predicted (dashed, pale)
 * · 'pred-peak' predicted peak week (larger, dashed). opts.ring = index that gets a dashed ring ("peak expected here").
 * opts.step (px between weeks, default 18), opts.height (default 20), opts.r (default 5). Returns raw SVG.
 */
export function bloomStrip(weeks, { color = '#5E5142', label = '', ring = -1, step = 18, height = 20, r = 5 } = {}) {
  const { fill, stroke, edged } = markColors(color);
  const cy = height / 2, cx = (i) => step / 2 + i * step, big = r + 2.5;
  const isOn = (s) => s === 'on' || s === 'peak', isPred = (s) => s === 'pred' || s === 'pred-peak';
  let out = '';
  // connecting lines first, so the circles sit on top
  for (let i = 0; i < weeks.length - 1; i++) {
    const a = weeks[i], b = weeks[i + 1];
    if (a === 'off' || b === 'off') continue;
    const solid = isOn(a) && isOn(b);
    out += `<path class="line${solid ? '' : ' line--pred'}" d="M${cx(i)} ${cy}H${cx(i + 1)}"/>`;
  }
  weeks.forEach((s, i) => {
    if (s === 'off') out += `<circle class="off" cx="${cx(i)}" cy="${cy}" r="3"/>`;
    else if (isPred(s)) out += `<circle class="pred" cx="${cx(i)}" cy="${cy}" r="${s === 'pred-peak' ? big : r}"/>`;
    else out += `<circle class="on${edged ? ' edge' : ''}" cx="${cx(i)}" cy="${cy}" r="${s === 'peak' ? big : r}"/>`;
    if (i === ring) out += `<circle class="ring" cx="${cx(i)}" cy="${cy}" r="${r + 3.5}"/>`;
  });
  const w = step * weeks.length;
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return raw(`<svg class="strip" width="${w}" height="${height}" viewBox="0 0 ${w} ${height}" style="--c:${fill};--cs:${stroke}" ${a11y}>${out}</svg>`);
}
/**
 * The legend under a chart: In bloom, Peak week, Predicted. Leave out a mark the chart does not draw:
 *   stripLegend({ predicted: false })   a past year, where nothing is predicted · also { peak: false }
 */
export function stripLegend({ bloom = true, peak = true, predicted = true } = {}) {
  const marks = [];
  if (bloom) marks.push('<span><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.5" fill="currentColor"/></svg>In bloom</span>');
  if (peak) marks.push('<span><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="currentColor"/></svg>Peak week</span>');
  if (predicted) marks.push('<span><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2"/></svg>Predicted</span>');
  return raw(`<div class="strip-legend">${marks.join('')}</div>`);
}

/**
 * Drawn flower for a plant with no photo yet: blurred green ground, one bloom in the plant's colour.
 *   html`<a class="print">…${flowerArt(plant.color, { cls: 'print__img' })}</a>` · {cls:'thumb'} for the 48px row thumb.
 * Stretches to its box (set width/height or aspect-ratio in CSS).
 */
export function flowerArt(color = '#C9607E', { cls = '', label = '' } = {}) {
  const base = rgb(color);
  const shade = toHex(base.map((v) => v * 0.78)), light = toHex(base.map((v) => v + (255 - v) * 0.35)), c = toHex(base);
  const petals = [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cy="-17" rx="9.5" ry="17" transform="rotate(${a})"/>`).join('');
  const inner = [30, 90, 150, 210, 270, 330].map((a) => `<ellipse cy="-11" rx="6" ry="11" transform="rotate(${a})"/>`).join('');
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return raw(`<svg class="${esc(cls)}" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" ${a11y} focusable="false"><rect width="100" height="100" fill="#3B5A2B"/><ellipse cx="16" cy="22" rx="34" ry="22" fill="#56773A" opacity=".75"/><ellipse cx="90" cy="82" rx="38" ry="28" fill="#243A1C" opacity=".8"/><ellipse cx="84" cy="8" rx="28" ry="14" fill="#6F8F48" opacity=".6"/><path d="M50 56C52 72 49 86 46 100" stroke="#2C4620" stroke-width="3.5" fill="none"/><path d="M49 80c-9-7-19-6-27 1 9 6 19 6 27-1z" fill="#4D6E2C"/><g transform="translate(50 44)"><g fill="${shade}">${petals}</g><g fill="${c}">${inner}</g><circle r="6.5" fill="${light}"/><circle r="3" fill="${shade}"/></g></svg>`);
}

/* ------------------------------------------------------------------ bottom sheet */

let openSheet = null; // { dialog, close(result) }

/** True while a sheet is showing. */
export function sheetOpen() { return !!openSheet; }
/** Close the open sheet as if dismissed (its promise resolves null). Returns true if one was open. */
export function closeSheet() {
  if (!openSheet) return false;
  openSheet.close(null);
  return true;
}

function fill(node, content) {
  if (content == null) return;
  if (typeof Node !== 'undefined' && content instanceof Node) node.appendChild(content);
  else node.insertAdjacentHTML('beforeend', String(content)); // strings must come from html`` (escaped)
}

/**
 * Bottom sheet. Resolves when it closes:
 *   null                      dismissed (close button, scrim tap, Back)
 *   { action, data, form }    an action button was pressed; data = every named field in the body as an object
 *
 *   const res = await sheet({
 *     title: 'Add plant',
 *     body: html`<label class="field"><span class="field__label">Name</span><input class="input" name="name" required></label>`,
 *     actions: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save', kind: 'primary',
 *                 validate: (data) => data.name.trim() ? '' : 'Give the plant a name.' }],
 *     onOpen(body, close) { ... wire up anything dynamic; close(result) closes early ... },
 *   });
 *   if (res?.action === 'save') await put('plants', { name: res.data.name });
 *
 * actions[].kind: 'primary' | 'secondary' (default) | 'danger' | 'water'. An action with value null dismisses.
 * validate(data, form) may be async; return a message to keep the sheet open and show it in rust.
 * Checkboxes come back as booleans; several fields with the same name come back as an array.
 */
export function sheet({ title = '', body = '', actions = [], onOpen = null, dismissable = true } = {}) {
  closeSheet();
  // whatever had focus gets it back when the sheet closes (or the view, if a re-render replaced it)
  const opener = typeof document !== 'undefined' ? document.activeElement : null;
  return new Promise((resolve) => {
    const layer = document.getElementById('sheet-layer') || document.body;
    const dialog = el('dialog', { class: 'sheet', 'aria-labelledby': 'sheet-title' });
    const form = el('form', { class: 'sheet__form', method: 'dialog', novalidate: true });
    const head = el('div', { class: 'sheet__head' },
      el('h2', { class: 'sheet__title', id: 'sheet-title', tabindex: '-1' }, title),
      dismissable ? el('button', { type: 'button', class: 'btn btn--icon btn--plain', 'aria-label': 'Close', onclick: () => done(null) }, icon('close')) : null);
    const bodyEl = el('div', { class: 'sheet__body' });
    fill(bodyEl, body);
    const err = el('p', { class: 'sheet__error', role: 'alert', hidden: true });
    form.append(head, bodyEl, err);

    let settled = false;
    function done(result) {
      if (settled) return;
      settled = true;
      if (openSheet && openSheet.dialog === dialog) openSheet = null;
      try { dialog.close(); } catch { /* not open */ }
      dialog.remove();
      if (!openSheet) {
        const back = opener && opener !== document.body && opener.isConnected ? opener : document.getElementById('view');
        if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
      }
      resolve(result);
    }
    function collect() {
      const data = {};
      for (const f of form.elements) {
        if (!f.name || f.disabled) continue;
        let v;
        if (f.type === 'checkbox') v = f.checked;
        else if (f.type === 'radio') { if (!f.checked) { if (!(f.name in data)) data[f.name] = ''; continue; } v = f.value; }
        else if (f.type === 'file') v = f.files;
        else v = f.value;
        if (f.type !== 'radio' && f.name in data) data[f.name] = [].concat(data[f.name], v);
        else data[f.name] = v;
      }
      return data;
    }
    async function press(a, btn) {
      if (a.value == null) return done(null);
      const data = collect();
      if (a.validate) {
        btn.disabled = true;
        let msg = '';
        try { msg = await a.validate(data, form); } catch (e) { msg = (e && e.message) || 'That did not work.'; }
        btn.disabled = false;
        if (msg) { err.textContent = msg; err.hidden = false; return; }
      }
      done({ action: a.value, data, form });
    }
    if (actions.length) {
      const bar = el('div', { class: 'sheet__actions' });
      let primary = null;
      for (const a of actions) {
        const kind = a.kind || 'secondary';
        const b = el('button', { type: kind === 'primary' ? 'submit' : 'button', class: `btn btn--${kind}` }, a.icon ? icon(a.icon, { size: 'md' }) : null, a.label);
        if (kind === 'primary') primary = { a, b };
        else b.addEventListener('click', () => press(a, b));
        bar.append(b);
      }
      form.append(bar);
      form.addEventListener('submit', (e) => { e.preventDefault(); if (primary) press(primary.a, primary.b); });
    } else {
      form.addEventListener('submit', (e) => e.preventDefault());
    }
    dialog.append(form);
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); if (dismissable) done(null); });
    dialog.addEventListener('keydown', (e) => { // keep Tab inside the sheet
      if (e.key !== 'Tab') return;
      const f = [...dialog.querySelectorAll('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
        .filter((x) => !x.disabled && !x.hidden && x.getClientRects().length);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || !dialog.contains(a) || a === dialog.querySelector('.sheet__title'))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (a === last || !dialog.contains(a))) { e.preventDefault(); first.focus(); }
    });
    dialog.addEventListener('click', (e) => { if (e.target === dialog && dismissable) done(null); }); // scrim tap
    layer.append(dialog);
    openSheet = { dialog, close: done };
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    const first = bodyEl.querySelector('[autofocus]');
    (first || head.querySelector('.sheet__title')).focus({ preventScroll: true });
    if (onOpen) onOpen(bodyEl, done);
  });
}

/**
 * Yes/no sheet. Resolves true only when the confirm button is pressed.
 *   if (await confirmSheet({ title: 'Delete this photo?', text: 'It comes off the plant page and out of Print picks.', confirmLabel: 'Delete photo', danger: true })) …
 */
export async function confirmSheet({ title, text = '', confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false } = {}) {
  const res = await sheet({
    title,
    body: text ? html`<p>${text}</p>` : '',
    actions: [{ label: cancelLabel, value: null }, { label: confirmLabel, value: 'yes', kind: danger ? 'danger' : 'primary' }],
  });
  return !!res && res.action === 'yes';
}
export { confirmSheet as confirm }; // TEAM.md name

/**
 * A short list of choices (overflow menu). Resolves the chosen value, or null.
 *   const pick = await menuSheet({ title: 'Bee balm', items: [{ label: 'Edit plant', icon: 'edit', value: 'edit' }, { label: 'Delete plant', icon: 'trash', value: 'delete', danger: true }] });
 */
export function menuSheet({ title = '', items = [] } = {}) {
  const list = el('div', { class: 'menu', role: 'group' });
  return sheet({
    title,
    body: list,
    onOpen(_body, close) {
      for (const it of items) {
        list.append(el('button', { type: 'button', class: `menu__item${it.danger ? ' is-danger' : ''}`, onclick: () => close({ action: it.value }) },
          it.icon ? icon(it.icon) : null, it.label));
      }
    },
  }).then((r) => (r ? r.action : null));
}

/* ------------------------------------------------------------------ snackbar */

let snackTimer = 0;
/**
 * One snackbar at a time, above the nav. The FAB steps up out of its way.
 *   snack('Watered.', { undo: () => undoDone(done.id) })
 * undo: a function → shows an Undo button. duration ms (default 6000 with undo, 3500 without).
 */
export function snack(text, { undo = null, duration } = {}) {
  const layer = document.getElementById('snack-layer');
  const app = document.getElementById('app');
  if (!layer) return;
  clearTimeout(snackTimer);
  layer.replaceChildren();
  const hide = () => {
    clearTimeout(snackTimer);
    layer.replaceChildren();
    if (app) app.classList.remove('has-snack');
  };
  const bar = el('div', { class: 'snack' }, el('span', { class: 'snack__text' }, text),
    typeof undo === 'function' ? el('button', { type: 'button', class: 'snack__undo', onclick: async () => { hide(); await undo(); } }, 'Undo') : null);
  layer.append(bar);
  if (app) {
    app.style.setProperty('--snack-lift', `${bar.offsetHeight + 8}px`);
    app.classList.add('has-snack');
  }
  snackTimer = setTimeout(hide, duration || (undo ? 6000 : 3500));
  return hide;
}

/**
 * Empty state on a piece of label paper. Say what to do, plainly.
 *   emptyState({ title: 'No picks yet.', text: 'Star a photo on any plant page.', actions: html`<a class="btn btn--primary" href="#plants">Go to plants</a>` })
 */
export function emptyState({ title, text = '', actions = '' } = {}) {
  return html`<div class="empty"><p class="empty__title">${title}</p>${text ? html`<p class="empty__text">${text}</p>` : ''}${actions ? html`<div class="empty__actions">${actions}</div>` : ''}</div>`;
}
