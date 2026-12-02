import * as db from './db.js';
import * as sync from './sync.js';
import { Recorder, saveRecording, transcribe, retryPending, localStamp } from './journal.js';
import * as gmail from './gmail.js';
import * as gcal from './gcal.js';
import * as drive from './drive.js';
import * as gtasks from './gtasks.js';
import * as autosync from './autosync.js';
import * as google from './google.js';
import * as assistant from './ask.js';
import * as speech from './dictate.js';
import { ROOMS, ROOM, PLAN_MODULES, roomOf, colorOf, homeOf } from './rooms.js';
import { MODULES, MODULE, GROUPS, LINK_CATEGORIES, titleOf, defaults, isDone } from './schemas.js';

// ── tiny helpers ────────────────────────────────────────────────────────
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseDay = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const startOfToday = () => parseDay(todayStr());
const diffDays = (a, b) => Math.round((a - b) / 864e5);

function fmtDay(s) {
  if (!s) return '';
  const d = parseDay(s);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}
function fmtTime(s) { return s && s.length > 11 ? s.slice(11, 16) : ''; }
function rel(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}
function weekNo(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 864e5 + 1) / 7);
}
const plural = (n, w) => `${n} ${w.toLowerCase()}${n === 1 ? '' : 's'}`;
const titleKey = (m) => (typeof m.title === 'string' ? m.title : m.fields.find((x) => x.req).k);

// ── icons (inline stroke SVG) ───────────────────────────────────────────
const I = {
  now: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="4"/>',
  plan: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="0.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'arrow-ne': '<path d="M7 17 17 7M9 7h8v8"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  journal: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  life: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  chart: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  track: '<circle cx="12" cy="12" r="8"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  career: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  learning: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/>',
  health: '<path d="M20.8 6.6a5 5 0 0 0-8.8-2.4 5 5 0 0 0-8.8 2.4c-.6 4.8 8.8 11.4 8.8 11.4s9.4-6.6 8.8-11.4z"/><path d="M3.5 11h4l2-3 3 6 2-3h6"/>',
  money: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h2"/>',
  assets: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  travel: '<path d="M10.5 13.5L3 11l1.5-1.5 8 1 4-4.5a2.1 2.1 0 0 1 3 3l-4.5 4 1 8L14.5 22 12 14.5"/>',
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M12 8v5M12 16h.01"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  dot: '<circle cx="12" cy="12" r="2.5"/>',
  out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};

// ── theme ───────────────────────────────────────────────────────────────
function getTheme() { try { return localStorage.getItem('theme') || 'dark'; } catch { return 'dark'; } }
function applyTheme(t) {
  try { localStorage.setItem('theme', t); } catch { /* private mode */ }
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  const light = t === 'light' || (t === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', light ? '#f6f7f9' : '#07080b');
}

// ── time progress (day / week / year) ──────────────────────────────────
function timeProgress() {
  const n = new Date();
  const day = (n.getHours() * 60 + n.getMinutes()) / 1440;
  const week = (((n.getDay() + 6) % 7) + day) / 7;
  const y0 = new Date(n.getFullYear(), 0, 1);
  const y1 = new Date(n.getFullYear() + 1, 0, 1);
  const year = (n - y0) / (y1 - y0);
  return [['Day', day], ['Week', week], ['Year', year]].map(([k, v]) => [k, Math.floor(v * 100)]);
}

// ── setup guide ─────────────────────────────────────────────────────────
const SETUP = [
  { title: 'Your links', why: 'Portfolio, GitHub, LinkedIn, notes, bank and investment logins: one tap away.', modules: ['links'], starter: true },
  { title: 'Documents & IDs', why: 'Passport, PAN, Aadhaar, licence, degrees. Expiry and where the physical copy is.', modules: ['documents'] },
  { title: 'Vehicles', why: 'Insurance, PUC and service reminders, and where the RC is.', modules: ['vehicles'] },
  { title: 'Insurance', why: 'Health, term and vehicle policies with renewal dates and nominees.', modules: ['insurance'] },
  { title: 'Accounts & loans', why: 'Where your money is, nominees, EMIs and card due dates.', modules: ['accounts', 'loans'] },
  { title: 'Health profile', why: 'Blood group, allergies, conditions, vaccinations, check-up dates.', modules: ['healthprofile'] },
  { title: 'Birthdays', why: "People who matter, with reminders a week before.", modules: ['people'] },
  { title: 'Things you own', why: 'Phone, laptop, appliances, with warranty end dates and invoices.', modules: ['possessions'] },
  { title: 'Habits', why: 'Pick 3–5. They appear as one-tap toggles on Now.', modules: ['habits'] },
  { title: "This year's goals", why: 'A few goals for the year. Break them into months and weeks later.', modules: ['goals'], query: 'horizon=year' },
];
const setupDone = (s) => s.modules.some((m) => db.list(m).length > 0);

function starterLinks() {
  const host = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  const user = host || 'your-username';
  return [
    { name: 'GitHub', url: `https://github.com/${user}`, category: 'profile', pinned: true },
    { name: 'Portfolio', url: `https://${user}.github.io/portfolio/`, category: 'profile', pinned: true },
    { name: 'Notes', url: `https://${user}.github.io/Notes/`, category: 'learning', pinned: true },
    { name: 'LinkedIn', url: 'https://www.linkedin.com/in/', category: 'profile', pinned: true },
    { name: 'Income Tax e-filing', url: 'https://www.incometax.gov.in/', category: 'finance' },
    { name: 'EPF passbook', url: 'https://passbook.epfindia.gov.in/', category: 'finance' },
  ];
}
const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name]}</svg>`;

// ── toast with undo ─────────────────────────────────────────────────────
let toastTimer;
function toast(msg, { undo = false } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" data-action="undo">Undo</button>' : ''}`;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 8000 : 3000);
}

// ── reminders: any date field with `remind` shows up in "Heads up" ─────
function reminders() {
  const out = [];
  const t0 = startOfToday();
  for (const m of MODULES) {
    const dateFields = m.fields.filter((x) => x.remind !== undefined);
    if (!dateFields.length) continue;
    for (const r of db.list(m.id)) {
      if (isDone(r)) continue;
      for (const fd of dateFields) {
        const v = effectiveDate(r, fd);
        if (!v) continue;
        let d = parseDay(v);
        if (fd.yearly) {
          d = new Date(t0.getFullYear(), d.getMonth(), d.getDate());
          if (d < t0) d.setFullYear(d.getFullYear() + 1);
        }
        const days = diffDays(d, t0);
        if (!dateStillRelevant(fd, days)) continue;
        if (days <= fd.remind) out.push({ r, m, label: fd.label, days });
      }
    }
  }
  for (const r of db.list('people')) {
    const { everyWeeks, lastContact } = r.data;
    if (!everyWeeks || !lastContact) continue;
    const due = parseDay(lastContact);
    due.setDate(due.getDate() + Number(everyWeeks) * 7);
    const days = diffDays(due, t0);
    if (days <= 0) out.push({ r, m: MODULE.people, label: 'Reach out', days });
  }
  return out.sort((a, b) => a.days - b.days);
}

// The date that actually matters for a field: renewals roll forward by
// their billing cycle, maintenance is worked out from "last done".
function effectiveDate(r, fd) {
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  let v = r.data[fd.k];
  if (!v && fd.derive === 'maintenance' && r.data.last && Number(r.data.everyMonths)) {
    const d = parseDay(r.data.last); d.setMonth(d.getMonth() + Number(r.data.everyMonths)); v = iso(d);
  }
  if (v && fd.rolls === 'cycle') {
    const step = { monthly: 1, quarterly: 3, yearly: 12 }[r.data.cycle];
    if (step) { const d = parseDay(v); const t0 = startOfToday(); let n = 0; while (d < t0 && n++ < 600) d.setMonth(d.getMonth() + step); v = iso(d); }
  }
  return v || '';
}

// A past date is only "overdue" for things that expire or are due.
function dateStillRelevant(fd, days) {
  if (days >= 0) return true;
  if (fd.upcomingOnly) return false;
  return -days <= (fd.maxOverdue ?? 365);
}

// ── router ──────────────────────────────────────────────────────────────
let formDirty = false;
let currentRoute = { name: 'now', parts: [] };

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'now', parts: parts.slice(1) };
}
const go = (hash) => { location.hash = hash; };

const VIEWS = {
  now: viewNow, hub: viewHub, plan: viewPlan, journal: viewJournal, life: viewLife,
  m: viewModule, new: viewNew, r: viewRecord, search: viewSearch, settings: viewSettings, trash: viewTrash,
  links: viewLinks, setup: viewSetup, progress: viewProgress, inbox: viewInbox, t: viewLife, room: viewRoom, review: viewReview, 'drive-travel': viewDriveTravel,
};

let renderSeq = 0;
let refocusInline = '';
async function render() {
  const seq = ++renderSeq;
  currentRoute = parseRoute();
  formDirty = false;
  currentBack = backFor(currentRoute);
  const view = VIEWS[currentRoute.name] || viewNow;
  const main = $('#main');
  const split = splitFor(currentRoute);
  let html;
  if (split) {
    const [left, right] = await Promise.all([split.left(), split.right()]);
    html = `<div class="split"><div class="pane-list">${left}</div><div class="pane-detail" id="pane-detail">${right}</div></div>`;
  } else {
    html = await view(...currentRoute.parts);
  }
  if (seq !== renderSeq) return; // a newer render started while this one was loading
  main.classList.toggle('is-split', !!split);
  const depth = split ? 1 : routeDepth(currentRoute);
  const dir = split && wasSplit ? 'same' : depth > lastDepth ? 'fwd' : depth < lastDepth ? 'back' : 'same';
  wasSplit = !!split;
  lastDepth = depth;
  main.innerHTML = html;
  main.classList.remove('enter-fwd', 'enter-back', 'enter-same');
  void main.offsetWidth;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) main.classList.add(`enter-${dir}`);
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  updateTopbar();
  const top = tabFor(currentRoute);
  for (const a of document.querySelectorAll('.nav a, .side a[data-nav]')) a.classList.toggle('on', a.dataset.nav === top);
  renderSide();
  document.body.classList.toggle('no-ask', ['r', 'new', 'settings'].includes(currentRoute.name));
  const abd = $('#ab-date'); if (abd) abd.textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
  if (refocusHomeAdd) { refocusHomeAdd = false; $('#home-add-t')?.focus({ preventScroll: true }); }
  if (refocusInline) { document.querySelector(`form.inline-add[data-module="${refocusInline}"] input`)?.focus({ preventScroll: true }); refocusInline = ''; }
  document.querySelector('.room-switch a.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (split && currentRoute.name === 'r') {
    for (const a of document.querySelectorAll('.pane-list a[href="#/r/' + currentRoute.parts[0] + '"]')) a.classList.add('sel');
  }
  hydrate();
}

// Load audio blobs and async sections after render.
async function hydrate() {
  for (const el of document.querySelectorAll('audio[data-blob]')) {
    const blob = await db.getBlob(el.dataset.blob);
    if (blob) el.src = URL.createObjectURL(blob);
    else el.replaceWith(Object.assign(document.createElement('p'), { className: 'muted small', textContent: 'Audio is stored on the device that recorded it.' }));
  }
  const hist = $('#history');
  if (hist) hist.innerHTML = await historyHtml(hist.dataset.id);
}

// ── shared pieces ───────────────────────────────────────────────────────
let currentBack = null;
let lastDepth = 0;
let wasSplit = false;
const isWide = () => matchMedia('(min-width: 1000px)').matches;
// On laptops a room or list sits on the left and the chosen item on the right.
function splitFor() {
  // no two-pane view: lists use the full width, and an item opens in a side panel (laptop) or bottom card (phone)
  return null;
}
function routeDepth({ name, parts }) {
  if (['now', 'plan', 'search', 'life'].includes(name)) return 0;
  if (name === 'room' || name === 'hub') return 1;
  if (name === 'm') return 2;
  if (name === 'r') return parts[1] ? 4 : 3;
  if (name === 'new') return 4;
  return 2;
}
// compact bar that slides in once the big title scrolls away
function updateTopbar() {
  const bar = $('#topbar');
  if (!bar) return;
  const h1 = document.querySelector('main .top h1');
  const title = h1 ? h1.textContent.trim().replace(/\\s+/g, ' ') : '';
  const back = currentBack;
  // Home keeps its Ask bar pinned instead of a title bar
  bar.hidden = currentRoute.name === 'now';
  bar.innerHTML = `${back ? `<a class="tb-back" href="${esc(back.href)}" aria-label="Back to ${esc(back.name)}">${icon('back', 18)}</a>` : '<span class="tb-back"></span>'}<span class="tb-title">${esc(currentRoute.name === 'now' ? 'Home' : title)}</span><span class="tb-back"></span>`;
}
matchMedia('(min-width: 1000px)').addEventListener('change', () => render());
window.addEventListener('scroll', () => {
  document.body.classList.toggle('scrolled', window.scrollY > 90);
}, { passive: true });
// swipe from the left edge to go back
let swipe = null;
window.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  swipe = t.clientX < 28 && currentBack && !$('#sheet').classList.contains('open') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
// swipe left/right on a room to move to the next or previous room
let roomSwipe = null;
window.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  roomSwipe = currentRoute.name === 'room' && t.clientX > 28 && !$('#sheet').classList.contains('open') && !e.target.closest?.('.room-switch') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
window.addEventListener('touchend', (e) => {
  if (!roomSwipe) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - roomSwipe.x; const dy = Math.abs(t.clientY - roomSwipe.y);
  roomSwipe = null;
  if (Math.abs(dx) < 70 || dy > 50) return;
  const i = ROOMS.findIndex((r) => r.id === currentRoute.parts[0]);
  const next = ROOMS[(i + (dx < 0 ? 1 : -1) + ROOMS.length) % ROOMS.length];
  location.hash = `#/room/${next.id}`;
}, { passive: true });
window.addEventListener('touchend', (e) => {
  if (!swipe) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - swipe.x; const dy = Math.abs(t.clientY - swipe.y);
  if (dx > 80 && dy < 60 && currentBack) location.hash = currentBack.href;
  swipe = null;
}, { passive: true });
// swipe a sheet down to close it
let sheetDrag = null;
document.addEventListener('touchstart', (e) => {
  const card = e.target.closest && e.target.closest('.sheet-card');
  sheetDrag = card && !recorder && (e.target.closest('.grab') || card.scrollTop <= 0) ? { y: e.touches[0].clientY, card } : null;
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!sheetDrag) return;
  const dy = e.touches[0].clientY - sheetDrag.y;
  if (dy > 0) sheetDrag.card.style.transform = `translateY(${dy}px)`;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!sheetDrag) return;
  const dy = e.changedTouches[0].clientY - sheetDrag.y;
  sheetDrag.card.style.transform = '';
  if (dy > 110) closeSheet();
  sheetDrag = null;
}, { passive: true });
function moduleOfRoute({ name, parts }) {
  if (name === 'm' || name === 'new') return (parts[0] || '').split('?')[0];
  if (name === 'r') return db.get(parts[0])?.module || '';
  return '';
}
function tabFor(route) {
  if (route.name === 'now' || route.name === 'life') return 'today';
  if (route.name === 'search') return 'search';
  if (route.name === 'plan' || route.name === 'progress' || route.name === 'review') return 'plan';
  const mid = moduleOfRoute(route);
  if (mid && PLAN_MODULES.includes(mid)) return 'plan';
  return 'today';
}
function backFor(route) {
  const { name, parts } = route;
  const mid = moduleOfRoute(route);
  const special = (m) => (m === 'journal' ? { name: 'Journal', href: '#/journal' } : m === 'links' ? { name: 'Links', href: '#/links' } : null);
  if (name === 'm') return parts[1] ? { name: MODULE[mid]?.name || 'Back', href: `#/m/${mid}` } : homeOf(mid);
  if (name === 'new') return special(mid) || { name: MODULE[mid]?.name || 'Back', href: `#/m/${mid}` };
  if (name === 'r') {
    const r = db.get(parts[0]);
    if (!r) return { name: 'Home', href: '#/now' };
    if (parts[1]) return { name: 'Overview', href: `#/r/${r.id}` };
    return special(r.module) || { name: MODULE[r.module].name, href: `#/m/${r.module}` };
  }
  if (name === 'room') return { name: 'Home', href: '#/now' };
  if (name === 'journal' || name === 'links') return { name: 'Me', href: '#/room/me' };
  if (name === 'inbox') return { name: 'Career', href: '#/room/career' };
  if (name === 'drive-travel') return { name: 'Travel', href: '#/room/travel' };
  if (name === 'progress' || name === 'review') return { name: 'Plan', href: '#/plan' };
  if (['settings', 'setup', 'trash'].includes(name)) return { name: 'Home', href: '#/now' };
  return name === 'now' || name === 'life' ? null : { name: 'Home', href: '#/now' };
}

function header(title, { kicker = '', back = null, actions = '', sub = '' } = {}) {
  const b = back === false ? null : back || currentBack;
  const k = kicker && kicker === kicker.toUpperCase() && !kicker.includes('<') ? kicker.charAt(0) + kicker.slice(1).toLowerCase() : kicker;
  return `<header class="top">
    ${b || actions ? `<div class="top-meta">${b ? `<a class="backlink" href="${esc(b.href)}">${icon('back', 16)}${esc(b.name)}</a>` : '<span></span>'}${actions ? `<div class="top-actions">${actions}</div>` : ''}</div>` : ''}
    ${k ? `<div class="kicker">${k}</div>` : ''}
    <h1>${esc(title)}</h1>
    ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
  </header>`;
}

// Nearest reminder dates for an item (countdowns).
function countdownsOf(r) {
  const m = MODULE[r.module];
  if (!m || isDone(r)) return [];
  const t0 = startOfToday();
  return m.fields.filter((fd) => fd.remind !== undefined && effectiveDate(r, fd)).map((fd) => {
    let d = parseDay(effectiveDate(r, fd));
    if (fd.yearly) { d = new Date(t0.getFullYear(), d.getMonth(), d.getDate()); if (d < t0) d.setFullYear(d.getFullYear() + 1); }
    return { fd, days: diffDays(d, t0) };
  }).filter(({ fd, days }) => dateStillRelevant(fd, days)).sort((a, b) => a.days - b.days);
}

const SUB_SKIP = new Set(['long', 'links', 'json', 'url', 'check', 'rating', 'number']);
function subtitleOf(r) {
  const m = MODULE[r.module];
  const tk = typeof m.title === 'string' ? m.title : null;
  const titleKeys = tk ? [tk] : ['company', 'role'];
  const parts = [];
  for (const fd of m.fields) {
    if (parts.length >= 2) break;
    if (fd.hidden || SUB_SKIP.has(fd.type) || titleKeys.includes(fd.k) || fd.k === m.status || fd.remind !== undefined) continue;
    const v = r.data[fd.k];
    if (isEmpty(v)) continue;
    if (fd.type === 'money') parts.push(`₹${Number(v).toLocaleString('en-IN')}`);
    else if (fd.type === 'date') parts.push(`${fd.label} ${fmtDay(v)}`);
    else if (fd.type === 'tags') parts.push(v.slice(0, 3).join(', '));
    else if (fd.type === 'secret4') parts.push(`•••• ${v}`);
    else parts.push(String(v));
  }
  return parts.join(' · ');
}

function pillFor(r, { noStatus = false } = {}) {
  const m = MODULE[r.module];
  const cd = countdownsOf(r)[0];
  if (cd && cd.days <= Math.max(cd.fd.remind || 0, 30)) {
    const cls = cd.days < 0 ? 'late' : cd.days <= (cd.fd.remind || 0) ? 'soon' : '';
    const txt = cd.days < 0 ? `${-cd.days}d late` : cd.days === 0 ? 'today' : `${cd.days}d`;
    return `<span class="pill ${cls}" title="${esc(cd.fd.label)}">${esc(txt)}</span>`;
  }
  if (!noStatus && m.status && r.data[m.status]) return `<span class="pill ghost">${esc(r.data[m.status])}</span>`;
  if (m.sort && r.data[m.sort]) return `<span class="row-meta">${esc(m.fields.find((x) => x.k === m.sort)?.type === 'date' ? fmtDay(r.data[m.sort]) : r.data[m.sort])}</span>`;
  return '';
}

function row(r, { showModule = false, noStatus = false } = {}) {
  const m = MODULE[r.module];
  const title = r.module === 'journal' ? (r.data.text || 'Voice entry').slice(0, 90) : titleOf(r);
  const sub = [showModule ? m.name : '', r.module === 'journal' ? `${fmtDay(r.data.at)} ${fmtTime(r.data.at)}` : subtitleOf(r)].filter(Boolean).join(' · ');
  return `<a class="row rich ${isDone(r) ? 'done' : ''}" href="#/r/${r.id}">
    <span class="avatar" aria-hidden="true" style="--c:${colorOf(r.module)}">${esc(title.trim().slice(0, 1).toUpperCase() || '·')}</span>
    <span class="row-body"><span class="row-title">${esc(title)}</span>${sub ? `<span class="row-sub">${esc(sub)}</span>` : ''}</span>
    ${pillFor(r, { noStatus })}
  </a>`;
}

function emptyState(text, href, cta) {
  return `<div class="empty"><p>${esc(text)}</p>${href ? `<a class="btn ghost" href="${href}">${esc(cta)}</a>` : ''}</div>`;
}

// ── NOW ─────────────────────────────────────────────────────────────────
// ── area cards on Home: open in place (no page change), like the tracks in Notes ──
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const SHORT = { 'Job applications': 'Jobs', 'Investments & accounts': 'Investments', 'Loans & EMIs': 'Loans', 'Documents & IDs': 'Documents', 'Courses & certificates': 'Courses', 'Portfolio & profiles': 'Profiles', 'Visas & travel IDs': 'Visas' };
function areaBody(room) {
  const total = room.modules.reduce((n, m) => n + db.list(m).length, 0)
    + (room.id === 'health' ? db.list('days').filter((d) => d.data.mood).length + db.list('habits').length : 0);
  const main = room.modules.find((m) => m !== 'journal' && m !== 'links') || room.modules[0];
  const body = total ? roomDashboard(room) : `<p class="muted area-empty">${esc(HINTS[main] || `Nothing in ${room.name} yet.`)}</p>`;
  // what's inside, like the topic list under a Notes track: tap to open that list
  const contents = room.modules.map((m) => {
    const n = db.list(m).length;
    return `<a class="ac-row" href="${collectionHref(m)}"><span>${esc(MODULE[m].name)}</span><span class="ac-n ${n ? '' : 'zero'}">${n}</span>${icon('chev', 14)}</a>`;
  }).join('');
  return `${body}<div class="area-contents">${contents}</div><div class="area-foot"><button type="button" class="btn small" data-action="room-add" data-m="${main}">${icon('plus', 15)} Add</button><a class="link" href="#/room/${room.id}">Full page ›</a></div>`;
}
function areaCard(room, i, open) {
  const rems = roomReminders(room);
  const late = rems.filter((x) => x.days < 0).length;
  const soon = rems.filter((x) => x.days >= 0 && x.days <= 7).length;
  const tag = late ? `<span class="area-tag late">${late} late</span>` : soon ? `<span class="area-tag soon">${soon} this week</span>` : '';
  const contents = room.modules.filter((m) => m !== 'links').map((m) => SHORT[MODULE[m].name] || MODULE[m].name).slice(0, 4).join(' · ');
  const [fact] = roomFact(room);
  return `<div class="area ${open ? 'open' : ''}" data-room="${room.id}" style="--c:${room.color}">
    <button type="button" class="area-head" data-action="area-toggle" data-room="${room.id}" aria-expanded="${open}">
      <span class="area-num">${String(i + 1).padStart(2, '0')}</span>
      <span class="area-ico">${icon(room.icon || 'life', 18)}</span>
      <span class="area-main"><span class="area-title">${esc(room.name)}${tag}</span><span class="area-sub">${esc(contents)}</span><span class="area-fact ${late ? 'alert' : ''}">${esc(fact)}</span></span>
      <span class="area-chev">${icon('chev', 16)}</span>
    </button>
    <div class="area-body dash" style="--c:${room.color}">${open ? areaBody(room) : ''}</div>
  </div>`;
}

// one big number per area for the Home boxes: [number, what it means]
function roomBig(room) {
  const t0 = startOfToday();
  const late = roomReminders(room).filter((x) => x.days < 0);
  const short = (n) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(0)}k` : `₹${Math.round(n)}`);
  switch (room.id) {
    case 'career': { const n = db.list('jobs').filter((j) => !isDone(j) && j.data.status !== 'to apply').length; return [String(n), n === 1 ? 'active application' : 'active applications']; }
    case 'money': { const a = assetsTotal(); const l = sumOf('loans', 'outstanding'); return a || l ? [short(a - l), 'net worth'] : ['0', 'accounts tracked']; }
    case 'health': {
      const moods = db.list('days').filter((r) => r.data.mood && diffDays(t0, parseDay(r.data.date)) < 30).map((r) => Number(r.data.mood));
      if (moods.length) return [(moods.reduce((x, y) => x + y, 0) / moods.length).toFixed(1), 'avg mood · 30 days'];
      return [String(db.list('medical').length), 'medical records'];
    }
    case 'people': {
      const next = db.list('people').filter((p) => p.data.birthday).map((p) => { const b = parseDay(p.data.birthday); const d = new Date(t0.getFullYear(), b.getMonth(), b.getDate()); if (d < t0) d.setFullYear(d.getFullYear() + 1); return { p, days: diffDays(d, t0) }; }).sort((x, y) => x.days - y.days)[0];
      if (next) return [next.days === 0 ? 'Today' : `${next.days}d`, `to ${next.p.data.name}’s birthday`];
      return [String(db.list('people').length), 'people'];
    }
    case 'home': {
      if (late.length) return [String(late.length), `overdue: ${titleOf(late[0].r)}`];
      const next = roomReminders(room).find((x) => x.days >= 0);
      if (next) return [`${next.days}d`, `${titleOf(next.r)} · ${next.label.toLowerCase()}`];
      return [String(db.list('vehicles').length + db.list('documents').length + db.list('possessions').length), 'things tracked'];
    }
    case 'learning': { const n = db.list('books').filter((x) => x.data.status === 'reading').length; return n ? [String(n), n === 1 ? 'book reading' : 'books reading'] : [String(db.list('books').length + db.list('courses').length), 'books & courses']; }
    case 'travel': { const n = new Set(db.list('trips').map((x) => (x.data.country || x.data.place || '').trim()).filter(Boolean)).size; return [String(n), n === 1 ? 'place visited' : 'places visited']; }
    default: {
      const m = {};
      for (const r of db.list('journal')) { const k = (r.data.at || '').slice(0, 10); if (k) m[k] = 1; }
      let st = 0; const d = new Date(t0); if (!m[dayKey(d)]) d.setDate(d.getDate() - 1); while (m[dayKey(d)]) { st++; d.setDate(d.getDate() - 1); }
      return st ? [String(st), st === 1 ? 'day journal streak' : 'day journal streak'] : [String(db.list('journal').length), 'journal entries'];
    }
  }
}

function whenLabel(due, t0) {
  if (!due) return 'TODAY';
  const d = diffDays(parseDay(due), t0);
  if (d < 0) return `${-d}D LATE`;
  if (d === 0) return 'TODAY';
  if (d === 1) return 'TOMORROW';
  return parseDay(due).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase();
}

// activity per week for an area, oldest → newest (8 weeks), for the small trend bars
function roomTrend(room) {
  const t0 = startOfToday();
  const weeks = new Array(8).fill(0);
  const mods = [...room.modules, ...(room.id === 'health' ? ['days', 'habits'] : [])];
  for (const m of mods) for (const r of db.list(m)) {
    const ago = Math.floor(diffDays(t0, new Date(r.updatedAt || r.createdAt)) / 7);
    if (ago >= 0 && ago < 8) weeks[7 - ago]++;
  }
  return weeks;
}

async function dashData() {
  const t = todayStr();
  const now = new Date();
  const t0 = startOfToday();
  const soon = new Date(t0); soon.setDate(soon.getDate() + 2);
  const soonStr = dayKey(soon);
  const allTasks = db.list('tasks');
  const open = allTasks.filter((r) => r.data.status !== 'done' && (r.data.status === 'today' || (r.data.due && r.data.due <= soonStr)));
  const doneToday = allTasks.filter((r) => r.data.status === 'done' && r.data.completedOn === t);
  const rems = reminders().filter((x) => x.r.module !== 'tasks');
  const overdue = rems.filter((x) => x.days < 0);
  const dueToday = rems.filter((x) => x.days === 0);
  const lateTasks = open.filter((r) => r.data.due && r.data.due < t);
  const todayOpen = open.filter((r) => !r.data.due || r.data.due <= t).length + dueToday.length + overdue.length;
  const lateN = overdue.length + lateTasks.length;
  const cal = await gcal.cachedEvents();
  const setUp = google.isSetUp() || !!(await google.clientId());
  const connected = autosync.connected();
  const pad2 = (n) => String(n).padStart(2, '0');

  // upcoming: calendar events + timed tasks still ahead, soonest first
  const nowIso = new Date().toISOString();
  const evs = (cal.events || []).filter((e) => !e.mine && ((e.allDay && (e.start || '') >= t) || (!e.allDay && (e.end || e.start || '') >= nowIso)))
    .map((e) => ({ at: e.allDay ? `${e.start.slice(0, 10)}T00:00` : e.start, allDay: e.allDay, title: e.title, href: e.link || '#', ext: true }));
  for (const r of allTasks) if (r.data.time && r.data.status !== 'done' && r.data.due) {
    const at = new Date(`${r.data.due}T${r.data.time}`);
    if (at >= now) evs.push({ at: at.toISOString(), allDay: false, title: r.data.title, href: `#/r/${r.id}` });
  }
  evs.sort((x, y) => new Date(x.at) - new Date(y.at));
  const next = evs.slice(0, 4);
  const hhmm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const nextLabel = (e) => {
    const d = new Date(e.at); const dd = diffDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), t0);
    const day = dd === 0 ? '' : dd === 1 ? 'TMRW ' : `${d.toLocaleDateString('en-IN', { weekday: 'short' }).toUpperCase()} `;
    return e.allDay ? (dd === 0 ? 'TODAY' : day.trim()) : `${day}${hhmm(d)}`;
  };

  // 24-hour bar: past hours bright, hours with something on them in lime
  const busy = new Set(evs.filter((e) => !e.allDay && new Date(e.at).toDateString() === now.toDateString()).map((e) => new Date(e.at).getHours()));
  const hours = Array.from({ length: 24 }, (_, h) => `<i class="${busy.has(h) ? 'on' : h <= now.getHours() ? 'past' : ''}${h % 6 === 0 ? ' major' : ''}"></i>`).join('');
  const firstToday = next.find((e) => !e.allDay && new Date(e.at).toDateString() === now.toDateString());

  // to do rows
  const rows = [];
  for (const x of [...overdue, ...dueToday]) {
    const room = roomOf(x.r.module);
    rows.push(`<li class="sg-row"><a class="sg-box ring" href="#/r/${x.r.id}" aria-label="Open ${esc(titleOf(x.r))}"></a>
      <a class="sg-main" href="#/r/${x.r.id}"><span class="sg-title">${esc(titleOf(x.r))} · ${esc(x.label)}</span><span class="sg-src">${esc((room ? room.name : MODULE[x.r.module].name).toUpperCase())}</span></a>
      <span class="sg-when ${x.days < 0 ? 'hot' : ''}">${x.days < 0 ? `${-x.days}D LATE` : 'TODAY'}</span></li>`);
  }
  const taskRow = (r, done) => {
    const src = r.data.gcalEvent && r.data.time ? 'GOOGLE CALENDAR' : r.data.gtask ? 'GOOGLE TASKS' : r.data.fromEvent ? 'CALENDAR' : r.data.gcalPending ? 'CALENDAR · WAITING' : r.data.gtaskPending ? 'GOOGLE TASKS · WAITING' : 'TASKS';
    let w = whenLabel(r.data.due, t0);
    if (r.data.time) w = !r.data.due || r.data.due === t ? r.data.time : `${w} ${r.data.time}`;
    return `<li class="sg-row ${done ? 'done' : ''}">
      <button type="button" class="sg-box" data-action="task-toggle" data-id="${r.id}" aria-pressed="${done}" aria-label="${done ? 'Mark not done' : 'Mark done'}: ${esc(titleOf(r))}"></button>
      <a class="sg-main" href="#/r/${r.id}"><span class="sg-title">${esc(titleOf(r))}</span><span class="sg-src">${esc(src)}</span></a>
      <span class="sg-when ${w.endsWith('LATE') && !done ? 'hot' : ''}">${done ? 'DONE' : esc(w)}</span></li>`;
  };
  for (const r of open.sort((x, y) => `${x.data.due || t} ${x.data.time || '99'}`.localeCompare(`${y.data.due || t} ${y.data.time || '99'}`))) rows.push(taskRow(r, false));
  for (const r of doneToday) rows.push(taskRow(r, true));

  const brief = localBrief();
  const cells = ROOMS.map((room) => {
    const [big, fact] = roomBig(room);
    const late = roomReminders(room).some((x) => x.days < 0);
    const tr = roomTrend(room); const max = Math.max(1, ...tr);
    return `<a class="sg-cell" href="#/room/${room.id}">
      <span class="sg-cell-top"><span>${esc(room.name.toUpperCase())}</span>${late ? '<b>LATE</b>' : ''}</span>
      <span class="sg-big">${esc(big)}</span>
      <span class="sg-fact">${esc(fact)}</span>
      <span class="sg-bars" aria-hidden="true">${tr.map((v, i) => `<i class="${i === 7 ? 'now' : ''}" style="height:${Math.max(2, Math.round((v / max) * 100))}%"></i>`).join('')}</span>
    </a>`;
  }).join('');

  // calendar: the next 7 days as a strip, how many things each day holds
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(t0); d.setDate(d.getDate() + i); return d; });
  const perDay = (d) => evs.filter((e) => new Date(e.at).toDateString() === d.toDateString()).length
    + allTasks.filter((r) => r.data.status !== 'done' && r.data.due === dayKey(d) && !r.data.time).length
    + rems.filter((x) => x.days === diffDays(d, t0)).length;
  const strip = week.map((d, i) => { const n = perDay(d); return `<span class="wk-day ${i === 0 ? 'today' : ''}"><em>${d.toLocaleDateString('en-IN', { weekday: 'narrow' })}</em><b>${d.getDate()}</b><i>${n ? '•'.repeat(Math.min(n, 3)) : '·'}</i></span>`; }).join('');

  // reminders: renewals, birthdays and deadlines in the next 3 weeks
  const comingRems = rems.filter((x) => x.days > 0 && x.days <= 21).sort((x, y) => x.days - y.days).slice(0, 5);

  // goals: active ones, nearest horizon first
  const HZ = ['week', 'month', 'quarter', 'year', 'life'];
  const goals = db.list('goals').filter((g) => !isDone(g) && g.data.status !== 'paused')
    .sort((x, y) => HZ.indexOf(x.data.horizon || 'year') - HZ.indexOf(y.data.horizon || 'year')).slice(0, 5);
  const goalRow = (g) => {
    const pct = Math.max(0, Math.min(100, Number(g.data.progress) || 0));
    return `<li class="gl-row"><a class="gl-title" href="#/r/${g.id}">${esc(g.data.title)}</a><span class="gl-hz">${esc((g.data.horizon || 'year').toUpperCase())}</span>
      <span class="gl-bar" role="img" aria-label="${pct}% done"><i style="width:${pct}%"></i></span>
      <span class="gl-ctl"><button type="button" class="gl-step" data-action="goal-step" data-id="${g.id}" data-d="-10" aria-label="Less progress on ${esc(g.data.title)}">−</button><span class="gl-pct">${pct}%</span><button type="button" class="gl-step" data-action="goal-step" data-id="${g.id}" data-d="10" aria-label="More progress on ${esc(g.data.title)}">+</button></span></li>`;
  };

  // gmail: the job pipeline plus the latest job emails
  const jobs = db.list('jobs');
  const jobEmails = jobs.flatMap((j) => (j.data.emails || []).map((m) => ({ ...m, company: j.data.company, jid: j.id }))).sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 3);
  const pipe = ['applied', 'screening', 'interview', 'offer'].map((st) => [st, jobs.filter((j) => j.data.status === st).length]);
  const mailRow = (m) => `<li class="ml-row"><a href="#/r/${m.jid}"><b>${esc(m.company || '')}</b><span>${esc(m.subject || '')}</span></a><em>${esc((m.status || '').toUpperCase())}</em></li>`;

  // drive: recently changed files
  const dr = await drive.cachedRecent();
  const fileRow = (f) => `<li class="fl-row"><a href="${esc(f.link || '#')}" target="_blank" rel="noopener"><span class="fl-kind">${esc(fileKind(f.mime))}</span><span class="fl-name">${esc(f.name)}</span><em>${esc(ago(f.modified))}</em></a></li>`;
  // Connect shows only the first time (or if Google asks again); after that renewal is automatic
  const googleCta = !setUp ? '<a class="sg-quiet sg-cta" href="#/settings">Add your Google client ID in Settings to connect.</a>'
    : connected ? '' : (!google.wasConnected() || google.needsReconnect()) ? '<button type="button" class="sg-cta" data-action="google-connect">Connect Google once ›</button>' : '<p class="sg-quiet">Reconnecting to Google automatically…</p>';

  gmailCount = (await gmail.suggestions()).length;
  const linked = connected || google.wasConnected();
  const nextTitle = next[0] ? `${nextLabel(next[0])} · ${next[0].title}` : '';
  const panels = {
    calendar: { title: 'Calendar', line: next.length ? `${next.length} coming up · next ${nextTitle}` : (linked ? 'Nothing scheduled' : 'Connect Google once to see it'),
      html: `<div class="sg-head"><span>NEXT 7 DAYS</span>${connected ? '<span>AUTO-SYNCED</span>' : ''}</div>
      <div class="wk-strip">${strip}</div>
      ${next.length ? `<ol class="sg-time">${evs.slice(0, 12).map((e, i) => `<li class="${i === 0 ? 'first' : ''}"><span class="sg-t">${esc(nextLabel(e))}</span><i></i><a href="${esc(e.href)}"${e.ext ? ' target="_blank" rel="noopener"' : ''}>${esc(e.title)}</a></li>`).join('')}</ol>` : '<p class="sg-quiet">Nothing scheduled.</p>'}
      ${googleCta}` },
    reminders: { title: 'Reminders', line: comingRems[0] ? `${titleOf(comingRems[0].r)} · ${softLabel(comingRems[0].label)} in ${comingRems[0].days}d${comingRems.length > 1 ? ` · +${comingRems.length - 1}` : ''}` : 'Nothing in the next 3 weeks',
      html: `<div class="sg-head"><span>NEXT 3 WEEKS</span><span>${connected ? 'ALERTS ON GOOGLE CALENDAR' : 'IN THIS APP'}</span></div>
      ${comingRems.length ? `<ul class="rm-list">${rems.filter((x) => x.days >= 0 && x.days <= 21).sort((x, y) => x.days - y.days).map((x) => `<li><a href="#/r/${x.r.id}"><span>${esc(titleOf(x.r))}</span><em>${esc(x.label)}</em></a><b>${x.days === 0 ? 'TODAY' : x.days === 1 ? 'TMRW' : `${x.days}D`}</b></li>`).join('')}</ul>` : '<p class="sg-quiet">No renewals, birthdays or deadlines in the next 3 weeks.</p>'}
      <p class="sg-brief rm-brief">${brief.html}</p>` },
    goals: { title: 'Goals', line: goals.length ? `${goals.length} active · ${goals[0].data.title} ${Math.round(Number(goals[0].data.progress) || 0)}%` : 'No active goals',
      html: `<div class="sg-head"><span>ACTIVE</span><a class="sg-link" href="#/m/goals">EDIT ›</a></div>
      ${goals.length ? `<ul class="gl-list">${db.list('goals').filter((g) => !isDone(g) && g.data.status !== 'paused').sort((x, y) => HZ.indexOf(x.data.horizon || 'year') - HZ.indexOf(y.data.horizon || 'year')).map(goalRow).join('')}</ul>` : '<p class="sg-quiet">No active goals yet.</p>'}
      <form class="sg-add" data-form="goal-add" autocomplete="off"><span class="sg-box dashed" aria-hidden="true">+</span><label class="sr-only" for="goal-add-t">New goal</label><input id="goal-add-t" name="t" type="text" placeholder="Add a goal — “run 5k this month”" enterkeyhint="done"></form>` },
    gmail: { title: 'Gmail', line: gmailCount ? `${gmailCount} job email${gmailCount === 1 ? '' : 's'} to review` : jobEmails[0] ? `${jobEmails[0].company} · ${(jobEmails[0].status || '').toLowerCase()}` : (linked ? 'No job emails yet' : 'Connect Google once to see it'),
      html: `<div class="sg-head"><span>JOB EMAILS</span><a class="sg-link" href="#/inbox">${gmailCount ? `${gmailCount} TO REVIEW ›` : 'INBOX ›'}</a></div>
      <div class="pp-row">${pipe.map(([st, n]) => `<span><b>${n}</b><em>${st.toUpperCase()}</em></span>`).join('')}</div>
      ${jobEmails.length ? `<ul class="ml-list">${jobs.flatMap((j) => (j.data.emails || []).map((m) => ({ ...m, company: j.data.company, jid: j.id }))).sort((x, y) => String(y.date).localeCompare(String(x.date))).slice(0, 15).map(mailRow).join('')}</ul>` : `<p class="sg-quiet">${connected ? 'No job emails found yet.' : 'Job emails appear here once Google is connected.'}</p>`}` },
    drive: { title: 'Drive', line: dr.files[0] ? `${dr.files[0].name} · ${ago(dr.files[0].modified).toLowerCase()} ago` : (linked ? 'Recent files after next sync' : 'Connect Google once to see it'),
      html: `<div class="sg-head"><span>RECENTLY CHANGED</span><a class="sg-link" href="https://drive.google.com/drive/recent" target="_blank" rel="noopener">OPEN DRIVE ›</a></div>
      ${dr.files.length ? `<ul class="fl-list">${dr.files.map(fileRow).join('')}</ul>` : `<p class="sg-quiet">${connected ? 'Recent files appear after the next sync.' : 'Your recent Drive files appear here once Google is connected.'}</p>`}` },
    areas: { title: 'Life areas', line: (() => { const late = ROOMS.filter((r) => roomReminders(r).some((x) => x.days < 0)); return late.length ? `${ROOMS.length} areas · ${late.map((r) => r.name).join(', ')} late` : `${ROOMS.length} areas · all on track`; })(),
      html: `<div class="sg-head"><span>EVERYTHING YOU TRACK</span><span>${pad2(ROOMS.length)}</span></div><div class="sg-grid">${cells}</div>` },
  };
  return { todayOpen, lateN, next, nextTitle, rows, setUp, connected, panels, pad2 };
}

const HUB = ['calendar', 'reminders', 'goals', 'gmail', 'drive', 'areas'];

async function viewNow() {
  const d = await dashData();
  const shown = d.rows.slice(0, 5);
  const more = d.rows.length - shown.length;
  return `<section class="mn-hero" aria-label="Today">
    <span class="mn-n">${d.pad2(d.todayOpen)}</span>
    <span class="mn-sub"><span>${d.todayOpen === 1 ? 'THING' : 'THINGS'} TODAY${d.lateN ? ` · <b>${d.lateN} LATE</b>` : ''}</span>${d.nextTitle ? `<span class="mn-next">Next: ${esc(d.nextTitle)}</span>` : ''}</span>
  </section>

  <section class="sg-sec mn-todo" aria-label="To do">
    <ul class="sg-list">${shown.join('')}</ul>
    <form class="sg-add" data-form="home-add" autocomplete="off">
      <span class="sg-box dashed" aria-hidden="true">+</span>
      <label class="sr-only" for="home-add-t">New task</label>
      <input id="home-add-t" name="t" type="text" placeholder="Add a task" enterkeyhint="done">
    </form>
    ${more > 0 ? `<a class="sg-more" href="#/m/tasks">+${more} more ›</a>` : ''}
  </section>

  <nav class="mn-hub" aria-label="Everything else">
    ${HUB.map((k) => { const p = d.panels[k]; return `<a class="mn-line" href="#/hub/${k}"><span class="mn-k">${esc(p.title)}</span><span class="mn-v">${esc(p.line)}</span><span class="mn-go" aria-hidden="true">›</span></a>`; }).join('')}
  </nav>`;
}

async function viewHub(key) {
  if (!HUB.includes(key)) return emptyState('Unknown page.', '#/now', 'Back home');
  const d = await dashData();
  const p = d.panels[key];
  return `${header(p.title, { back: { name: 'Home', href: '#/now' } })}<section class="hub-page">${p.html}</section>`;
}

function fileKind(mime = '') {
  if (/document/.test(mime)) return 'DOC';
  if (/spreadsheet|excel|csv/.test(mime)) return 'SHEET';
  if (/presentation|powerpoint/.test(mime)) return 'SLIDES';
  if (/pdf/.test(mime)) return 'PDF';
  if (/image/.test(mime)) return 'IMG';
  return 'FILE';
}
function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 6e4);
  if (m < 60) return `${Math.max(1, m)}M`;
  if (m < 1440) return `${Math.round(m / 60)}H`;
  return `${Math.round(m / 1440)}D`;
}

// ── suggestions: small nudges based on what's in the app ───────────────
async function nudges() {
  const out = [];
  const now = new Date();
  const t = todayStr();
  const t0 = startOfToday();
  const ago = (s) => (s ? diffDays(t0, parseDay(s)) : Infinity);
  const dismissed = (await db.kvGet('nudgeDismissed', {}));

  const reviews = db.list('reviews').map((r) => r.data);
  const lastWeekly = reviews.filter((r) => r.period === 'week').map((r) => r.date).sort().pop();
  if ((now.getDay() === 0 || now.getDay() === 6 || ago(lastWeekly) >= 10) && ago(lastWeekly) >= 6) {
    out.push({ key: 'review', text: lastWeekly ? `Weekly review: last one was ${ago(lastWeekly)} days ago.` : 'Do your first weekly review. 10 minutes.', href: '#/review', cta: 'Start' });
  }
  if (now.getDate() <= 3) {
    const month = t.slice(0, 7);
    if (!reviews.some((r) => r.period === 'month' && (r.date || '').slice(0, 7) === month)) out.push({ key: 'mreview', text: 'New month: review last month and set this one.', href: '#/new/reviews?period=month', cta: 'Review' });
  }
  if (!db.list('goals').some((g) => g.data.horizon === 'week' && g.data.status !== 'dropped' && g.data.status !== 'achieved')) {
    out.push({ key: 'weekgoals', text: "No goals for this week. Pick your top 3.", href: '#/new/goals?horizon=week', cta: 'Set' });
  }

  const tasks = db.list('tasks').filter((r) => r.data.status !== 'done');
  const overdue = tasks.filter((r) => r.data.due && r.data.due < t);
  if (overdue.length >= 3) out.push({ key: 'overdue', text: `${overdue.length} overdue tasks. Reschedule or drop them.`, href: '#/m/tasks', cta: 'Review' });
  const inbox = tasks.filter((r) => r.data.status === 'inbox');
  if (inbox.length >= 5) out.push({ key: 'inbox', text: `${inbox.length} tasks in the inbox. Decide when each happens.`, href: '#/m/tasks/inbox', cta: 'Sort' });

  const jobs = db.list('jobs');
  const silent = jobs.filter((j) => j.data.status === 'applied' && ago(j.data.appliedOn) >= 14 && !(j.data.nextActionDate && j.data.nextActionDate >= t));
  if (silent.length) out.push({ key: 'silent', text: `${silent.length} application${silent.length === 1 ? '' : 's'} with no reply for 2+ weeks. Follow up or mark ghosted.`, href: '#/m/jobs/applied', cta: 'Open' });
  const toApply = jobs.filter((j) => j.data.status === 'to apply' && ago(j.createdAt.slice(0, 10)) >= 5);
  if (toApply.length) out.push({ key: 'toapply', text: `${toApply.length} job${toApply.length === 1 ? '' : 's'} saved but not applied to yet.`, href: '#/m/jobs/to%20apply', cta: 'Apply' });
  const gm = (await db.kvGet('gmail')) || {};
  const lastScan = await db.kvGet('gmailLastScan');
  if (gm.clientId && jobs.length && (!lastScan || ago(lastScan.slice(0, 10)) >= 3)) out.push({ key: 'scan', text: 'Check Gmail for new job replies.', href: '#/inbox', cta: 'Scan' });

  if (now.getHours() >= 18) {
    for (const h of db.list('habits').filter((x) => x.data.active !== false)) {
      const log = h.data.log || {};
      const st = streak(log);
      if (!log[t] && st >= 2) { out.push({ key: `habit-${h.id}`, text: `Keep your ${st}-day ${h.data.name} streak alive today.`, action: 'habit', id: h.id, cta: 'Done' }); break; }
    }
  }

  const lastJ = db.list('journal').map((r) => (r.data.at || '').slice(0, 10)).sort().pop();
  if (ago(lastJ) >= 3) out.push({ key: 'journal', text: lastJ ? `No journal entry for ${ago(lastJ)} days. Talk for 30 seconds.` : 'Try the voice journal: talk about your day for 30 seconds.', action: 'record', cta: 'Speak' });

  if (!(await db.kvGet('sync')) && db.all().length >= 15) out.push({ key: 'sync', text: 'Your data is only on this device. Turn on encrypted sync.', href: '#/settings', cta: 'Set up' });

  return out.filter((n) => dismissed[n.key] !== t);
}

function nudgesHtml(list) {
  if (!list.length) return '';
  return `<section class="block nudges" aria-label="Suggestions">
    <span class="label">Suggestions</span>
    <ul>${list.slice(0, 3).map((n) => `<li>
      <span class="nudge-text">${esc(n.text)}</span>
      <span class="nudge-actions">
        ${n.href ? `<a class="btn primary small" href="${esc(n.href)}">${esc(n.cta)}</a>` : `<button type="button" class="btn primary small" data-action="${n.action}"${n.id ? ` data-id="${n.id}"` : ''}>${esc(n.cta)}</button>`}
        <button type="button" class="icon-btn sm" data-action="nudge-dismiss" data-key="${esc(n.key)}" aria-label="Hide for today">×</button>
      </span>
    </li>`).join('')}</ul>
  </section>`;
}

function calendarHtml(cal) {
  if (!cal.at) return '<p class="muted">Your Google Calendar events will show here.</p>';
  const t = todayStr();
  const upcoming = cal.events.filter((e) => (e.start || '').slice(0, 10) >= t).slice(0, 6);
  if (!upcoming.length) return '<p class="muted">Nothing on your calendar for the next two weeks.</p>';
  let lastDay = '';
  return `<ul class="cal">${upcoming.map((e) => {
    const day = e.start.slice(0, 10);
    const dayLabel = day === t ? 'Today' : diffDays(parseDay(day), startOfToday()) === 1 ? 'Tomorrow' : fmtDay(day);
    const head = day !== lastDay ? `<li class="cal-day mono">${esc(dayLabel)}</li>` : '';
    lastDay = day;
    const time = e.allDay ? 'all day' : new Date(e.start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${head}<li><a href="${esc(e.link || '#')}" target="_blank" rel="noopener"><span class="cal-time mono">${esc(time)}</span><span class="cal-title">${esc(e.title)}</span></a></li>`;
  }).join('')}</ul><p class="small muted mono">Updated ${new Date(cal.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>`;
}

function setupCard() {
  const done = SETUP.filter(setupDone).length;
  if (done === SETUP.length) return '';
  const next = SETUP.find((s) => !setupDone(s));
  return `<a class="setup-card" href="#/setup">
    <span class="mono small">SET UP · ${done}/${SETUP.length}</span>
    <span class="setup-next">Next: ${esc(next.title)}</span>
    <span class="bar"><span style="width:${Math.round((done / SETUP.length) * 100)}%"></span></span>
  </a>`;
}

function favicon(name) {
  return `<span class="mono-badge" aria-hidden="true">${esc((name || '?').trim().slice(0, 2).toUpperCase())}</span>`;
}

function pinnedLinks() {
  const pins = db.list('links').filter((r) => r.data.pinned && r.data.url).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  if (!pins.length) return '';
  return `<nav class="pins" aria-label="Pinned links">${pins.map((r) => `<a href="${esc(r.data.url)}" target="_blank" rel="noopener">${favicon(r.data.name)}<span>${esc(r.data.name)}</span></a>`).join('')}<a href="#/links" class="pins-all">${icon('link', 16)}<span>All</span></a></nav>`;
}

// ── LINKS ───────────────────────────────────────────────────────────────
async function viewLinks() {
  const all = db.list('links');
  const groups = LINK_CATEGORIES.map((c) => [c, all.filter((r) => (r.data.category || 'other') === c).sort((a, b) => titleOf(a).localeCompare(titleOf(b)))]).filter(([, l]) => l.length);
  return `${header('Links', { kicker: `${all.length} SAVED`, actions: `<a class="btn primary small" href="#/new/links">+ Link</a>` })}
  ${all.length ? '' : `<div class="empty"><p>Profiles, finance logins, government portals: everything you open often.</p><button type="button" class="btn primary" data-action="starter-links">Add starter links</button></div>`}
  ${groups.map(([c, list]) => `<section class="block">
    <span class="label">${esc(c === 'profile' ? 'Profiles' : c[0].toUpperCase() + c.slice(1))}</span>
    <ul class="link-list">${list.map((r) => `<li>
      <a class="link-open" href="${esc(r.data.url)}" target="_blank" rel="noopener">${favicon(r.data.name)}<span class="ll-text"><span>${esc(r.data.name)}</span><span class="mono small muted">${esc((r.data.url || '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 42))}</span></span>${icon('out', 16)}</a>
      <a class="icon-btn sm" href="#/r/${r.id}" aria-label="Edit ${esc(r.data.name)}">${icon('edit', 16)}</a>
    </li>`).join('')}</ul>
  </section>`).join('')}`;
}

// ── PROGRESS (tracking over time) ───────────────────────────────────────
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function lastNDays(n) {
  const out = [];
  const t = startOfToday();
  for (let i = n - 1; i >= 0; i--) { const d = new Date(t); d.setDate(t.getDate() - i); out.push(d); }
  return out;
}
function streak(log) {
  const t = startOfToday();
  const d = new Date(t);
  if (!log[dayKey(d)]) d.setDate(d.getDate() - 1); // today not done yet doesn't break the streak
  let n = 0;
  while (log[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function completedDay(r) {
  return r.data.completedOn || (r.data.status === 'done' ? r.updatedAt.slice(0, 10) : null);
}
function weekStart(d) { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); x.setHours(0, 0, 0, 0); return x; }

async function viewProgress() {
  const t = todayStr();
  const tasks = db.list('tasks');
  const open = tasks.filter((r) => r.data.status !== 'done');
  const overdue = open.filter((r) => r.data.due && r.data.due < t);
  const ws = weekStart(new Date());
  const doneThisWeek = tasks.filter((r) => { const c = completedDay(r); return c && parseDay(c) >= ws; }).length;
  const monthKey = t.slice(0, 7);
  const journalMonth = db.list('journal').filter((r) => (r.data.at || '').startsWith(monthKey)).length;
  const habits = db.list('habits').filter((h) => h.data.active !== false);
  const days30 = lastNDays(30);
  const bestStreak = Math.max(0, ...habits.map((h) => streak(h.data.log || {})));

  // tasks done per week, last 8 weeks
  const weeks = [];
  for (let i = 7; i >= 0; i--) { const s = new Date(ws); s.setDate(ws.getDate() - i * 7); weeks.push({ s, n: 0 }); }
  for (const r of tasks) {
    const c = completedDay(r);
    if (!c) continue;
    const w = weekStart(parseDay(c)).getTime();
    const slot = weeks.find((x) => x.s.getTime() === w);
    if (slot) slot.n++;
  }
  const maxW = Math.max(1, ...weeks.map((w) => w.n));

  // mood: day log first, then the average of journal moods that day
  const moodBy = {};
  for (const r of db.list('journal')) if (r.data.mood && r.data.at) (moodBy[r.data.at.slice(0, 10)] ||= []).push(Number(r.data.mood));
  for (const k of Object.keys(moodBy)) moodBy[k] = Math.round(moodBy[k].reduce((a, b) => a + b, 0) / moodBy[k].length);
  for (const r of db.list('days')) if (r.data.mood && r.data.date) moodBy[r.data.date] = Number(r.data.mood);
  const moods = days30.map((d) => ({ d, v: moodBy[dayKey(d)] || null }));
  const logged = moods.filter((m) => m.v);
  const avgMood = logged.length ? (logged.reduce((a, m) => a + m.v, 0) / logged.length).toFixed(1) : '–';

  const goals = db.list('goals').filter((g) => g.data.status === 'active' || !g.data.status);

  const tile = (v, k, cls = '') => `<div class="stat"><span class="stat-v ${cls}">${v}</span><span class="mono small muted">${esc(k)}</span></div>`;
  return `${header('Progress', { kicker: 'TRACKING' })}
  <div class="stats">
    ${tile(doneThisWeek, 'TASKS DONE THIS WEEK')}
    ${tile(open.length, 'OPEN TASKS')}
    ${tile(overdue.length, 'OVERDUE', overdue.length ? 'warn' : '')}
    ${tile(bestStreak, 'BEST HABIT STREAK')}
    ${tile(journalMonth, 'JOURNAL ENTRIES THIS MONTH')}
    ${tile(avgMood, 'AVG MOOD · 30 DAYS')}
  </div>

  <section class="block">
    <div class="label-row"><span class="label">Habits · last 30 days</span><a class="link" href="#/m/habits">Edit</a></div>
    ${habits.length ? habits.map((h) => {
      const log = h.data.log || {};
      const done = days30.filter((d) => log[dayKey(d)]).length;
      const target = Math.round(((Number(h.data.perWeek) || 7) / 7) * 30);
      return `<div class="habit-row">
        <div class="pr-top"><span>${esc(h.data.name)}</span><span class="mono small muted">${streak(log)}d streak · ${done}/${target}</span></div>
        <div class="hgrid" role="img" aria-label="${esc(h.data.name)}: done on ${done} of the last 30 days">${days30.map((d) => {
          const on = !!log[dayKey(d)];
          return `<span class="${on ? 'on' : ''}${dayKey(d) === t ? ' today' : ''}" title="${fmtDay(dayKey(d))}: ${on ? 'done' : 'not done'}"></span>`;
        }).join('')}</div>
      </div>`;
    }).join('') : `<p class="muted">No habits yet. <a class="link" href="#/new/habits">Add one</a></p>`}
  </section>

  <div class="grid-2">
    <section class="block">
      <span class="label">Tasks done per week</span>
      <div class="wbars" role="img" aria-label="Tasks done per week, last 8 weeks: ${weeks.map((w) => w.n).join(', ')}">
        ${weeks.map((w, i) => `<div class="wbar" title="Week of ${fmtDay(dayKey(w.s))}: ${w.n} done">
          <span class="mono small ${i === weeks.length - 1 || w.n === maxW ? '' : 'invisible'}">${w.n}</span>
          <span class="wbar-fill" style="height:${Math.round((w.n / maxW) * 100)}%"></span>
        </div>`).join('')}
      </div>
      <div class="wbar-axis mono small muted"><span>${fmtDay(dayKey(weeks[0].s))}</span><span>this week</span></div>
    </section>

    <section class="block">
      <span class="label">Mood · last 30 days</span>
      <div class="mchart" role="img" aria-label="Mood over the last 30 days, average ${avgMood}">
        ${moods.map((m) => `<span class="mcol" title="${fmtDay(dayKey(m.d))}: ${m.v ? `mood ${m.v}` : 'not logged'}">${m.v ? `<span class="mdot" style="bottom:${(m.v - 1) * 25}%"></span>` : ''}</span>`).join('')}
      </div>
      <div class="wbar-axis mono small muted"><span>${fmtDay(dayKey(days30[0]))}</span><span>today</span></div>
      ${logged.length ? '' : '<p class="small muted">Tap a mood on Now each day, or speak in the journal.</p>'}
    </section>
  </div>

  <section class="block">
    <div class="label-row"><span class="label">Active goals</span><a class="link" href="#/plan">Plan</a></div>
    ${goals.length ? goals.map((g) => progressRow(g)).join('') : '<p class="muted">No active goals.</p>'}
  </section>`;
}

// ── GMAIL INBOX (job suggestions) ───────────────────────────────────────
async function viewInbox() {
  const list = await gmail.suggestions();
  const gm = (await db.kvGet('gmail')) || {};
  const last = await db.kvGet('gmailLastScan');
  const statuses = MODULE.jobs.fields.find((x) => x.k === 'status').options;
  return `${header('From Gmail', { kicker: 'JOB APPLICATIONS' })}
  <section class="block">
    <button type="button" class="btn primary wide" data-action="gmail-scan">Scan Gmail</button>
    <p class="small muted" id="scan-status">${gm.clientId ? (last ? `Last scan ${new Date(last).toLocaleString('en-IN')}` : 'Never scanned. The first scan looks back ' + (gm.firstDays || 90) + ' days.') : 'Set up Gmail in Settings first.'}</p>
  </section>
  ${list.length ? list.map((s) => `<form class="block mail" data-form="gmail-accept" data-msg="${esc(s.msgId)}">
    <div class="label-row"><span class="label">${s.kind === 'update' ? 'Status update' : 'New application'} · ${fmtDay(s.date)}</span><a class="link" href="${esc(gmail.mailLink(s.threadId))}" target="_blank" rel="noopener">Open email</a></div>
    <p class="mail-subj">${esc(s.subject)}</p>
    <p class="small muted">${esc(s.from)} · ${esc(s.snippet)}</p>
    <div class="mail-fields">
      <div class="field"><label for="c-${esc(s.msgId)}">Company</label><input id="c-${esc(s.msgId)}" name="company" value="${esc(s.kind === 'update' && s.jobId && db.get(s.jobId) ? db.get(s.jobId).data.company : s.company)}" ${s.kind === 'update' ? 'readonly' : ''}></div>
      <div class="field"><label for="r-${esc(s.msgId)}">Role</label><input id="r-${esc(s.msgId)}" name="role" value="${esc(s.kind === 'update' && s.jobId && db.get(s.jobId) ? db.get(s.jobId).data.role || '' : s.role)}" ${s.kind === 'update' ? 'readonly' : ''}></div>
      <div class="field"><label for="s-${esc(s.msgId)}">Status</label><select id="s-${esc(s.msgId)}" name="status">${statuses.map((o) => `<option ${o === s.status ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>
    </div>
    <div class="form-actions"><button class="btn primary" type="submit">${s.kind === 'update' ? 'Update job' : 'Add to Jobs'}</button><button class="btn ghost" type="button" data-action="gmail-ignore" data-msg="${esc(s.msgId)}">Ignore</button></div>
  </form>`).join('') : `<div class="empty"><p>No suggestions waiting.</p></div>`}`;
}

// ── DRIVE → TRAVEL ──────────────────────────────────────────────────────
let driveFound = [];
async function viewDriveTravel() {
  const ds = await drive.settings();
  const setUp = !!(await google.clientId());
  const fresh = driveFound.filter((p) => !drive.existing(p));
  const already = driveFound.length - fresh.length;
  return `${header('Import from Drive', { kicker: 'Travel' })}
  <p class="lead">Reads the folder names inside <b>${esc(ds.folder)}</b> in your Google Drive (names only, never file contents). A destination with a passport, visa, ticket, boarding pass or booking inside is marked travelled. Tap to switch any place before adding.</p>
  <form class="form" data-form="drive-folder">
    <div class="field"><label for="dv-folder">Folder name in Drive</label><input id="dv-folder" name="folder" value="${esc(ds.folder)}"></div>
  </form>
  <button type="button" class="btn primary wide" data-action="drive-scan" ${setUp ? '' : 'disabled'}>Scan Drive</button>
  <p class="small muted" id="drive-status">${setUp ? (driveFound.length ? `${plural(driveFound.length, 'destination')} found${already ? ` · ${already} already in Travel` : ''}` : '') : 'Add your Google client ID in Settings first.'}</p>
  ${fresh.length ? `<form data-form="drive-import">
    <ul class="drive-list">${fresh.map((p, i) => `<li>
      <label class="dl-check"><input type="checkbox" name="pick" value="${i}" checked><span class="sr">Include ${esc(p.place)}</span></label>
      <div class="dl-body">
        <b>${esc(p.place)}</b>
        <span class="small muted">${p.files} file${p.files === 1 ? '' : 's'}${p.evidence.length ? ` · ${esc(p.evidence.slice(0, 2).join(', '))}` : ' · no tickets or visa'}</span>
      </div>
      <div class="seg" role="radiogroup" aria-label="${esc(p.place)}">
        <label><input type="radio" name="t${i}" value="1" ${p.travelled ? 'checked' : ''}><span>Travelled</span></label>
        <label><input type="radio" name="t${i}" value="0" ${p.travelled ? '' : 'checked'}><span>Not yet</span></label>
      </div>
    </li>`).join('')}</ul>
    <div class="action-bar"><button class="btn primary" type="submit">Add ${plural(fresh.length, 'place')}</button></div>
  </form>` : ''}`;
}

// ── GUIDED WEEKLY REVIEW ────────────────────────────────────────────────
async function viewReview() {
  const t0 = startOfToday();
  const start = new Date(t0); start.setDate(start.getDate() - 6);
  const days7 = lastNDays(7);
  const inWeek = (s) => s && parseDay(s) >= start;
  const doneTasks = db.list('tasks').filter((r) => inWeek(completedDay(r)));
  const habits = db.list('habits').filter((h) => h.data.active !== false);
  const moods = days7.map((d) => db.list('days').find((r) => r.data.date === dayKey(d))?.data.mood).filter(Boolean);
  const avgMood = moods.length ? (moods.reduce((a, b) => a + Number(b), 0) / moods.length).toFixed(1) : '–';
  const entries = db.list('journal').filter((r) => inWeek((r.data.at || '').slice(0, 10))).length;
  const hist = (await db.allHistory()).filter((h) => h.module === 'jobs' && Date.parse(h.at) >= start.getTime());
  const jobsTouched = new Set(hist.map((h) => h.recordId)).size;
  const weekGoals = db.list('goals').filter((g) => g.data.horizon === 'week' && g.data.status !== 'dropped');
  const overdue = db.list('tasks').filter((r) => r.data.status !== 'done' && r.data.due && r.data.due < todayStr()).length;

  return `${header('Weekly review', { kicker: `${fmtDay(dayKey(start))} – ${fmtDay(dayKey(t0))}` })}
  <p class="lead">Ten minutes. Look at what happened, then answer four questions. It's saved under Plan → Reviews.</p>
  <div class="stats">
    <div class="stat"><span class="stat-v">${doneTasks.length}</span><span class="mono">tasks done</span></div>
    <div class="stat"><span class="stat-v">${overdue}</span><span class="mono">tasks overdue</span></div>
    <div class="stat"><span class="stat-v">${avgMood}</span><span class="mono">average mood</span></div>
    <div class="stat"><span class="stat-v">${entries}</span><span class="mono">journal entries</span></div>
    <div class="stat"><span class="stat-v">${jobsTouched}</span><span class="mono">applications moved</span></div>
    <div class="stat"><span class="stat-v">${weekGoals.length ? Math.round(weekGoals.reduce((a, g) => a + (Number(g.data.progress) || 0), 0) / weekGoals.length) + '%' : '–'}</span><span class="mono">weekly goals</span></div>
  </div>
  ${habits.length ? `<section class="block"><span class="label">Habits this week</span><ul class="simple">${habits.map((h) => {
    const n = days7.filter((d) => (h.data.log || {})[dayKey(d)]).length;
    const target = Math.min(7, Number(h.data.perWeek) || 7);
    return `<li><div><span class="l"><span class="dot" style="--c:${n >= target ? 'var(--accent)' : 'var(--warn)'}"></span><span>${esc(h.data.name)}</span></span><span class="r">${n}/${target}</span></div></li>`;
  }).join('')}</ul></section>` : ''}
  ${doneTasks.length ? `<section class="block"><span class="label">You finished</span><ul class="simple">${doneTasks.slice(0, 6).map((r) => `<li><a href="#/r/${r.id}"><span class="l"><span class="dot"></span><span>${esc(titleOf(r))}</span></span><span class="r">${fmtDay(completedDay(r))}</span></a></li>`).join('')}</ul></section>` : ''}
  <form class="form" data-form="review">
    <div class="field"><label for="rv-well">What went well?</label><textarea id="rv-well" name="wentWell" rows="3"></textarea></div>
    <div class="field"><label for="rv-didnt">What didn't, and why?</label><textarea id="rv-didnt" name="didnt" rows="3"></textarea></div>
    <div class="field"><label for="rv-learned">What did you learn?</label><textarea id="rv-learned" name="learned" rows="2"></textarea></div>
    <div class="field"><label for="rv-next">Top 3 for next week (one per line, they become weekly goals)</label><textarea id="rv-next" name="next" rows="3"></textarea></div>
    <fieldset class="field"><legend>Rate the week</legend><div class="mood">${[1, 2, 3, 4, 5].map((n) => `<label class="rate"><input type="radio" name="score" value="${n}"><span>${n}</span></label>`).join('')}</div></fieldset>
    <div class="form-actions"><button class="btn primary wide" type="submit">Save review</button></div>
  </form>`;
}

// ── SETUP GUIDE ─────────────────────────────────────────────────────────
async function viewSetup() {
  const done = SETUP.filter(setupDone).length;
  return `${header('Set up', { kicker: `${done} OF ${SETUP.length} DONE` })}
  <p class="muted lead">Enter these once. After that the app reminds you before anything expires or is due. Each step takes 2–10 minutes; do them in any order.</p>
  <ol class="steps">${SETUP.map((s, i) => {
    const ok = setupDone(s);
    const count = s.modules.reduce((n, m) => n + db.list(m).length, 0);
    return `<li class="${ok ? 'ok' : ''}">
      <span class="step-no mono">${ok ? icon('check', 16) : String(i + 1).padStart(2, '0')}</span>
      <div class="step-body">
        <span class="step-title">${esc(s.title)}${count ? ` <span class="mono small muted">· ${count}</span>` : ''}</span>
        <span class="small muted">${esc(s.why)}</span>
        <span class="step-actions">
          ${s.starter && !count ? '<button type="button" class="btn primary small" data-action="starter-links">Add starter links</button>' : ''}
          ${s.modules.map((m) => `<a class="btn ${ok || s.starter ? 'ghost' : 'primary'} small" href="#/new/${m}${s.query ? `?${s.query}` : ''}">+ ${esc(MODULE[m].name)}</a>`).join('')}
          ${count ? `<a class="link" href="#/${s.modules[0] === 'links' ? 'links' : `m/${s.modules[0]}`}">View</a>` : ''}
        </span>
      </div>
    </li>`;
  }).join('')}</ol>`;
}

function progressRow(g) {
  const p = Math.max(0, Math.min(100, Number(g.data.progress) || 0));
  return `<a class="progress-row" href="#/r/${g.id}">
    <span class="pr-top"><span>${esc(g.data.title)}</span><span class="mono small muted">${p}%</span></span>
    <span class="bar"><span style="width:${p}%"></span></span>
  </a>`;
}

// ── PLAN ────────────────────────────────────────────────────────────────
async function viewPlan(horizon = 'year') {
  const hs = ['life', 'year', 'quarter', 'month', 'week'];
  const goals = db.list('goals').filter((g) => g.data.horizon === horizon).sort((a, b) => (a.data.status === 'active' ? -1 : 1) - (b.data.status === 'active' ? -1 : 1));
  const revisit = reminders().filter((x) => x.r.module === 'decisions');
  const lastReview = db.list('reviews').sort((a, b) => (b.data.date || '').localeCompare(a.data.date || ''))[0];
  return `${header('Plan', { kicker: 'Where you are going' })}
  <nav class="tabs" aria-label="Horizon">${hs.map((h) => `<a href="#/plan/${h}" class="${h === horizon ? 'on' : ''}" aria-current="${h === horizon ? 'page' : 'false'}">${h}</a>`).join('')}</nav>
  <section class="block">
    <div class="label-row"><span class="label">${esc(horizon)} goals</span><a class="link" href="#/new/goals?horizon=${horizon}">+ Goal</a></div>
    ${goals.length ? goals.map((g) => {
      const parent = g.data.parent && db.get(g.data.parent);
      return `${progressRow(g)}${parent ? `<p class="small muted indent">part of ${esc(titleOf(parent))}</p>` : ''}`;
    }).join('') : '<p class="muted">None yet.</p>'}
  </section>
  <div class="grid-2">
    <section class="block">
      <span class="label">Review</span>
      <p class="muted small">${lastReview ? `Last: ${esc(lastReview.data.period)} review, ${fmtDay(lastReview.data.date)}` : 'No reviews yet. 15 minutes every Sunday is the habit that makes all of this work.'}</p>
      <a class="btn primary wide" href="#/review">Start weekly review</a>
    </section>
    <section class="block">
      <span class="label">Decisions</span>
      <p class="muted small">${revisit.length ? `${revisit.length} decision(s) due for a check-back.` : 'Log big decisions with what you expect, then check back.'}</p>
      <a class="btn ghost wide" href="#/m/decisions">Decision log</a>
    </section>
  </div>
  <section class="block"><span class="label">Everything in Plan</span><ul class="simple">
    ${['tasks', 'habits', 'goals', 'reviews', 'decisions', 'lessons', 'vision'].map((m) => `<li><a href="#/m/${m}"><span class="l"><span>${esc(MODULE[m].name)}</span></span><span class="r">${db.list(m).length} ›</span></a></li>`).join('')}
    <li><a href="#/progress"><span class="l"><span>Progress & streaks</span></span><span class="r">›</span></a></li>
  </ul></section>`;
}

// ── JOURNAL ─────────────────────────────────────────────────────────────
function statusText(s) {
  return {
    pending: 'Waiting to transcribe…',
    transcribing: 'Transcribing…',
    failed: 'Transcription failed. Open to retry.',
    'no-transcriber': 'Audio note. Play it below, or type what you said.',
  }[s] || '';
}

async function viewJournal() {
  const entries = db.list('journal').sort((a, b) => (b.data.at || '').localeCompare(a.data.at || ''));
  const byDay = new Map();
  for (const e of entries) {
    const k = (e.data.at || '').slice(0, 10);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  return `${header('Journal', { kicker: `${entries.length} ${entries.length === 1 ? 'ENTRY' : 'ENTRIES'}` })}
  <section class="block center">
    <button type="button" class="mic-big" data-action="record" aria-label="Record a voice entry">${icon('mic', 34)}</button>
    <p class="muted small">Speak in Hindi, English or both. It's written down as you talk; fix anything, then save.</p>
    <div class="links center-links"><a class="link" href="#/new/journal">Type instead</a><button type="button" class="link" data-action="record-audio">Save as audio only</button></div>
  </section>
  ${[...byDay.entries()].map(([day, list]) => `<section class="block">
    <span class="label">${day ? fmtDay(day) : 'Undated'}</span>
    ${list.map((e) => `<a class="entry" href="#/r/${e.id}">
      <span class="mono small muted">${fmtTime(e.data.at)}${e.data.kind === 'daily journal' ? ' · DAILY' : ''}${e.data.mood ? ` · MOOD ${e.data.mood}` : ''}</span>
      <span>${esc(e.data.text || statusText(e.data.status) || 'Empty entry')}</span>
    </a>`).join('')}
  </section>`).join('') || emptyState('No entries yet. Tap the mic and talk for 30 seconds.')}`;
}

// ── LIFE (all modules) ─────────────────────────────────────────────────
// ── LIFE: 8 rooms ───────────────────────────────────────────────────────
const sumOf = (mod, k) => db.list(mod).reduce((n, r) => n + (Number(r.data[k]) || 0), 0);
// accounts count in net worth unless "Count in net worth" is unticked (older items have no tick: counted)
const isCounted = (a) => a.data.counted !== false;
const assetsTotal = () => db.list('accounts').filter(isCounted).reduce((n, r) => n + (Number(r.data.value) || 0), 0);
const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
function roomReminders(room) {
  return reminders().filter((x) => room.modules.includes(x.r.module));
}
function roomKpis(room) {
  const n = (m) => db.list(m).length;
  switch (room.id) {
    case 'career': {
      const jobs = db.list('jobs');
      return [['Active applications', jobs.filter((j) => !isDone(j) && j.data.status !== 'to apply').length], ['Interviews', jobs.filter((j) => j.data.status === 'interview').length]];
    }
    case 'money': return [['Invested', inr(assetsTotal())], ['Loans outstanding', inr(sumOf('loans', 'outstanding'))]];
    case 'health': return [['Medical records', n('medical')], ['Medicines', n('medicines')]];
    case 'people': return [['People', n('people')], ['Favours open', db.list('favours').filter((f) => !f.data.done).length]];
    case 'home': return [['Vehicles', n('vehicles')], ['Documents', n('documents')]];
    case 'learning': return [['Reading', db.list('books').filter((b) => b.data.status === 'reading').length], ['Books done', db.list('books').filter((b) => b.data.status === 'done').length]];
    case 'travel': return [['Trips', n('trips')], ['Countries', new Set(db.list('trips').map((x) => (x.data.country || '').trim().toLowerCase()).filter(Boolean)).size]];
    default: return [['Journal entries', n('journal')], ['Links', n('links')]];
  }
}
function roomFact(room) {
  const urgent = roomReminders(room).find((x) => x.days <= 14);
  const second = room.modules.map((m) => MODULE[m].name).slice(0, 3).join(', ');
  if (urgent) return [`${titleOf(urgent.r)}: ${urgent.label} · ${urgent.days < 0 ? `${-urgent.days}d overdue` : rel(urgent.days)}`, second];
  const total = room.modules.reduce((s, m) => s + db.list(m).length, 0);
  if (!total) return ['Nothing here yet', second];
  const [k1, v1] = roomKpis(room)[0];
  const word = v1 === 1 ? k1.toLowerCase().replace(/ies\b/, 'y').replace(/s\b/, '') : k1.toLowerCase();
  return [`${v1} ${word}`, second];
}

async function calendarCard(cal, t) {
  const setUp = !!(await google.clientId());
  const lastSync = await autosync.lastRun();
  const ago = lastSync ? Math.max(1, Math.round((Date.now() - Date.parse(lastSync)) / 6e4)) : null;
  const status = autosync.connected()
    ? `<button type="button" class="link sync-pill" data-action="google-sync" title="Sync Gmail, Calendar, Tasks and Drive now">${ago === null ? 'Syncing…' : ago < 60 ? `Synced ${ago}m ago` : 'Sync now'} ↻</button>`
    : `<button type="button" class="link" data-action="google-connect">Connect Google</button>`;
  const head = `<div class="label-row"><span class="label">Next on your calendar</span>${status}</div>`;
  // Home stays quiet until Google is connected: the Today header carries the one "Connect Google" link
  if (!setUp || !cal.at) return '';
  const t0 = startOfToday();
  const upcoming = cal.events.filter((e) => (e.start || '').slice(0, 10) > t && !e.mine).slice(0, 6); // today's are already in Today
  const madeTasks = new Set(db.list('tasks').map((x) => x.data.fromEvent).filter(Boolean));
  let last = '';
  const rows = upcoming.map((e) => {
    const day = e.start.slice(0, 10);
    const dd = diffDays(parseDay(day), t0);
    const head2 = day !== last ? `<li class="cal-day">${dd === 0 ? 'Today' : dd === 1 ? 'Tomorrow' : esc(fmtDay(day))}</li>` : '';
    last = day;
    const time = e.allDay ? 'All day' : new Date(e.start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${head2}<li class="cal-ev"><span class="cal-time">${esc(time)}</span><a class="cal-title" href="${esc(e.link || '#')}" target="_blank" rel="noopener">${esc(e.title)}</a>${madeTasks.has(e.id) ? '<span class="pill ghost">task</span>' : `<button type="button" class="chip mini" data-action="event-task" data-eid="${esc(e.id)}" aria-label="Make a task from ${esc(e.title)}">+ Task</button>`}</li>`;
  }).join('');
  return `<section class="block cal-card">${head}${rows ? `<ul class="cal">${rows}</ul>` : '<p class="muted small">Nothing else on your calendar for the next two weeks.</p>'}</section>`;
}

function lifeHtml() {
  const recent = db.all().filter((r) => MODULE[r.module]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const ago = (iso) => { const m = (Date.now() - Date.parse(iso)) / 6e4; return m < 60 ? `${Math.max(1, Math.round(m))}m` : m < 1440 ? `${Math.round(m / 60)}h` : m < 2880 ? 'Yesterday' : fmtDay(iso.slice(0, 10)); };
  return `<section class="block" id="life" aria-label="Everything">
    <h2 class="section-title">Everything</h2>
    <div class="rooms">${ROOMS.map((room) => {
      const late = roomReminders(room).filter((x) => x.days < 0).length;
      const [f1, f2] = roomFact(room);
      return `<a class="room-card ${late ? 'alert' : ''}" href="#/room/${room.id}" style="--c:${room.color}">
        <span class="rc-top"><span class="rc-name">${esc(room.name)}</span>${late ? `<span class="badge">${late}</span>` : `<span class="dot" style="--c:${room.color}"></span>`}</span>
        <span class="rc-fact">${esc(f1)}<span>${esc(f2)}</span></span>
      </a>`;
    }).join('')}</div>
  </section>
  <div class="grid-2">
    ${recent.length ? `<section class="block"><span class="label">Recently changed</span><ul class="simple">${recent.map((r) => `<li><a href="#/r/${r.id}"><span class="l"><span class="dot" style="--c:${colorOf(r.module)}"></span><span>${esc(r.module === 'journal' ? 'Journal entry' : titleOf(r))}</span></span><span class="r">${ago(r.updatedAt)}</span></a></li>`).join('')}</ul></section>` : '<div></div>'}
    <section class="block"><span class="label">More</span><ul class="simple">
      <li><a href="#/setup"><span class="l"><span>Set up guide</span></span><span class="r">${SETUP.filter(setupDone).length}/${SETUP.length}</span></a></li>
      <li><a href="#/progress"><span class="l"><span>Progress & streaks</span></span><span class="r">›</span></a></li>
      <li><a href="#/settings"><span class="l"><span>Settings</span></span><span class="r">›</span></a></li>
      <li><a href="#/trash"><span class="l"><span>Trash</span></span><span class="r">${db.trash().length}</span></a></li>
    </ul></section>
  </div>`;
}

async function viewLife() {
  // Life lives on the home screen now: show it there, scrolled to the rooms
  const html = await viewNow();
  setTimeout(() => document.getElementById('life')?.scrollIntoView({ block: 'start' }), 30);
  return html;
}

function collectionHref(m) {
  return m === 'journal' ? '#/journal' : m === 'links' ? '#/links' : `#/m/${m}`;
}

// ── visual building blocks (single series, room colour, labelled) ──────
function hbars(rows, { fmt = (v) => v, total = null } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="hbars">${rows.map((r) => `<div class="hb-row" title="${esc(r.label)}: ${esc(String(fmt(r.value)))}">
    <span class="hb-label">${esc(r.label)}</span>
    <span class="hb-track"><span class="hb-fill" style="width:${r.value ? Math.max(3, Math.round((r.value / max) * 100)) : 0}%"></span></span>
    <span class="hb-val">${esc(String(fmt(r.value)))}${total ? `<small> ${Math.round((r.value / total) * 100)}%</small>` : ''}</span>
  </div>`).join('')}</div>`;
}
function vbars(series, { caption = '' } = {}) {
  const max = Math.max(1, ...series.map((x) => x.value));
  return `<div class="vbars" role="img" aria-label="${esc(caption)}: ${series.map((x) => `${x.label} ${x.value}`).join(', ')}">${series.map((x, i) => `<div class="vb" title="${esc(x.label)}: ${x.value}">
    <span class="vb-v ${series.length <= 6 || i === series.length - 1 || x.value === max ? '' : 'invisible'}">${x.value}</span>
    <span class="vb-fill" style="height:${Math.round((x.value / max) * 100)}%"></span>
    <span class="vb-l">${esc(x.label)}</span>
  </div>`).join('')}</div>`;
}
function bigNums(pairs) {
  return `<div class="bignums">${pairs.map(([k, v, cls]) => `<div class="bn"><b class="${cls || ''}">${esc(String(v))}</b><span>${esc(k)}</span></div>`).join('')}</div>`;
}
function heatmap(dayMap, weeks = 12) {
  const t0 = startOfToday();
  const start = new Date(t0); start.setDate(start.getDate() - (weeks * 7 - 1) - ((t0.getDay() + 6) % 7 === 6 ? 0 : 0));
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const k = dayKey(d); cells.push(`<span class="${dayMap[k] ? 'on' : ''}" title="${fmtDay(k)}${dayMap[k] ? ` · ${dayMap[k]}` : ''}"></span>`); }
  return `<div class="heat" style="grid-template-columns:repeat(${weeks}, minmax(0,1fr))">${cells.join('')}</div>`;
}
function monthStrip(events) {
  const t0 = startOfToday();
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(t0.getFullYear(), t0.getMonth() + i, 1); return { y: d.getFullYear(), m: d.getMonth(), label: d.toLocaleDateString('en-IN', { month: 'short' }), items: [] }; });
  for (const e of events) { const d = parseDay(e.date); const slot = months.find((x) => x.y === d.getFullYear() && x.m === d.getMonth()); if (slot) slot.items.push(e); }
  return `<div class="mstrip">${months.map((x) => `<div class="ms ${x.items.length ? 'has' : ''}" title="${esc(x.items.map((e) => e.label).join(', '))}"><span class="ms-n">${x.items.length || ''}</span><span class="ms-l">${x.label}</span></div>`).join('')}</div>`;
}
const card = (title, body, extra = '') => `<section class="vcard"><div class="vc-head"><span>${esc(title)}</span>${extra}</div>${body}</section>`;
const chipsOf = (arr) => `<div class="vchips">${arr.map((x) => `<span>${esc(x)}</span>`).join('')}</div>`;

function roomDashboard(room) {
  const t0 = startOfToday();
  const rems = roomReminders(room).filter((x) => x.days <= 60);
  const upcomingList = rems.length ? `<ul class="simple">${rems.slice(0, 4).map((x) => `<li><a href="#/r/${x.r.id}"><span class="l"><span>${esc(titleOf(x.r))} · ${esc(x.label)}</span></span><span class="r ${x.days < 0 ? 'late-t' : ''}">${x.days < 0 ? `${-x.days}d late` : rel(x.days)}</span></a></li>`).join('')}</ul>` : '';
  const out = [];
  switch (room.id) {
    case 'career': {
      const jobs = db.list('jobs');
      const by = (st) => jobs.filter((j) => j.data.status === st).length;
      const active = jobs.filter((j) => ['applied', 'screening', 'interview', 'offer'].includes(j.data.status)).length;
      out.push(bigNums([['active', active], ['interviews', by('interview')], ['offers', by('offer')]]));
      if (jobs.length) out.push(card('Pipeline', hbars([['To apply', by('to apply')], ['Applied', by('applied')], ['Screening', by('screening')], ['Interview', by('interview')], ['Offer', by('offer')], ['Rejected', by('rejected')], ['Ghosted', by('ghosted')]].filter(([, v], i) => v || i < 5).map(([label, value]) => ({ label, value })))));
      const ws = weekStart(new Date());
      const weeks = Array.from({ length: 8 }, (_, i) => { const s = new Date(ws); s.setDate(ws.getDate() - (7 - i) * 7); return { s, value: 0, label: i === 7 ? 'now' : `${s.getDate()}/${s.getMonth() + 1}` }; });
      for (const j of jobs) { if (!j.data.appliedOn) continue; const w = weekStart(parseDay(j.data.appliedOn)).getTime(); const slot = weeks.find((x) => x.s.getTime() === w); if (slot) slot.value++; }
      if (jobs.some((j) => j.data.appliedOn)) out.push(card('Applications per week', vbars(weeks, { caption: 'Applications per week' })));
      break;
    }
    case 'money': {
      out.push(pasteLinkBox());
      const invested = assetsTotal(); const loans = sumOf('loans', 'outstanding');
      const uncounted = db.list('accounts').filter((a) => !isCounted(a) && Number(a.data.value));
      out.push(bigNums([['net worth', inr(invested - loans)], ['assets', inr(invested)], ['loans & cards', inr(loans), loans ? 'warn-t' : '']]));
      const owners = {};
      for (const a of db.list('accounts').filter(isCounted)) { const o = a.data.owner || 'unassigned'; owners[o] = (owners[o] || 0) + (Number(a.data.value) || 0); }
      const ownerRows = Object.entries(owners).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([o, value]) => ({ label: { me: 'Mine', spouse: 'Spouse', joint: 'Joint' }[o] || 'Unassigned', value }));
      if (ownerRows.length > 1) out.push(card('By person', hbars(ownerRows, { fmt: inr, total: invested })));
      const kinds = {};
      for (const a of db.list('accounts').filter(isCounted)) kinds[a.data.kind || 'other'] = (kinds[a.data.kind || 'other'] || 0) + (Number(a.data.value) || 0);
      const rows = Object.entries(kinds).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label: label[0].toUpperCase() + label.slice(1), value }));
      if (rows.length) out.push(card('Where your money is', hbars(rows, { fmt: inr, total: invested })));
      const snaps = db.list('networth').filter((r) => r.data.month).sort((a, b) => a.data.month.localeCompare(b.data.month)).slice(-12);
      if (snaps.length > 1) out.push(card('Net worth by month', vbars(snaps.map((r) => ({ label: (() => { const [y, m] = r.data.month.split('-').map(Number); return `${new Date(y, (m || 1) - 1, 1).toLocaleDateString('en-IN', { month: 'short' })} ’${String(y).slice(2)}`; })(), value: Math.round(((Number(r.data.assets) || 0) - (Number(r.data.liabilities) || 0)) / 1e5 * 10) / 10 })), { caption: 'Net worth in lakh' })));
      if (uncounted.length) out.push(card('Not counted in net worth', `<ul class="simple">${uncounted.map((a) => `<li><a href="#/r/${a.id}"><span class="l"><span>${esc(a.data.name)}</span></span><span class="r">${inr(Number(a.data.value) || 0)}</span></a></li>`).join('')}</ul>`));
      break;
    }
    case 'health': {
      const moodBy = {};
      for (const r of db.list('days')) if (r.data.mood) moodBy[r.data.date] = Number(r.data.mood);
      const days30 = lastNDays(30);
      const logged = days30.filter((d) => moodBy[dayKey(d)]);
      out.push(bigNums([['avg mood · 30d', logged.length ? (logged.reduce((a, d) => a + moodBy[dayKey(d)], 0) / logged.length).toFixed(1) : '–'], ['medicines', db.list('medicines').length], ['records', db.list('medical').length]]));
      if (logged.length) out.push(card('Mood · last 30 days', `<div class="mchart">${days30.map((d) => { const v = moodBy[dayKey(d)]; return `<span class="mcol" title="${fmtDay(dayKey(d))}: ${v || 'not logged'}">${v ? `<span class="mdot" style="bottom:${(v - 1) * 25}%"></span>` : ''}</span>`; }).join('')}</div>`));
      const habits = db.list('habits').filter((h) => h.data.active !== false);
      if (habits.length) { const m = {}; for (const h of habits) for (const k of Object.keys(h.data.log || {})) m[k] = (m[k] || 0) + 1; out.push(card('Habits · 12 weeks', heatmap(m))); }
      break;
    }
    case 'people': {
      const ppl = db.list('people');
      const bdays = ppl.filter((p) => p.data.birthday).map((p) => { const b = parseDay(p.data.birthday); const d = new Date(t0.getFullYear(), b.getMonth(), b.getDate()); if (d < t0) d.setFullYear(d.getFullYear() + 1); return { p, days: diffDays(d, t0), d }; }).sort((a, b) => a.days - b.days);
      out.push(bigNums([['people', ppl.length], ['birthdays this month', bdays.filter((x) => x.d.getMonth() === t0.getMonth() && x.days <= 31).length]]));
      if (bdays.length) out.push(card('Next birthdays', `<div class="bstrip">${bdays.slice(0, 6).map((x) => `<a href="#/r/${x.p.id}" class="bs"><b>${x.days === 0 ? 'Today' : x.days}</b><span>${x.days === 0 ? '' : x.days === 1 ? 'day' : 'days'}</span><em>${esc(x.p.data.name)}</em></a>`).join('')}</div>`));
      const quiet = ppl.filter((p) => p.data.lastContact).map((p) => ({ p, ago: diffDays(t0, parseDay(p.data.lastContact)) })).sort((a, b) => b.ago - a.ago).slice(0, 4);
      if (quiet.length) out.push(card("Haven't talked in a while", `<ul class="simple">${quiet.map((x) => `<li><a href="#/r/${x.p.id}"><span class="l"><span>${esc(x.p.data.name)}</span></span><span class="r">${x.ago} days</span></a></li>`).join('')}</ul>`));
      break;
    }
    case 'home': {
      out.push(bigNums([['vehicles', db.list('vehicles').length], ['documents', db.list('documents').length], ['things', db.list('possessions').length]]));
      const ev = [];
      for (const m of room.modules) for (const r of db.list(m)) for (const c of countdownsOf(r)) if (c.days >= 0 && c.days <= 365) { const d = new Date(t0); d.setDate(d.getDate() + c.days); ev.push({ date: dayKey(d), label: `${titleOf(r)}: ${c.fd.label}` }); }
      if (ev.length) out.push(card('Renewals · next 12 months', monthStrip(ev)));
      break;
    }
    case 'learning': {
      const books = db.list('books');
      out.push(bigNums([['reading', books.filter((b) => b.data.status === 'reading').length], ['finished', books.filter((b) => b.data.status === 'done').length], ['courses', db.list('courses').length]]));
      const reading = books.filter((b) => b.data.status === 'reading');
      if (reading.length) out.push(card('Reading now', chipsOf(reading.map((b) => b.data.title))));
      break;
    }
    case 'travel': {
      const trips = db.list('trips');
      const countries = new Set(trips.map((x) => (x.data.country || x.data.place || '').trim()).filter(Boolean));
      out.push(bigNums([['places visited', countries.size], ['trips', trips.length], ['to go', db.list('travelwish').length]]));
      const years = {};
      for (const x of trips) if (x.data.from) { const y = x.data.from.slice(0, 4); years[y] = (years[y] || 0) + 1; }
      const ys = Object.keys(years).sort().slice(-6);
      if (ys.length > 1) out.push(card('Trips per year', vbars(ys.map((y) => ({ label: y, value: years[y] })), { caption: 'Trips per year' })));
      if (trips.length) out.push(card('Been to', chipsOf(trips.map((x) => x.data.place))));
      if (db.list('travelwish').length) out.push(card('Want to go', chipsOf(db.list('travelwish').map((x) => x.data.place))));
      break;
    }
    case 'me': {
      const m = {};
      for (const r of db.list('journal')) { const k = (r.data.at || '').slice(0, 10); if (k) m[k] = (m[k] || 0) + 1; }
      let st = 0; const d = new Date(t0); if (!m[dayKey(d)]) d.setDate(d.getDate() - 1); while (m[dayKey(d)]) { st++; d.setDate(d.getDate() - 1); }
      out.push(bigNums([['journal streak', `${st}d`], ['entries', db.list('journal').length], ['links', db.list('links').length]]));
      if (Object.keys(m).length) out.push(card('Journal · 12 weeks', heatmap(m)));
      break;
    }
  }
  if (upcomingList) out.push(card('Coming up', upcomingList));
  return out.join('');
}

async function viewRoom(id) {
  const room = ROOM[id];
  if (!room) return emptyState('Unknown room.', '#/now', 'Back home');
  const main = room.modules.find((m) => m !== 'journal' && m !== 'links') || room.modules[0];
  // health and me also draw from mood/habit logs, which live outside their own lists
  const total = room.modules.reduce((n, m) => n + db.list(m).length, 0)
    + (id === 'health' ? db.list('days').filter((d) => d.data.mood).length + db.list('habits').length : 0);
  return `<div class="dash" style="--c:${room.color}"><div class="dash-body">
  ${header(room.name, { back: { name: 'Home', href: '#/now' }, kicker: `<span class="tile-ico sm" style="--c:${room.color}">${icon(room.icon || 'life', 13)}</span>`, actions: `<button type="button" class="icon-btn" data-action="room-add" data-m="${main}" aria-label="Add to ${esc(room.name)}">${icon('plus', 18)}</button>` })}
  ${!total && id === 'money' ? pasteLinkBox() : ''}${total ? roomDashboard(room) : `<section class="vcard start"><p class="start-text">${esc(HINTS[main] || `Nothing in ${room.name} yet.`)}</p><button type="button" class="btn primary" data-action="room-add" data-m="${main}">Add your first</button></section>`}
  ${room.modules.filter((m) => db.list(m).length).map((m) => {
    const list = sortRecords(MODULE[m], db.list(m)).slice(0, 4);
    const n = db.list(m).length;
    return `<section class="block coll"><div class="coll-head"><span class="coll-name">${esc(MODULE[m].name)} <span>${n}</span></span><a class="link" href="${collectionHref(m)}">${n > 4 ? `All ${n}` : 'Manage'} ›</a></div>
      <div class="list">${list.map((r) => row(r)).join('')}</div></section>`;
  }).join('')}
  </div>
  ${(room.extra || []).length ? `<div class="home-links">${room.extra.map((e) => `<a href="${esc(e.href)}">${esc(e.name)}</a>`).join('')}</div>` : ''}
  </div>`;
}

function renderSide() {
  const el = $('#side');
  if (!el) return;
  const r = currentRoute;
  const mod = moduleOfRoute(r);
  const activeRoom = r.name === 'room' ? r.parts[0] : (mod && roomOf(mod)?.id) || '';
  const item = (href, label, on, extra = '') => `<a class="sd-item ${on ? 'on' : ''}" href="${href}"><span class="sd-caret-m" aria-hidden="true">${on ? '&gt;' : ''}</span><span>${esc(label)}</span>${extra}</a>`;
  const areas = ROOMS.map((room, i) => {
    const late = roomReminders(room).some((x) => x.days < 0);
    const [big] = roomBig(room);
    const on = activeRoom === room.id;
    return `<a class="sd-sys ${on ? 'on' : ''}" href="#/room/${room.id}"><span class="sd-num">${String(i + 1).padStart(2, '0')}</span><span class="sd-name">${esc(room.name)}</span><span class="sd-val ${late ? 'hot' : ''}">${late ? 'LATE' : esc(big)}</span></a>`;
  }).join('');
  const done = SETUP.filter(setupDone).length;
  const st = sync.getStatus ? sync.getStatus() : null;
  el.innerHTML = `<a class="sd-brand" href="#/now"><i aria-hidden="true"></i>AI Assistant</a>
    <nav class="sd-nav" aria-label="Main">
      ${item('#/now', 'HOME', r.name === 'now')}
      ${item('#/m/tasks', 'TASKS', mod === 'tasks')}
      ${item('#/plan', 'PLAN & GOALS', ['plan', 'progress', 'review'].includes(r.name) || (mod && mod !== 'tasks' && PLAN_MODULES.includes(mod)))}
      ${item('#/journal', 'JOURNAL', r.name === 'journal' || mod === 'journal')}
      ${item('#/inbox', 'GMAIL', r.name === 'inbox', gmailCount ? `<span class="sd-badge">${gmailCount}</span>` : '')}
    </nav>
    <div class="sd-label">SYSTEMS</div>
    <div class="sd-systems">${areas}</div>
    <div class="sd-foot">
      ${done < SETUP.length ? `<a class="sd-setup" href="#/setup"><span>SET UP · ${done}/${SETUP.length}</span><span class="sd-bar"><i style="width:${Math.round((done / SETUP.length) * 100)}%"></i></span></a>` : ''}
      <div class="sd-foot-row"><span class="sd-sync"><i data-state="${esc(st?.state || 'off')}"></i>${st?.state === 'ok' ? 'SYNCED' : st?.state === 'busy' ? 'SYNCING' : st?.state === 'error' ? 'SYNC ERROR' : 'LOCAL'}</span>
      <span class="sd-foot-links"><button type="button" class="sd-small" data-action="theme-cycle">THEME</button><a class="sd-small" href="#/settings">SETTINGS</a></span></div>
    </div>`;
}
let gmailCount = 0;
// only leave the page for a silent renewal when nothing would be lost
function maybeRenewGoogle() {
  if (!google.wasConnected() || google.hasToken(google.SCOPES.calendar)) return;
  const busy = formDirty || recorder || dictation || $('#sheet')?.classList.contains('open')
    || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.value);
  if (!busy) google.silentRenew();
}
let refocusHomeAdd = false;
function clearCapture() {
  const inp = document.querySelector('form.capture input'); if (inp) { inp.value = ''; inp.blur(); }
  const box = $('#capture-results'); if (box) { box.hidden = true; box.innerHTML = ''; }
}
document.addEventListener('pointerdown', (e) => {
  const box = $('#capture-results');
  if (box && !box.hidden && !e.target.closest?.('.ab-search')) box.hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.body.classList.contains('side-open')) setSide(false);
    if (e.target.matches?.('form.capture input')) clearCapture();
  }
});
function setSide(open) {
  document.body.classList.toggle('side-open', open);
  document.querySelector('.ab-menu')?.setAttribute('aria-expanded', String(open));
}

// ── MODULE LIST ─────────────────────────────────────────────────────────
function sortRecords(m, list) {
  if (m.sort) return list.sort((a, b) => String(b.data[m.sort] || '').localeCompare(String(a.data[m.sort] || '')));
  // soonest deadline first, then recently changed; done items last
  const key = (r) => { const c = countdownsOf(r)[0]; return c ? c.days : 1e6; };
  return list.sort((a, b) => (isDone(a) - isDone(b)) || (key(a) - key(b)) || b.updatedAt.localeCompare(a.updatedAt));
}

function listHtml(m, filter, q) {
  let list = db.list(m.id);
  if (filter && m.status) list = list.filter((r) => r.data[m.status] === filter);
  if (q) list = list.filter((r) => JSON.stringify(r.data).toLowerCase().includes(q.toLowerCase()));
  list = sortRecords(m, list);
  if (!list.length) return q || filter ? '<p class="muted pad">No matches.</p>' : '';
  const sf = m.status && m.fields.find((x) => x.k === m.status);
  if (sf && !filter && !q && list.length > 3) {
    const groups = [...sf.options, ''].map((o) => [o, list.filter((r) => (r.data[m.status] || '') === o)]).filter(([, l]) => l.length);
    return groups.map(([o, l]) => `<div class="group-head mono">${esc(o || 'no ' + sf.label.toLowerCase())} <span>${l.length}</span></div>${l.map((r) => row(r, { noStatus: true })).join('')}`).join('');
  }
  return list.map((r) => row(r, { noStatus: !!filter })).join('');
}

// What each section is for, shown when it's empty (setup lives in the tree).
const HINTS = {
  tasks: 'Anything you need to do. Give it a "when" (today, this week…) and optionally a due date.',
  habits: 'Pick 3–5 habits. They become one-tap toggles on Today, with streaks.',
  goals: 'Start with a few yearly goals, then break them into months and weeks.',
  jobs: 'Every application: company, role, status, link, next follow-up. Gmail can fill this for you.',
  documents: 'Passport, PAN, Aadhaar, licence, degrees. Store expiry, where the original is, and a scan link. Last 4 digits only.',
  vehicles: 'Car or bike: insurance, PUC and service dates get reminders; note where the RC is.',
  insurance: 'Health, term, vehicle policies: renewal date, cover, nominee.',
  accounts: 'Banks, mutual funds, EPF, PPF, stocks: where they are and who the nominee is.',
  loans: 'EMIs and credit cards: amount and due day.',
  people: "People who matter: birthday, last contact, things to remember. Birthdays can go to Google Calendar.",
  healthprofile: 'Blood group, allergies, conditions, vaccinations, check-up dates.',
  possessions: 'Phone, laptop, appliances: warranty end date and invoice link.',
  links: 'Profiles, finance logins, government portals: everything you open often.',
  trips: 'Places you went, with dates, people, cost and a photo album link.',
  subscriptions: 'Netflix, Spotify, cloud storage…: cost and renewal date.',
  books: 'Books to read, reading, and done, with 3 takeaways each.',
  emergency: 'Emergency contacts, blood group, what to do if you are hospitalised.',
};

// One line, Enter, saved. Details can be added later.
function inlineAdd(m) {
  const tk = titleKey(m);
  const label = (m.fields.find((x) => x.k === tk)?.label || 'item').toLowerCase();
  return `<form class="inline-add" data-form="inline-add" data-module="${m.id}" autocomplete="off">
    ${icon('plus', 16)}<input name="t" type="text" placeholder="Add ${esc(label)}…" aria-label="Add ${esc(label)}" enterkeyhint="done">
  </form>`;
}

function startCard(m) {
  // the inline "Add …" box and the New button already cover adding; this just explains what goes here
  return `<section class="block start">
    <p class="start-text muted">${esc(HINTS[m.id] || `Nothing in ${m.name} yet.`)}</p>
    ${m.id === 'links' ? '<div class="form-actions"><button type="button" class="btn primary" data-action="starter-links">Add starter links</button></div>' : ''}
  </section>`;
}

async function viewModule(id, filter = '') {
  const m = MODULE[id];
  if (!m) return emptyState('Unknown section.', '#/life', 'Back home');
  const statusField = m.status && m.fields.find((x) => x.k === m.status);
  const counts = {};
  if (statusField) for (const r of db.list(id)) counts[r.data[m.status]] = (counts[r.data[m.status]] || 0) + 1;
  return `${header(m.name, { kicker: plural(db.list(id).length, 'ITEM'), actions: `${id === 'jobs' ? '<a class="btn ghost small" href="#/inbox">Gmail</a>' : ''}<a class="btn primary small" href="#/new/${id}">+ New</a>` })}
  ${db.list(id).length ? `<div class="toolbar">
    <label class="search-box">${icon('search', 16)}<input type="search" data-filter="${id}" data-status="${esc(filter)}" placeholder="Filter ${esc(m.name.toLowerCase())}" aria-label="Filter"></label>
  </div>` : ''}
  ${statusField ? `<nav class="chips" aria-label="Status filter">
    <a href="#/m/${id}" class="chip ${!filter ? 'on' : ''}">all</a>
    ${statusField.options.filter((o) => counts[o]).map((o) => `<a href="#/m/${id}/${encodeURIComponent(o)}" class="chip ${filter === o ? 'on' : ''}">${esc(o)} · ${counts[o]}</a>`).join('')}
  </nav>` : ''}
  ${inlineAdd(m)}
  ${db.list(id).length ? `<div class="list" id="list">${listHtml(m, filter, '')}</div>` : startCard(m)}`;
}

// ── FORMS ───────────────────────────────────────────────────────────────
function fieldHtml(fd, value) {
  if (fd.hidden) return '';
  const id = `f-${fd.k}`;
  const v = value ?? '';
  const label = `<label for="${id}">${esc(fd.label)}${fd.req ? ' *' : ''}</label>`;
  const ph = fd.ph ? ` placeholder="${esc(fd.ph)}"` : '';
  if (fd.readonly) return v ? `<div class="field"><span class="flabel">${esc(fd.label)}</span><p class="readonly">${esc(v)}</p></div>` : '';
  switch (fd.type) {
    case 'long': return `<div class="field">${label}<textarea id="${id}" name="${fd.k}" rows="4"${ph}>${esc(v)}</textarea></div>`;
    case 'date': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="date" value="${esc(v)}"></div>`;
    case 'datetime': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="datetime-local" value="${esc(v)}"></div>`;
    case 'number': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="number" inputmode="decimal" step="any" value="${esc(v)}"${ph}></div>`;
    case 'money': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="number" inputmode="decimal" step="any" value="${esc(v)}" placeholder="₹"></div>`;
    case 'url': return `<div class="field">${label}<div class="url-row"><input id="${id}" name="${fd.k}" type="url" value="${esc(v)}" placeholder="https://"${''}>${v ? `<a class="btn ghost small" href="${esc(v)}" target="_blank" rel="noopener">Open</a>` : ''}</div></div>`;
    case 'secret4': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="text" inputmode="numeric" maxlength="4" pattern="[0-9A-Za-z]{0,4}" value="${esc(v)}" placeholder="Last 4 only"></div>`;
    case 'select': return `<div class="field">${label}<select id="${id}" name="${fd.k}"><option value=""></option>${fd.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
    case 'check': return `<div class="field check"><input id="${id}" name="${fd.k}" type="checkbox" ${value ? 'checked' : ''}><label for="${id}">${esc(fd.label)}</label></div>`;
    case 'tags': return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="text" value="${esc(Array.isArray(v) ? v.join(', ') : v)}" placeholder="comma, separated"></div>`;
    case 'links': return `<div class="field">${label}<textarea id="${id}" name="${fd.k}" rows="2" placeholder="One link per line">${esc(Array.isArray(v) ? v.join('\n') : v)}</textarea>${Array.isArray(v) && v.length ? `<div class="links">${v.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, '').slice(0, 40))}</a>`).join('')}</div>` : ''}</div>`;
    case 'rating': return `<fieldset class="field"><legend>${esc(fd.label)}</legend><div class="mood">${[1, 2, 3, 4, 5].map((n) => `<label class="rate"><input type="radio" name="${fd.k}" value="${n}" ${Number(v) === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div></fieldset>`;
    case 'ref': {
      const opts = db.list(fd.ref);
      return `<div class="field">${label}<select id="${id}" name="${fd.k}"><option value=""></option>${opts.map((r) => `<option value="${r.id}" ${r.id === v ? 'selected' : ''}>${esc(titleOf(r))}</option>`).join('')}</select></div>`;
    }
    default: return `<div class="field">${label}<input id="${id}" name="${fd.k}" type="text" value="${esc(v)}"${ph}></div>`;
  }
}

// Forms are a small tree too: fields grouped into sub-sections.
const FGROUPS = [
  { id: 'basics', name: 'Basics', test: (fd) => !['date', 'datetime', 'money', 'url', 'links', 'long'].includes(fd.type) },
  { id: 'dates', name: 'Dates & reminders', test: (fd) => fd.type === 'date' || fd.type === 'datetime' },
  { id: 'money', name: 'Money', test: (fd) => fd.type === 'money' },
  { id: 'files', name: 'Files & links', test: (fd) => fd.type === 'url' || fd.type === 'links' },
  { id: 'notes', name: 'Notes', test: (fd) => fd.type === 'long' },
];
function formFields(m, data) {
  const visible = m.fields.filter((fd) => !fd.hidden && !(fd.readonly && isEmpty(data[fd.k])));
  if (visible.length <= 5) return visible.map((fd) => fieldHtml(fd, data[fd.k])).join('');
  const has = (fd) => !isEmpty(data[fd.k]) && data[fd.k] !== false;
  return FGROUPS.map((g) => {
    const fs = visible.filter(g.test);
    if (!fs.length) return '';
    const filled = fs.filter(has).length;
    const tk = typeof m.title === 'string' ? m.title : '';
    const open = g.id === 'basics' || fs.some((fd) => fd.req || fd.remind !== undefined || fd.k === tk) || filled > 0;
    return `<details class="fgroup" ${open ? 'open' : ''}>
      <summary><span class="fg-name">${esc(g.name)}</span><span class="fg-n mono">${filled}/${fs.length}</span></summary>
      <div class="fg-body">${fs.map((fd) => fieldHtml(fd, data[fd.k])).join('')}</div>
    </details>`;
  }).join('');
}

function readForm(form, m) {
  const fdata = new FormData(form);
  const out = {};
  for (const fd of m.fields) {
    if (fd.hidden || fd.readonly) continue;
    if (fd.type === 'check') { out[fd.k] = form.elements[fd.k]?.checked || false; continue; }
    let v = fdata.get(fd.k);
    if (v === null) continue;
    v = String(v).trim();
    if (fd.type === 'number' || fd.type === 'money' || fd.type === 'rating') out[fd.k] = v === '' ? '' : Number(v);
    else if (fd.type === 'tags') out[fd.k] = v ? v.split(',').map((s) => s.trim()).filter(Boolean) : [];
    else if (fd.type === 'links') out[fd.k] = v ? v.split('\n').map((s) => s.trim()).filter(Boolean) : [];
    else out[fd.k] = v;
  }
  return out;
}

function missingRequired(m, data) {
  return m.fields.filter((fd) => fd.req && !fd.hidden && (data[fd.k] === '' || data[fd.k] === undefined)).map((fd) => fd.label);
}

async function viewNew(idWithQuery) {
  const [id, qs] = (idWithQuery || '').split('?');
  const m = MODULE[id];
  if (!m) return emptyState('Unknown section.', '#/life', 'Back home');
  const data = defaults(id);
  if (qs) for (const [k, v] of new URLSearchParams(qs)) data[k] = v;
  if (id === 'journal') { data.at = localStamp(); data.status = 'typed'; }
  if (id === 'days') data.date = todayStr();
  if (id === 'reviews' || id === 'decisions' || id === 'wins' || id === 'lessons') data.date = todayStr();
  return `${header(`New · ${m.name}`)}
  <form class="form" data-form="new" data-module="${id}">
    ${formFields(m, data)}
    ${Object.entries(data).filter(([k]) => m.fields.find((x) => x.k === k)?.hidden).map(([k, v]) => `<input type="hidden" data-hidden="${esc(k)}" value="${esc(JSON.stringify(v))}">`).join('')}
    <div class="form-actions"><button class="btn primary wide" type="submit">Save</button></div>
  </form>`;
}

// ── RECORD DETAIL ───────────────────────────────────────────────────────
// Read-only display of one field value.
function valueHtml(fd, v, r) {
  switch (fd.type) {
    case 'date': {
      const days = diffDays(parseDay(v), startOfToday());
      return `${esc(fmtDay(v))} <span class="mono small ${days < 0 && fd.remind !== undefined ? 'warn' : 'muted'}">· ${rel(days)}</span>`;
    }
    case 'datetime': return `${esc(fmtDay(v))} · ${esc(fmtTime(v))}`;
    case 'money': return `₹${Number(v).toLocaleString('en-IN')}`;
    case 'number': return esc(Number(v).toLocaleString('en-IN'));
    case 'url': return `<a class="ext" href="${esc(v)}" target="_blank" rel="noopener">${esc(v.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').slice(0, 48))} ${icon('out', 14)}</a>`;
    case 'links': return v.map((u) => `<a class="ext" href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40))} ${icon('out', 14)}</a>`).join('<br>');
    case 'tags': return `<span class="tagrow">${v.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</span>`;
    case 'check': return v ? 'Yes' : 'No';
    case 'rating': return `<span class="dots" aria-label="${v} of 5">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= v ? 'on' : ''}"></i>`).join('')}</span>`;
    case 'ref': { const t = db.get(v); return t ? `<a href="#/r/${t.id}">${esc(titleOf(t))}</a>` : '—'; }
    case 'secret4': return `<span class="mono">•••• ${esc(v)}</span>`;
    case 'long': return `<span class="prose">${esc(v)}</span>`;
    default: return esc(v);
  }
}
const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

async function viewRecord(id, tab = 'view') {
  const r = db.get(id);
  if (!r) return emptyState('This item no longer exists.', '#/life', 'Back home');
  const m = MODULE[r.module];
  const deleted = !!r.deletedAt;
  const isJournal = r.module === 'journal';
  const title = isJournal ? `${fmtDay(r.data.at)} · ${fmtTime(r.data.at)}` : titleOf(r);
  const tabs = '';
  const trashNote = deleted ? `<div class="notice">In Trash. <button type="button" class="link" data-action="restore-trash" data-id="${id}">Restore</button></div>` : '';

  if (tab === 'history') {
    return `${header(title, { kicker: 'HISTORY' })}${trashNote}${tabs}<section class="block" id="history" data-id="${id}"><p class="muted">Loading…</p></section>`;
  }
  if (tab === 'edit') {
    return `${header(title, { kicker: 'EDITING' })}${trashNote}${tabs}
    <form class="form" data-form="edit" data-id="${id}" data-module="${r.module}">
      ${formFields(m, r.data)}
      <div class="form-actions">
        <button class="btn primary" type="submit">Save changes</button>
        <a class="btn ghost" href="#/r/${id}">Cancel</a>
      </div>
    </form>`;
  }

  // ── overview (read-only, with quick actions) ──
  const tk = typeof m.title === 'string' ? m.title : null;
  const statusField = m.status && m.fields.find((x) => x.k === m.status);
  const visible = m.fields.filter((fd) => !fd.hidden && fd.k !== tk && fd.k !== m.status && !(isJournal && ['text', 'at'].includes(fd.k)));
  const filled = visible.filter((fd) => !isEmpty(r.data[fd.k]) && fd.type !== 'long');
  const longs = visible.filter((fd) => !isEmpty(r.data[fd.k]) && fd.type === 'long');
  const empty = visible.filter((fd) => isEmpty(r.data[fd.k]));
  const t0 = startOfToday();
  const countdowns = m.fields.filter((fd) => fd.remind !== undefined && effectiveDate(r, fd) && !isDone(r)).map((fd) => {
    let d = parseDay(effectiveDate(r, fd));
    if (fd.yearly) { d = new Date(t0.getFullYear(), d.getMonth(), d.getDate()); if (d < t0) d.setFullYear(d.getFullYear() + 1); }
    return { fd, days: diffDays(d, t0) };
  }).filter(({ fd, days }) => dateStillRelevant(fd, days)).sort((a, b) => a.days - b.days);
  const done = isDone(r);
  const doneToggle = m.fields.find((x) => x.type === 'check' && ['done', 'settled'].includes(x.k));

  return `<div class="room-head item-head" style="--c:${colorOf(r.module)}">${header(title, { kicker: `<span class="dot" style="--c:${colorOf(r.module)}"></span>${esc(m.name)}`, sub: isJournal ? '' : subtitleOf(r), actions: deleted ? '' : `<a class="link" href="#/r/${id}/edit">Edit</a>` })}</div>
  ${trashNote}${tabs}
  ${statusField ? `<section class="block">
    <span class="label">${esc(statusField.label)}</span>
    <div class="chips status-chips" role="group" aria-label="${esc(statusField.label)}">${statusField.options.map((o) => `<button type="button" class="chip ${r.data[m.status] === o ? 'on' : ''}" data-action="set-status" data-id="${id}" data-v="${esc(o)}" aria-pressed="${r.data[m.status] === o}">${esc(o)}</button>`).join('')}</div>
  </section>` : ''}
  ${countdowns.length ? `<div class="countdowns">${countdowns.map(({ fd, days }) => {
    const cls = days < 0 ? 'late' : days <= (fd.remind || 0) ? 'soon' : '';
    const v = days < 0 ? `${-days}d late` : days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'}`;
    const inner = `<span class="cd-v">${v}</span><span class="cd-k">${esc(fd.label)}</span>${fd.yearly ? '' : '<span class="cd-act">Update</span>'}`;
    return fd.yearly || deleted ? `<div class="cd ${cls}">${inner}</div>` : `<button type="button" class="cd ${cls}" data-action="renew" data-id="${id}" data-k="${fd.k}" aria-label="Update ${esc(fd.label)}">${inner}</button>`;
  }).join('')}</div>` : ''}
  ${isJournal ? `<section class="block"><span class="label">Entry</span><p class="prose big">${esc(r.data.text || statusText(r.data.status) || 'Empty entry')}</p></section>${journalExtras(r)}` : ''}
  ${filled.length ? `<section class="block"><span class="label">Details</span><dl class="spec">${filled.map((fd) => `<div><dt>${esc(fd.label)}</dt><dd>${valueHtml(fd, r.data[fd.k], r)}</dd></div>`).join('')}</dl></section>` : ''}
  ${longs.map((fd) => `<section class="block"><span class="label">${esc(fd.label)}</span><p class="prose">${esc(r.data[fd.k])}</p></section>`).join('')}
  ${r.module === 'jobs' ? jobTimeline(r) : ''}
  ${empty.length && !deleted ? `<a class="add-more" href="#/r/${id}/edit"><b>+ Add details</b><span>${esc(empty.slice(0, 4).map((x) => x.label).join(', '))}${empty.length > 4 ? '…' : ''}</span></a>` : ''}
  <div class="record-foot">
    ${r.module === 'jobs' && !deleted ? `<button class="btn small" type="button" data-action="merge-open" data-id="${id}">Merge into…</button>` : ''}
    ${deleted ? '' : `<button class="btn danger small" type="button" data-action="delete" data-id="${id}">Delete</button>`}
    <a class="link" href="#/r/${id}/history">History</a>
    <span class="mono">Updated ${fmtDay(r.updatedAt.slice(0, 10))}</span>
  </div>
  ${deleted ? '' : `<div class="action-bar">
    <a class="btn" href="#/r/${id}/edit">Edit</a>
    ${r.module === 'tasks' && !done ? `${r.data.gcalEvent?.link ? `<a class="btn" href="${esc(r.data.gcalEvent.link)}" target="_blank" rel="noopener">In Calendar ✓</a>` : `<button type="button" class="btn" data-action="task-to-cal" data-id="${id}">Add to Calendar</button>`}<button type="button" class="btn primary" data-action="set-status" data-id="${id}" data-v="done">Mark done</button>`
      : doneToggle ? `<button type="button" class="btn ${done ? '' : 'primary'}" data-action="toggle-done" data-id="${id}" data-k="${doneToggle.k}">${done ? 'Mark not done' : `Mark ${doneToggle.label.toLowerCase()}`}</button>`
      : isJournal ? '<button type="button" class="btn primary" data-action="record">New entry</button>'
      : r.module === 'travelwish' ? `<button type="button" class="btn primary" data-action="toggle-travelled" data-id="${id}">Mark travelled</button>`
      : r.module === 'trips' ? `<button type="button" class="btn" data-action="toggle-travelled" data-id="${id}">Not travelled yet</button>` : ''}
  </div>`}`;
}

// One application's story: applied → screening → interview → result.
function jobTimeline(r) {
  const ev = [];
  if (r.data.appliedOn) ev.push({ date: r.data.appliedOn, status: 'applied', text: 'Applied', href: '' });
  for (const em of r.data.emails || []) ev.push({ date: em.date, status: em.status || '', text: em.subject, href: gmail.mailLink(em.threadId) });
  if (!ev.length) return '';
  // newest first
  ev.sort((a, b) => b.date.localeCompare(a.date) || (a.href ? -1 : 1));
  // drop the plain "Applied" row if an application email covers the same day
  const rows = ev.filter((e, i) => !(e.text === 'Applied' && ev.some((x, j) => j !== i && x.status === 'applied' && x.date === e.date)));
  return `<section class="block"><span class="label">Timeline</span><ol class="jt">${rows.map((e) => `<li class="jt-${esc(e.status)}">
    <span class="jt-date">${fmtDay(e.date)}</span>
    <span class="jt-body">${e.status ? `<span class="pill ${e.status === 'rejected' ? 'late' : e.status === 'interview' || e.status === 'offer' ? 'soon' : 'ghost'}">${esc(e.status)}</span>` : ''}${e.href ? `<a href="${esc(e.href)}" target="_blank" rel="noopener">${esc(e.text)}</a>` : `<span>${esc(e.text)}</span>`}</span>
  </li>`).join('')}</ol></section>`;
}

const JOB_RANK = { 'to apply': 0, applied: 1, screening: 2, interview: 3, offer: 4, accepted: 5, declined: 5, rejected: 5, ghosted: 5, withdrawn: 5 };
async function mergeJobs(srcId, dstId) {
  const src = db.get(srcId);
  const dst = db.get(dstId);
  if (!src || !dst) return;
  const emails = [...(dst.data.emails || [])];
  for (const em of src.data.emails || []) if (!emails.some((x) => x.id === em.id)) emails.push(em);
  emails.sort((a, b) => a.date.localeCompare(b.date));
  const patch = { emails };
  // fill empty fields on the target from the source (company name stays the target's)
  for (const fd of MODULE.jobs.fields) {
    if (fd.hidden || fd.k === 'company' || fd.k === 'status') continue;
    if (isEmpty(dst.data[fd.k]) && !isEmpty(src.data[fd.k])) patch[fd.k] = src.data[fd.k];
  }
  const latest = emails.filter((e) => e.status).pop();
  const best = [dst.data.status, src.data.status].sort((a, b) => (JOB_RANK[b] ?? 0) - (JOB_RANK[a] ?? 0))[0];
  patch.status = latest ? latest.status : best;
  if (['rejected', 'offer', 'accepted', 'declined', 'withdrawn', 'ghosted'].includes(patch.status)) { patch.nextAction = ''; patch.nextActionDate = ''; }
  else if (isEmpty(dst.data.nextAction) && src.data.nextAction) patch.nextAction = src.data.nextAction;
  if (!dst.data.appliedOn || (src.data.appliedOn && src.data.appliedOn < dst.data.appliedOn)) patch.appliedOn = src.data.appliedOn || dst.data.appliedOn || '';
  await db.update(dstId, patch);
  await db.remove(srcId);
}

function openMerge(id) {
  const r = db.get(id);
  const others = db.list('jobs').filter((j) => j.id !== id).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="Merge application">
    <div class="grab"></div>
    <span class="label">Merge “${esc(titleOf(r))}” into…</span>
    <p class="small muted">Its emails and any missing details move to the one you pick, which keeps its own name. This one then goes to Trash.</p>
    <label class="search-box">${icon('search', 16)}<input type="search" id="merge-q" placeholder="Find company" aria-label="Find company"></label>
    <div class="merge-list" id="merge-list">${others.map((j) => `<button type="button" class="row" data-action="merge-into" data-src="${id}" data-dst="${j.id}" data-name="${esc(titleOf(j).toLowerCase())}"><span class="avatar" style="--c:${colorOf('jobs')}">${esc(titleOf(j).slice(0, 1).toUpperCase())}</span><span class="row-body"><span class="row-title">${esc(titleOf(j))}</span><span class="row-sub">${esc(j.data.status || '')}</span></span></button>`).join('') || '<p class="muted">No other applications.</p>'}</div>
  </div>`;
  sheet.classList.add('open');
}

function journalExtras(r) {
  const d = r.data;
  const audio = (d.audio || []).map((b) => `<audio controls preload="none" data-blob="${b}"></audio>`).join('');
  const st = statusText(d.status);
  const tasks = (d.suggestedTasks || []).map((t, i) => `<li><span>${esc(t)}</span><button type="button" class="btn ghost small" data-action="add-suggested" data-id="${r.id}" data-i="${i}">Add task</button></li>`).join('');
  return `<section class="block">
    ${audio ? `<div class="audio">${audio}</div>` : ''}
    ${st ? `<p class="muted small">${esc(st)}</p>` : ''}
    ${['failed', 'pending'].includes(d.status) && (d.audio || []).length ? `<button type="button" class="btn ghost small" data-action="retry" data-id="${r.id}">Retry transcription</button>` : ''}
    ${tasks ? `<span class="label">Suggested tasks</span><ul class="suggest">${tasks}</ul>` : ''}
  </section>`;
}

let historyCache = new Map();
async function historyHtml(id) {
  const r = db.get(id);
  const m = MODULE[r.module];
  const entries = await db.historyFor(id);
  historyCache = new Map(entries.map((e) => [e.id, e]));
  const label = (k) => m.fields.find((x) => x.k === k)?.label || k;
  const show = (v) => (Array.isArray(v) ? v.join(', ') : v === true ? 'yes' : v === false ? 'no' : v === '' || v === undefined || v === null ? '∅' : typeof v === 'object' ? '…' : String(v));
  if (!entries.length) return '<p class="muted">No history yet.</p>';
  return `<ol class="timeline">${entries.map((e, i) => {
    let changes = '';
    if (e.action === 'update' || e.action === 'revert' || e.action === 'undo') {
      const keys = [...new Set([...Object.keys(e.before || {}), ...Object.keys(e.after || {})])]
        .filter((k) => JSON.stringify((e.before || {})[k]) !== JSON.stringify((e.after || {})[k]))
        .filter((k) => m.fields.find((x) => x.k === k) && !m.fields.find((x) => x.k === k).hidden);
      changes = keys.map((k) => `<li><span class="muted">${esc(label(k))}:</span> <s>${esc(show((e.before || {})[k]).slice(0, 80))}</s> → ${esc(show((e.after || {})[k]).slice(0, 80))}</li>`).join('');
    }
    const when = new Date(e.at);
    return `<li>
      <span class="mono small muted">${when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ${pad(when.getHours())}:${pad(when.getMinutes())} · ${esc(e.device || '')}</span>
      <span class="act">${esc(e.action)}</span>
      ${changes ? `<ul class="diff">${changes}</ul>` : ''}
      ${i > 0 && e.action !== 'delete' ? `<button type="button" class="btn ghost small" data-action="restore-version" data-hid="${e.id}">Restore this version</button>` : ''}
    </li>`;
  }).join('')}</ol>`;
}

// ── SEARCH ──────────────────────────────────────────────────────────────
async function viewSearch() {
  return `${header('Search')}
  <div class="toolbar"><label class="search-box">${icon('search', 16)}<input type="search" id="global-q" placeholder="Search everything" aria-label="Search everything" autofocus></label></div>
  <div class="list" id="search-results"><p class="muted pad">People, companies, trips, documents, journal… anything.</p></div>`;
}

function searchHtml(q) {
  if (!q.trim()) return '<p class="muted pad">Type to search.</p>';
  const ql = q.toLowerCase();
  const hits = db.all().filter((r) => titleOf(r).toLowerCase().includes(ql) || JSON.stringify(r.data).toLowerCase().includes(ql));
  return hits.length ? hits.slice(0, 100).map((r) => row(r, { showModule: true })).join('') : '<p class="muted pad">No matches.</p>';
}

// ── TRASH ───────────────────────────────────────────────────────────────
async function viewTrash() {
  const items = db.trash().sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  return `${header('Trash', { kicker: 'KEPT 30 DAYS' })}
  <div class="list">${items.length ? items.map((r) => `<div class="row">
    <span class="row-title">${esc(titleOf(r))} <span class="muted small">· ${esc(MODULE[r.module]?.name || r.module)}</span></span>
    <button type="button" class="btn ghost small" data-action="restore-trash" data-id="${r.id}">Restore</button>
  </div>`).join('') : '<p class="muted pad">Trash is empty.</p>'}</div>`;
}

// ── SETTINGS ────────────────────────────────────────────────────────────
async function viewSettings() {
  const s = await db.kvGet('sync');
  const device = await db.kvGet('device', '');
  const last = await db.kvGet('lastSync');
  const theme = getTheme();
  const gm = (await db.kvGet('gmail')) || {};
  const gc = await gcal.settings();
  return `${header('Settings')}
  <section class="block">
    <span class="label">Appearance</span>
    <div class="chips" role="radiogroup" aria-label="Theme">
      ${['system', 'dark', 'light'].map((t) => `<label class="chip-radio"><input type="radio" name="theme" value="${t}" ${t === theme ? 'checked' : ''}><span>${t === 'system' ? 'Match device' : t[0].toUpperCase() + t.slice(1)}</span></label>`).join('')}
    </div>
  </section>
  <section class="block">
    <span class="label">Sync · private GitHub repo</span>
    <p class="small muted">Data is encrypted on this device with your passphrase before upload. The passphrase is never stored or sent. Lose it and the synced data cannot be recovered.</p>
    ${s ? `<p>Connected to <span class="mono">${esc(s.owner)}/${esc(s.repo)}</span> (branch <span class="mono">${esc(s.branch)}</span>).</p>
      <p class="small muted" id="sync-line">${last ? `Last synced ${new Date(last).toLocaleString('en-IN')}` : 'Not synced yet'}</p>
      <div class="form-actions"><button type="button" class="btn primary" data-action="sync-now">Sync now</button><button type="button" class="btn ghost" data-action="sync-off">Disconnect</button></div>`
    : `<form class="form" data-form="sync">
      <div class="field"><label for="s-owner">GitHub username</label><input id="s-owner" name="owner" required autocomplete="off"></div>
      <div class="field"><label for="s-repo">Private repo</label><input id="s-repo" name="repo" required autocomplete="off"></div>
      <div class="field"><label for="s-branch">Data branch</label><input id="s-branch" name="branch" value="data" required></div>
      <div class="field"><label for="s-token">Fine-grained token (Contents: read & write, this repo only)</label><input id="s-token" name="token" type="password" required autocomplete="off"></div>
      <div class="field"><label for="s-pass">Encryption passphrase</label><input id="s-pass" name="passphrase" type="password" required minlength="10" autocomplete="new-password"></div>
      <div class="form-actions"><button class="btn primary wide" type="submit">Connect & sync</button></div>
    </form>`}
  </section>

  <section class="block">
    <span class="label">Google · Gmail & Calendar</span>
    <p class="small muted">Gmail is read-only: it scans for application confirmations, interview invites, rejections and offers, and suggests updates you accept or ignore. Calendar shows your events on Now and adds dates from here to your calendar. Both need a Google OAuth client ID (see the README).</p>
    <form class="form" data-form="gmail">
      <div class="field"><label for="g-client">Google OAuth client ID</label><input id="g-client" name="clientId" value="${esc(gm.clientId || '')}" placeholder="1234-abc.apps.googleusercontent.com" autocomplete="off"></div>
      <div class="field"><label for="g-days">First scan looks back (days)</label><input id="g-days" name="firstDays" type="number" min="7" max="730" value="${esc(gm.firstDays || 90)}"></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button><button class="btn ghost" type="button" data-action="gmail-reset">Rescan from scratch</button></div>
    </form>
    <p class="small muted">If the Google popup doesn't open (for example in the iPhone home-screen app), the app switches to Google's sign-in page instead. For that, add this exact address under <b>Authorized redirect URIs</b> in your Google OAuth client:</p>
    <p class="redirect-uri"><code>${esc(google.redirectUri())}</code> <button type="button" class="link" data-action="copy-redirect">Copy</button></p>
    <div class="form-actions"><button type="button" class="btn" data-action="google-check">Check Google connection</button></div>
    <div id="g-check" class="g-check" hidden></div>
  </section>

  <section class="block">
    <span class="label">Google Calendar</span>
    <form class="form" data-form="gcal">
      <div class="field check"><input id="c-bday" name="birthdays" type="checkbox" ${gc.birthdays ? 'checked' : ''}><label for="c-bday">Add birthdays and anniversaries as yearly events</label></div>
      <div class="field check"><input id="c-dead" name="deadlines" type="checkbox" ${gc.deadlines ? 'checked' : ''}><label for="c-dead">Add renewals and expiries (insurance, PUC, passport, warranty, subscriptions, maintenance…)</label></div>
      <div class="form-actions"><button class="btn ghost" type="submit">Save</button><button class="btn primary" type="button" data-action="gcal-connect">Connect & add existing dates</button></div>
    </form>
  </section>

  <section class="block">
    <span class="label">This device</span>
    <form class="form" data-form="device">
      <div class="field"><label for="d-name">Device name (shown in history)</label><input id="d-name" name="device" value="${esc(device)}"></div>
      <div class="form-actions"><button class="btn ghost" type="submit">Save</button></div>
    </form>
  </section>

  <section class="block">
    <span class="label">Backup</span>
    <p class="small muted">Export is <strong>not encrypted</strong>. Store it somewhere safe.</p>
    <div class="form-actions">
      <button type="button" class="btn ghost" data-action="export">Export JSON</button>
      <label class="btn ghost">Import JSON<input type="file" accept="application/json" data-action="import" hidden></label>
    </div>
    <span class="label" style="margin-top:18px">Update link</span>
    ${pasteLinkBox()}
  </section>`;
}

// ── quick add sheet ─────────────────────────────────────────────────────
const QUICK = ['tasks', 'journal', 'jobs', 'ideas', 'people', 'decisions', 'wins', 'notes'];
// Understands "today", "tonight", "tomorrow", weekday names, "in 3 days", "next week".
function parseWhen(text) {
  const t0 = startOfToday();
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const add = (n) => { const d = new Date(t0); d.setDate(d.getDate() + n); return d; };
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  let rest = text;
  // time: "5pm", "5:30 pm", "at 17:30", "noon"
  let time = '';
  let m = rest.match(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
  if (m) { let h = Number(m[1]) % 12; if (m[3].toLowerCase() === 'pm') h += 12; time = `${pad(h)}:${m[2] || '00'}`; }
  else if ((m = rest.match(/\b(?:at\s+)?([01]?\d|2[0-3])[:.]([0-5]\d)\b/))) time = `${pad(Number(m[1]))}:${m[2]}`;
  else if ((m = rest.match(/\b(?:at\s+)?noon\b/i))) time = '12:00';
  if (time && m) rest = rest.replace(m[0], ' ');
  // duration: "for 30 min", "for 2 hours"
  let durationMin = 0;
  const dm = rest.match(/\bfor\s+(\d{1,3})\s*(min|mins|minutes|m|h|hr|hrs|hour|hours)\b/i);
  if (dm) { durationMin = Number(dm[1]) * (/^h/i.test(dm[2]) ? 60 : 1); rest = rest.replace(dm[0], ' '); }
  const rules = [
    [/\b(today|tonight)\b/i, () => add(0)],
    [/\bday after tomorrow\b/i, () => add(2)],
    [/\btomorrow\b/i, () => add(1)],
    [/\bnext week\b/i, () => add(7)],
    [/\bin (\d{1,3}) days?\b/i, (x) => add(Number(x[1]))],
    [/\b(?:on |by |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i, (x) => { const want = days.indexOf(x[1].toLowerCase()); let n = (want - t0.getDay() + 7) % 7; if (n === 0) n = 7; return add(n); }],
  ];
  let d = null;
  for (const [re, fn] of rules) {
    const x = rest.match(re);
    if (x) { d = fn(x); rest = rest.replace(x[0], ' '); break; }
  }
  if (time && !d) {
    // a time with no day: today, or tomorrow if that time has already passed
    const [h, mi] = time.split(':').map(Number);
    const at = new Date(t0); at.setHours(h, mi);
    d = at < new Date() ? add(1) : add(0);
  }
  const title = rest.replace(/\s{2,}/g, ' ').replace(/^[\s,.-]+|[\s,.-]+$/g, '') || text;
  if (!d) return { title: text, due: '', days: null, time: '', durationMin: 0 };
  return { title, due: iso(d), days: diffDays(d, t0), time, durationMin };
}

// Send a new task to Google: with a time → Calendar event, without → Google Tasks. Queued if not signed in.
async function sendToGoogle(rec) {
  if (!google.isSetUp() || !rec) return '';
  try {
    if (rec.data.time) {
      if (!google.hasToken(google.SCOPES.calendar)) { await db.update(rec.id, { gcalPending: true }, { silentUndo: true }); return ' · goes to Google Calendar at next sync'; }
      await gcal.addTaskEvent(rec.id);
      return ' · on Google Calendar';
    }
    return (await gtasks.pushNew(rec.id)) ? ' · in Google Tasks' : ' · goes to Google Tasks at next sync';
  } catch (err) {
    await db.update(rec.id, rec.data.time ? { gcalPending: true } : { gtaskPending: true }, { silentUndo: true });
    return ' · Google will retry at next sync';
  }
}

function taskFromText(raw) {
  const w = parseWhen(raw);
  const data = { title: w.due ? w.title : raw, status: 'today' };
  if (w.due) { data.due = w.due; data.status = w.days <= 0 ? 'today' : w.days <= 7 ? 'this week' : 'later'; }
  if (w.time) { data.time = w.time; if (w.durationMin) data.durationMin = w.durationMin; }
  return { data, w };
}

function openQuickAdd(preset = 'tasks', text = '') {
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  const when = text ? parseWhen(text) : { title: '', due: '' };
  if (when.due && !when.time) text = when.title; // keep "5pm" in the text so it's saved as a timed event
  const hasGoogle = google.isSetUp();
  sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="Quick add">
    <div class="grab"></div>
    <form data-form="quick">
      <label for="q-text" class="label">Add</label>
      <textarea id="q-text" name="text" rows="2" placeholder="Type anything…" required>${esc(text)}</textarea>
      <div class="when-row" id="q-when" ${when.due ? '' : 'hidden'}>
        <span class="small muted">Due</span>
        <input type="date" name="due" value="${esc(when.due || '')}" aria-label="Due date">
        <button type="button" class="link" data-action="clear-due">Clear</button>
      </div>
      <p class="q-sync small muted" ${preset === 'tasks' && hasGoogle ? '' : 'hidden'}>${icon('cal', 14)} Saved to Google Tasks automatically. Add a time (like “5pm” or “17:30”) and it goes on Google Calendar instead.</p>
      <div class="chips" role="radiogroup" aria-label="Type">
        ${QUICK.map((id) => `<label class="chip-radio"><input type="radio" name="module" value="${id}" ${id === preset ? 'checked' : ''}><span>${esc(MODULE[id].name.replace('Job applications', 'Job'))}</span></label>`).join('')}
        <a class="chip" href="#/life" data-action="close-sheet">More…</a>
      </div>
      <div class="form-actions">
        <button type="button" class="btn ghost" data-action="record">${icon('mic', 18)} Speak</button>
        <button type="submit" class="btn primary">Save</button>
      </div>
    </form>
  </div>`;
  sheet.classList.add('open');
  const hintEl = sheet.querySelector('.q-sync');
  const updateHint = () => {
    if (!hintEl) return;
    const w = parseWhen($('#q-text')?.value || '');
    hintEl.innerHTML = `${icon('cal', 14)} ${w.time ? `Goes on Google Calendar · ${esc(fmtDay(w.due))}, ${esc(w.time)}${w.durationMin ? ` for ${w.durationMin} min` : ''}` : `Goes to Google Tasks${w.due ? ` · due ${esc(fmtDay(w.due))}` : ''}. Add a time (like “5pm”) to put it on Google Calendar instead.`}`;
  };
  $('#q-text')?.addEventListener('input', updateHint);
  updateHint();
  for (const r of sheet.querySelectorAll('input[name="module"]')) r.addEventListener('change', () => { const box = sheet.querySelector('.q-sync'); if (box) box.hidden = r.value !== 'tasks' || !r.checked || !hasGoogle; });
  setTimeout(() => $('#q-text')?.focus(), 50);
}
function openRenew(id, k) {
  const r = db.get(id);
  if (!r) return;
  const fd = MODULE[r.module].fields.find((x) => x.k === k);
  const cur = r.data[k];
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="Update ${esc(fd.label)}">
    <div class="grab"></div>
    <span class="label">${esc(titleOf(r))}</span>
    <h2 class="sheet-title">${esc(fd.label)}</h2>
    <p class="small muted">${cur ? `Currently ${fmtDay(cur)} · ${rel(diffDays(parseDay(cur), startOfToday()))}` : 'Not set'}. Renewed it? Move it forward:</p>
    <div class="renew-grid">
      ${[[1, '+1 month'], [3, '+3 months'], [6, '+6 months'], [12, '+1 year']].map(([mth, l]) => `<button type="button" class="btn" data-action="renew-by" data-id="${id}" data-k="${k}" data-m="${mth}">${l}</button>`).join('')}
    </div>
    <form data-form="renew" data-id="${id}" data-k="${k}" class="renew-custom">
      <input type="date" name="date" value="${esc(cur || '')}" aria-label="New date" required>
      <button type="submit" class="btn primary">Set date</button>
    </form>
  </div>`;
  sheet.classList.add('open');
}

function openPeek(id) {
  const r = db.get(id);
  if (!r || !MODULE[r.module]) { go(`#/r/${id}`); return; }
  const m = MODULE[r.module];
  const tk = typeof m.title === 'string' ? m.title : null;
  const facts = m.fields.filter((fd) => !fd.hidden && fd.k !== tk && fd.k !== m.status && fd.type !== 'long' && fd.remind === undefined && !isEmpty(r.data[fd.k])).slice(0, 4);
  const cds = countdownsOf(r).slice(0, 3);
  const sf = m.status && m.fields.find((x) => x.k === m.status);
  const done = isDone(r);
  const doneToggle = m.fields.find((x) => x.type === 'check' && ['done', 'settled'].includes(x.k));
  const title = r.module === 'journal' ? `${fmtDay(r.data.at)} · ${fmtTime(r.data.at)}` : titleOf(r);
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.classList.add('is-peek');
  sheet.innerHTML = `<div class="sheet-card peek" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="--c:${colorOf(r.module)}">
    <div class="grab"></div>
    <div class="peek-head"><span class="kicker"><span class="dot" style="--c:${colorOf(r.module)}"></span>${esc(m.name)}</span><a class="link" href="#/r/${id}" data-action="close-sheet">Open ›</a></div>
    <h2 class="sheet-title">${esc(title)}</h2>
    ${r.module === 'journal' ? `<p class="prose">${esc((r.data.text || statusText(r.data.status) || '').slice(0, 280))}</p>` : subtitleOf(r) ? `<p class="small muted peek-sub">${esc(subtitleOf(r))}</p>` : ''}
    ${cds.length ? `<div class="countdowns">${cds.map(({ fd, days }) => {
      const cls = days < 0 ? 'late' : days <= (fd.remind || 0) ? 'soon' : '';
      const v = days < 0 ? `${-days}d late` : days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'}`;
      return fd.yearly ? `<div class="cd ${cls}"><span class="cd-v">${v}</span><span class="cd-k">${esc(fd.label)}</span></div>` : `<button type="button" class="cd ${cls}" data-action="renew" data-id="${id}" data-k="${fd.k}"><span class="cd-v">${v}</span><span class="cd-k">${esc(fd.label)}</span><span class="cd-act">Update</span></button>`;
    }).join('')}</div>` : ''}
    ${sf ? `<div class="chips status-chips peek-chips">${sf.options.map((o) => `<button type="button" class="chip ${r.data[m.status] === o ? 'on' : ''}" data-action="set-status" data-id="${id}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
    ${facts.length ? `<dl class="spec">${facts.map((fd) => `<div><dt>${esc(fd.label)}</dt><dd>${valueHtml(fd, r.data[fd.k], r)}</dd></div>`).join('')}</dl>` : ''}
    <div class="form-actions">
      <a class="btn" href="#/r/${id}/edit" data-action="close-sheet">Edit</a>
      ${r.module === 'tasks' && !done ? `<button type="button" class="btn primary" data-action="set-status" data-id="${id}" data-v="done">Mark done</button>`
        : doneToggle ? `<button type="button" class="btn primary" data-action="toggle-done" data-id="${id}" data-k="${doneToggle.k}">${done ? 'Mark not done' : `Mark ${doneToggle.label.toLowerCase()}`}</button>`
        : `<a class="btn primary" href="#/r/${id}" data-action="close-sheet">Open</a>`}
    </div>
  </div>`;
  sheet.classList.add('open');
}

// ── Ask: the assistant sheet ────────────────────────────────────────────
const BRIEF_Q = 'Give me my brief for this week: what is due or overdue, birthdays and renewals coming up, job applications that need a follow-up, and anyone I have not talked to in a long time.';
let askSeq = 0;
async function openAsk(question) {
  const q = question.trim();
  if (!q) return;
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  const shown = q === BRIEF_Q ? 'Brief me on this week' : q;
  const seq = ++askSeq;
  sheet.innerHTML = `<div class="sheet-card ask" role="dialog" aria-modal="true" aria-label="Ask">
    <div class="grab"></div>
    <p class="ask-q">${esc(shown)}</p>
    <div class="ask-a" aria-live="polite"><span class="ask-dots"><i></i><i></i><i></i></span></div>
    <div class="ask-src"></div>
    <form data-form="ask" class="ask-form"><input name="q" type="text" placeholder="Ask something else" aria-label="Ask something else" autocomplete="off"><button type="submit" class="icon-btn" aria-label="Ask">${icon('chev', 18)}</button></form>
    ${q === BRIEF_Q ? '' : '<button type="button" class="link ask-brief" data-action="ask-brief">Brief me on this week</button>'}
  </div>`;
  sheet.classList.add('open');
  const aEl = sheet.querySelector('.ask-a');
  const sEl = sheet.querySelector('.ask-src');
  {
    if (q === BRIEF_Q || /^(brief( me)?|summary|summari[sz]e|what'?s (up|on)|my week|this week)\b/i.test(q)) { const b = localBrief(); aEl.innerHTML = b.html; if (b.ids.length) sEl.innerHTML = `<div class="list">${b.ids.slice(0, 5).map((id) => row(db.get(id), { showModule: true })).join('')}</div>`; return; }
    // no assistant (or offline): fall back to what plain search can find
    const words = q.toLowerCase().replace(/[?]/g, '').split(/\W+/).filter((w) => w.length >= 3 && !/^(what|when|where|which|does|have|kya|kab|kaun|kahan|mera|meri|mere|the|and|for|this|that|with|from|about|tell|show)$/.test(w));
    const hits = db.all().filter((r) => MODULE[r.module]).map((r) => {
      const hay = (titleOf(r) + ' ' + JSON.stringify(r.data)).toLowerCase();
      return [words.filter((w) => hay.includes(w)).length, r];
    }).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([, r]) => r);
    aEl.innerHTML = hits.length ? `<span class="muted">Here's what matches in your records:</span>` : `<span class="muted">Nothing in your records matches that yet.</span>`;
    if (hits.length) sEl.innerHTML = `<div class="list">${hits.map((r) => row(r, { showModule: true })).join('')}</div>`;
  }
}

// "Due today" → "due today" mid-sentence, but keep acronyms like "PUC expires"
const softLabel = (l) => l.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());

// Brief me without any AI service: built from your own dates on the phone
function localBrief() {
  const t0 = startOfToday();
  const rems = reminders();
  const lines = []; const ids = [];
  const late = rems.filter((x) => x.days < 0);
  const week = rems.filter((x) => x.days >= 0 && x.days <= 7);
  const tasksToday = db.list('tasks').filter((r) => r.data.status !== 'done' && (r.data.status === 'today' || (r.data.due && r.data.due <= todayStr())));
  if (late.length) { lines.push(`<b>${late.length} overdue:</b> ${late.slice(0, 3).map((x) => esc(`${titleOf(x.r)} (${softLabel(x.label)})`)).join(', ')}`); ids.push(...late.map((x) => x.r.id)); }
  if (tasksToday.length) lines.push(`<b>${plural(tasksToday.length, 'task')} for today.</b>`);
  if (week.length) { lines.push(`<b>This week:</b> ${week.slice(0, 4).map((x) => esc(`${titleOf(x.r)}: ${softLabel(x.label)} ${rel(x.days)}`)).join(', ')}`); ids.push(...week.map((x) => x.r.id)); }
  const stale = db.list('jobs').filter((j) => ['applied', 'screening', 'interview'].includes(j.data.status) && diffDays(t0, parseDay(j.updatedAt.slice(0, 10))) >= 14);
  if (stale.length) { lines.push(`<b>Follow up:</b> ${stale.slice(0, 3).map((j) => esc(titleOf(j))).join(', ')}: no news in 2+ weeks.`); ids.push(...stale.map((j) => j.id)); }
  const quiet = db.list('people').filter((p) => p.data.lastContact && diffDays(t0, parseDay(p.data.lastContact)) >= (Number(p.data.everyWeeks) || 6) * 7);
  if (quiet.length) { lines.push(`<b>Get in touch:</b> ${quiet.slice(0, 3).map((p) => esc(p.data.name)).join(', ')}.`); ids.push(...quiet.map((p) => p.id)); }
  return { html: lines.length ? lines.join('<br>') : 'Nothing urgent this week. Enjoy it.', ids: [...new Set(ids)] };
}

function pasteLinkBox() {
  return `<form class="paste-link" data-form="paste-link" autocomplete="off"><label class="sr-only" for="paste-link-t">Paste an update link</label><input id="paste-link-t" name="t" type="text" inputmode="url" placeholder="Paste an update link from your assistant"><button type="submit" class="btn small">Add</button></form>`;
}

// ── one-tap add from a link: #add=<compressed records> ─────────────────
// The data is in the link's fragment, which browsers never send to the server.
// It's removed from the address bar at once, and nothing is added until you confirm.
async function takeAddLink(pasted = '') {
  const m = (pasted || location.hash).trim().match(/#add=([A-Za-z0-9_-]+)\s*$/);
  if (!m) { if (pasted) toast('That isn’t an update link. Copy the whole link and try again.'); return; }
  if (!pasted) history.replaceState(null, '', location.pathname + '#/now');
  let payload;
  try {
    const bin = Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    payload = JSON.parse(text);
  } catch { toast('That link could not be read.'); return; }
  const recs = (payload.records || []).filter((r) => r && typeof r.id === 'string' && MODULE[r.module] && r.data && typeof r.data === 'object');
  if (!recs.length) { toast('That link has nothing to add.'); return; }
  const by = {};
  for (const r of recs) by[MODULE[r.module].name] = (by[MODULE[r.module].name] || 0) + 1;
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="Add from link">
    <div class="grab"></div>
    <span class="label">Add to your app</span>
    <h2 class="sheet-title">${esc(payload.title || 'Add these items?')}</h2>
    <ul class="simple">${Object.entries(by).map(([k, n]) => `<li><div><span>${esc(k)}</span><span class="r">${n}</span></div></li>`).join('')}</ul>
    <p class="small muted">Items you already have are updated, nothing is duplicated. Only add links you got from your own assistant.</p>
    <div class="form-actions"><button type="button" class="btn ghost" data-action="close-sheet">Cancel</button><button type="button" class="btn primary" id="add-link-go">Add ${recs.length} items</button></div>
  </div>`;
  sheet.classList.add('open');
  $('#add-link-go').addEventListener('click', async () => {
    const n = await db.importAll({ records: recs });
    closeSheet();
    sync.scheduleSync(2000);
    toast(`Added · ${n} item${n === 1 ? '' : 's'} new or updated`);
    location.hash = payload.open || '#/now';
  }, { once: true });
}

function closeSheet() { stopDictation(); const s = $('#sheet'); s.classList.remove('open', 'is-peek'); s.innerHTML = ''; }

// ── recorder sheet ──────────────────────────────────────────────────────
let recorder = null;
let recTick = null;
// ── dictation: speak, see the text appear, fix it, save ─────────────────
let dictation = null;
function openDictation() {
  if (!speech.supported()) { openRecorder(); return; }
  closeSheet();
  const lang = lsGet('dictLang', 'hi-IN');
  const roman = lsGet('dictRoman', true);
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.innerHTML = `<div class="sheet-card dict" role="dialog" aria-modal="true" aria-label="Speak">
    <div class="grab"></div>
    <div class="dict-top"><span class="dict-state" id="dict-state"><i></i>Starting…</span>
      <div class="seg dict-lang" role="radiogroup" aria-label="Language">
        <label><input type="radio" name="dlang" value="hi-IN" ${lang === 'hi-IN' ? 'checked' : ''}><span>Hindi + English</span></label>
        <label><input type="radio" name="dlang" value="en-IN" ${lang === 'en-IN' ? 'checked' : ''}><span>English</span></label>
      </div></div>
    <textarea id="dict-text" rows="7" placeholder="Start speaking… the text appears here and you can fix it before saving." aria-label="What you said"></textarea>
    <p class="dict-interim muted small" id="dict-interim" aria-live="polite"></p>
    <label class="field check dict-roman"><input type="checkbox" id="dict-roman" ${roman ? 'checked' : ''}><label for="dict-roman">Write Hindi in English letters (Hinglish)</label></label>
    <div class="chips" role="radiogroup" aria-label="Entry type">
      <label class="chip-radio"><input type="radio" name="kind" value="quick log" checked><span>Quick log</span></label>
      <label class="chip-radio"><input type="radio" name="kind" value="daily journal"><span>Daily journal</span></label>
    </div>
    <div class="form-actions">
      <button type="button" class="btn ghost" data-action="dict-toggle" id="dict-toggle">Pause</button>
      <button type="button" class="btn primary" data-action="dict-save">Save to journal</button>
    </div>
    <p class="small muted dict-note">Free, no account. Your phone's speech service turns speech into text (Google on Android, Apple on iPhone); this app stores only the text.</p>
  </div>`;
  sheet.classList.add('open');
  const ta = $('#dict-text');
  let base = ''; // text typed or fixed by hand stays; new speech is added after it
  const fmt = (t) => ($('#dict-roman')?.checked ? speech.toRoman(t) : t);
  dictation = new speech.Dictation({
    lang,
    onUpdate: (finalText, interim) => {
      ta.value = (base ? base.replace(/\s*$/, ' ') : '') + fmt(finalText);
      $('#dict-interim').textContent = interim ? fmt(interim) : '';
    },
    onState: (st) => {
      const el = $('#dict-state'); if (!el) return;
      const btn = $('#dict-toggle');
      el.dataset.state = st;
      el.innerHTML = `<i></i>${st === 'listening' ? 'Listening' : st === 'denied' ? 'Microphone blocked' : st === 'network' ? 'No connection' : 'Paused'}`;
      if (btn) btn.textContent = st === 'listening' ? 'Pause' : 'Resume';
      if (st === 'denied') toast('Allow the microphone for this site in your browser settings.');
      if (st === 'network') toast('Speech-to-text needs internet. Your text so far is kept.');
    },
  });
  ta.addEventListener('input', () => { base = ta.value; dictation.finalText = ''; });
  dictation.resume = () => { base = ta.value; dictation.finalText = ''; dictation.start(); };
  for (const r of sheet.querySelectorAll('input[name="dlang"]')) r.addEventListener('change', () => { lsSet('dictLang', r.value); base = ta.value; dictation.finalText = ''; dictation.setLang(r.value); });
  $('#dict-roman').addEventListener('change', (e) => { lsSet('dictRoman', e.target.checked); if (e.target.checked) { ta.value = speech.toRoman(ta.value); base = ta.value; dictation.finalText = ''; } });
  try { dictation.start(); } catch { closeSheet(); openRecorder(); }
}
function stopDictation() { if (dictation) { dictation.pause(); dictation = null; } }

async function openRecorder() {
  closeSheet();
  if (!Recorder.supported()) { toast('This browser cannot record audio.'); return; }
  const sheet = $('#sheet'); sheet.classList.remove('is-peek');
  sheet.innerHTML = `<div class="sheet-card center" role="dialog" aria-modal="true" aria-label="Recording">
    <div class="grab"></div>
    <span class="label">Recording</span>
    <div class="rec-dot" aria-hidden="true"></div>
    <div class="mono timer" id="rec-time">0:00</div>
    <div class="chips" role="radiogroup" aria-label="Entry type">
      <label class="chip-radio"><input type="radio" name="kind" value="quick log" checked><span>Quick log</span></label>
      <label class="chip-radio"><input type="radio" name="kind" value="daily journal"><span>Daily journal</span></label>
    </div>
    <div class="form-actions">
      <button type="button" class="btn ghost" data-action="rec-cancel">Cancel</button>
      <button type="button" class="btn primary" data-action="rec-stop">Stop & save</button>
    </div>
  </div>`;
  sheet.classList.add('open');
  recorder = new Recorder();
  try {
    await recorder.start();
  } catch (e) {
    closeSheet();
    recorder = null;
    toast('Microphone permission was denied.');
    return;
  }
  recTick = setInterval(() => {
    const s = recorder ? recorder.elapsed() : 0;
    const el = $('#rec-time');
    if (el) el.textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`;
  }, 500);
}

async function stopRecorder(save) {
  clearInterval(recTick);
  if (!recorder) return closeSheet();
  const kind = document.querySelector('input[name="kind"]:checked')?.value || 'quick log';
  if (!save) { recorder.cancel(); recorder = null; closeSheet(); return; }
  const result = await recorder.stop();
  recorder = null;
  closeSheet();
  if (!result.segments.length) { toast('Nothing was recorded.'); return; }
  await saveRecording(result, kind);
  toast('Audio saved to journal', { undo: true });
  if (currentRoute.name !== 'journal') go('#/journal');
}

// ── events ──────────────────────────────────────────────────────────────
document.addEventListener('click', async (e) => {
  const peekLink = !e.metaKey && !e.ctrlKey && !e.shiftKey && e.target.closest('a.row[href^="#/r/"], .attn a[href^="#/r/"], .tl a.what[href^="#/r/"], .simple a[href^="#/r/"]');
  if (peekLink && !e.target.closest('#sheet') && !e.target.closest('[data-action]')) {
    e.preventDefault();
    openPeek(peekLink.getAttribute('href').split('/')[2]);
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el) {
    if (e.target.id === 'sheet') { if (recorder) return; closeSheet(); }
    return;
  }
  const a = el.dataset.action;
  if (el.tagName === 'INPUT') return;
  if (a !== 'close-sheet') e.preventDefault();
  const id = el.dataset.id;
  switch (a) {
    case 'quick-add': openQuickAdd(); break;
    case 'close-sheet': closeSheet(); break;
    case 'record': openDictation(); break;
    case 'record-audio': openRecorder(); break;
    case 'dict-toggle': {
      if (!dictation) break;
      if (dictation.active) dictation.pause(); else dictation.resume();
      break;
    }
    case 'dict-save': {
      const ta = $('#dict-text');
      const text = (ta?.value || '').trim();
      const kind = document.querySelector('#sheet input[name="kind"]:checked')?.value || 'quick log';
      stopDictation();
      if (!text) { toast('Nothing to save yet.'); break; }
      closeSheet();
      const rec = await db.create('journal', { at: localStamp(), kind, text, status: 'typed' });
      toast('Saved to journal', { undo: true });
      if (currentRoute.name === 'journal') render();
      void rec;
      break;
    }
    case 'rec-stop': stopRecorder(true); break;
    case 'rec-cancel': stopRecorder(false); break;
    case 'undo': {
      const label = await db.undo();
      toast(label ? `${label}: undone` : 'Nothing to undo');
      render();
      break;
    }
    case 'goal-step': {
      const g = db.get(id); if (!g) break;
      const p = Math.max(0, Math.min(100, (Number(g.data.progress) || 0) + Number(el.dataset.d)));
      await db.update(id, p >= 100 ? { progress: 100, status: 'achieved' } : { progress: p });
      if (p >= 100) toast(`Goal achieved: ${g.data.title}`, { undo: true });
      break;
    }
    case 'task-toggle': {
      const r = db.get(id); if (!r) break;
      const done = r.data.status === 'done';
      if (done) {
        const due = r.data.due;
        const status = !due || due <= todayStr() ? 'today' : diffDays(parseDay(due), startOfToday()) <= 7 ? 'this week' : 'later';
        await db.update(id, { status, completedOn: '' });
        gtasks.reopenIfLinked(id);
      } else {
        await db.update(id, { status: 'done', completedOn: todayStr() });
        gtasks.completeIfLinked(id);
        toast('Done', { undo: true });
      }
      break;
    }
    case 'task-done': {
      const li = el.closest('li');
      if (li && !matchMedia('(prefers-reduced-motion: reduce)').matches) { li.classList.add('completing'); await new Promise((r) => setTimeout(r, 320)); }
      await db.update(id, { status: 'done', completedOn: todayStr() });
      gtasks.completeIfLinked(id);
      toast('Done', { undo: true });
      break;
    }
    case 'habit': {
      const h = db.get(id);
      const log = { ...(h.data.log || {}) };
      const t = todayStr();
      if (log[t]) delete log[t]; else log[t] = true;
      await db.update(id, { log });
      break;
    }
    case 'mood': {
      const v = Number(el.dataset.v);
      const t = todayStr();
      const rec = db.list('days').find((r) => r.data.date === t);
      if (rec) await db.update(rec.id, { mood: v }); else await db.create('days', { date: t, mood: v });
      break;
    }
    case 'delete':
      await db.remove(id);
      toast('Moved to Trash', { undo: true });
      go(`#/m/${db.get(id).module}`);
      break;
    case 'restore-trash':
      await db.restoreFromTrash(id);
      toast('Restored');
      render();
      break;
    case 'restore-version': {
      const entry = historyCache.get(el.dataset.hid);
      if (entry) { await db.restoreVersion(entry); toast('Version restored', { undo: true }); go(`#/r/${entry.recordId}`); }
      break;
    }
    case 'retry': transcribe(id); toast('Retrying…'); break;
    case 'add-suggested': {
      const r = db.get(id);
      const i = Number(el.dataset.i);
      const text = r.data.suggestedTasks[i];
      await db.create('tasks', { title: text, status: 'inbox' });
      const rest = r.data.suggestedTasks.filter((_, j) => j !== i);
      await db.update(id, { suggestedTasks: rest }, { silentUndo: true });
      toast('Task added');
      render();
      break;
    }
    case 'gmail-scan': {
      try { await google.signIn(google.SCOPES.gmail); } catch (err) { toast(err.message); break; }
      const gm = (await db.kvGet('gmail')) || {};
      if (!gm.clientId) { toast('Add your Google client ID in Settings first.'); go('#/settings'); break; }
      el.disabled = true;
      const status = $('#scan-status');
      try {
        const r = await gmail.scan({ useAi: false, onProgress: (m) => { if (status) status.textContent = m; } });
        toast(r.added ? `${r.added} new suggestion${r.added === 1 ? '' : 's'}` : `Checked ${r.scanned} emails. Nothing new.`);
      } catch (err) {
        toast(err.message || 'Scan failed');
      }
      render();
      break;
    }
    case 'gcal-refresh':
    case 'gcal-connect': {
      try {
        await google.signIn(google.SCOPES.calendar);
        if (a === 'gcal-connect') await gcal.queueAll();
        await gcal.refreshEvents();
        const r = await gcal.flush();
        toast(r.done ? `Calendar updated · ${r.done} item${r.done === 1 ? '' : 's'} added or changed` : 'Calendar up to date');
      } catch (err) {
        toast(err.message || 'Calendar failed');
      }
      render();
      break;
    }
    case 'nudge-dismiss': {
      const d = await db.kvGet('nudgeDismissed', {});
      const t = todayStr();
      for (const k of Object.keys(d)) if (d[k] !== t) delete d[k];
      d[el.dataset.key] = t;
      await db.kvSet('nudgeDismissed', d);
      render();
      break;
    }
    case 'set-status': {
      const r = db.get(id);
      const m = MODULE[r.module];
      const patch = { [m.status]: el.dataset.v };
      if (r.module === 'tasks' && el.dataset.v === 'done' && !r.data.completedOn) patch.completedOn = todayStr();
      await db.update(id, patch);
      if (r.module === 'tasks' && el.dataset.v === 'done') gtasks.completeIfLinked(id);
      if ($('#sheet').classList.contains('open')) closeSheet();
      toast(`${m.fields.find((x) => x.k === m.status).label}: ${el.dataset.v}`, { undo: true });
      break;
    }
    case 'toggle-done': {
      const r = db.get(id);
      await db.update(id, { [el.dataset.k]: !r.data[el.dataset.k] });
      if ($('#sheet').classList.contains('open')) closeSheet();
      toast('Updated', { undo: true });
      break;
    }
    case 'ask-brief': setSide(false); openAsk(BRIEF_Q); break;
    case 'side-toggle': setSide(!document.body.classList.contains('side-open')); break;
    case 'side-close': setSide(false); break;
    case 'side-area': {
      const set = new Set(lsGet('sideOpen', []));
      const id = el.dataset.room;
      const box = el.closest('.sd-area');
      const open = !box.classList.contains('open');
      if (open) set.add(id); else set.delete(id);
      lsSet('sideOpen', [...set]);
      box.classList.toggle('open', open);
      el.setAttribute('aria-expanded', String(open));
      break;
    }
    case 'theme-cycle': {
      const light = document.documentElement.getAttribute('data-theme') === 'light' || (!document.documentElement.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: light)').matches);
      applyTheme(light ? 'dark' : 'light');
      break;
    }
    case 'area-toggle': {
      const card = el.closest('.area');
      const id = el.dataset.room;
      const open = !card.classList.contains('open');
      const set = new Set(lsGet('openAreas', []));
      if (open) { set.add(id); const b = card.querySelector('.area-body'); if (!b.innerHTML.trim()) b.innerHTML = areaBody(ROOM[id]); } else set.delete(id);
      lsSet('openAreas', [...set]);
      card.classList.toggle('open', open);
      el.setAttribute('aria-expanded', String(open));
      if (open) setTimeout(() => { const r = card.getBoundingClientRect(); if (r.top < 70 || r.top > innerHeight * 0.6) window.scrollBy({ top: r.top - 76, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, 30);
      break;
    }
    case 'capture-ask': {
      const inp = document.querySelector('form.capture input');
      if (inp && inp.value.trim()) { const q = inp.value.trim(); clearCapture(); openAsk(q); }
      break;
    }
    case 'capture-add': {
      const inp = document.querySelector('form.capture input');
      if (inp && inp.value.trim()) { const q = inp.value.trim(); clearCapture(); openQuickAdd('tasks', q); }
      break;
    }
    case 'clear-due': {
      const row = $('#q-when');
      if (row) { row.querySelector('input').value = ''; row.hidden = true; }
      break;
    }
    case 'renew': openRenew(id, el.dataset.k); break;
    case 'renew-by': {
      const r = db.get(id);
      const k = el.dataset.k;
      const months = Number(el.dataset.m);
      const cur = r.data[k] ? parseDay(r.data[k]) : startOfToday();
      const base = cur < startOfToday() ? startOfToday() : cur; // overdue renews from today
      base.setMonth(base.getMonth() + months);
      const v = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
      await db.update(id, { [k]: v });
      closeSheet();
      toast(`${MODULE[r.module].fields.find((x) => x.k === k).label}: ${fmtDay(v)}`, { undo: true });
      break;
    }
    case 'merge-open': openMerge(id); break;
    case 'merge-into': {
      const dst = el.dataset.dst;
      await mergeJobs(el.dataset.src, dst);
      closeSheet();
      toast(`Merged into ${titleOf(db.get(dst))}`);
      location.hash = `#/r/${dst}`;
      break;
    }
    case 'drive-scan': {
      try { await google.signIn(google.SCOPES.drive); } catch (err) { toast(err.message); break; }
      const st = $('#drive-status');
      if (st) st.textContent = 'Reading your Drive…';
      try {
        const f = document.querySelector('#dv-folder');
        if (f && f.value.trim()) await db.kvSet('drive', { folder: f.value.trim() });
        driveFound = await drive.scan();
      } catch (err) { toast(err.message || 'Drive scan failed'); }
      render();
      break;
    }
    case 'toggle-travelled': {
      const rec = await drive.toggleTravelled(id);
      if (rec) { toast(rec.module === 'trips' ? 'Moved to Trips · travelled' : 'Moved to Places to go'); location.hash = `#/r/${rec.id}`; }
      break;
    }
    case 'event-task': {
      const cal = await gcal.cachedEvents();
      const e = cal.events.find((x) => x.id === el.dataset.eid);
      if (!e) break;
      const due = e.start.slice(0, 10);
      const dd = diffDays(parseDay(due), startOfToday());
      await db.create('tasks', { title: e.title, due, status: dd <= 0 ? 'today' : dd <= 7 ? 'this week' : 'later', fromEvent: e.id, notes: e.link ? `Calendar: ${e.link}` : '' });
      toast(`Task added · due ${rel(dd)}`, { undo: true });
      break;
    }
    case 'task-to-cal': {
      try {
        await google.signIn(google.SCOPES.calendar);
        const ev = await gcal.addTaskEvent(id);
        toast(ev ? 'Added to Google Calendar' : 'Could not add');
        render();
      } catch (err) { toast(err.message || 'Calendar failed'); }
      break;
    }
    case 'gtasks-sync': {
      try {
        const r = await gtasks.sync();
        toast(r.added || r.completed ? `Google Tasks: ${r.added} new${r.completed ? `, ${r.completed} marked done` : ''}` : 'Google Tasks up to date');
      } catch (err) { toast(err.message || 'Google Tasks failed'); }
      render();
      break;
    }
    case 'google-connect':
    case 'google-sync': {
      try {
        const r = a === 'google-connect' ? await autosync.connect() : (await autosync.run()) || {};
        const bits = [r.jobs && `${r.jobs} job update${r.jobs === 1 ? '' : 's'}`, r.tasks && `${r.tasks} task${r.tasks === 1 ? '' : 's'}`, r.places && `${r.places} place${r.places === 1 ? '' : 's'}`].filter(Boolean);
        toast(r.errors?.length ? r.errors[0] : bits.length ? `Synced · ${bits.join(', ')} added` : 'Everything is up to date');
      } catch (err) { toast(err.message || 'Google sign-in failed'); }
      render();
      break;
    }
    case 'google-check': {
      const box = $('#g-check'); if (!box) break;
      box.hidden = false; box.innerHTML = '<p class="muted small">Checking…</p>';
      const lines = [];
      const add = (ok, title, detail = '') => lines.push({ ok, title, detail });
      const id = await google.clientId();
      add(!!id, id ? 'Client ID is saved on this device' : 'No client ID on this device', id ? `${id.slice(0, 14)}…` : 'Paste it above and press Save.');
      const mode = google.signInMode();
      add(true, mode === 'popup' ? 'Sign-in opens in a popup' : 'Sign-in goes to Google’s page and comes back', mode === 'popup' ? '' : `This needs ${google.redirectUri()} under Authorized redirect URIs.`);
      add(true, 'Redirect address this device sends to Google', google.redirectUri());
      add(true, 'It must be listed, exactly, under Authorised redirect URIs of the client above', 'console.cloud.google.com → APIs & Services → Credentials → your Web client');
      const err = google.storedError();
      if (err) add(false, 'Last Google sign-in error', err);
      const tok = google.tokenInfo();
      if (!tok || tok.expiresIn <= 0) add(false, 'Not signed in to Google right now', 'Open Calendar from Home and tap “Connect Google once”, then run this check again.');
      else {
        add(true, `Signed in (${tok.expiresIn} min left)`, tok.scopes.map((x) => x.split('/').pop()).join(', '));
        const probe = async (name, url, scope) => {
          const t = google.tokenFor(scope);
          if (!t) { add(false, `${name}: permission not granted`, 'Tap Connect Google again and allow it.'); return; }
          try {
            const res = await fetch(url, { headers: { Authorization: `Bearer ${t}` } });
            const j = await res.json().catch(() => ({}));
            add(res.ok, `${name}: ${res.ok ? 'working' : `error ${res.status}`}`, res.ok ? '' : (j.error?.message || j.error_description || ''));
          } catch (e2) { add(false, `${name}: could not connect`, e2.message); }
        };
        await probe('Calendar', 'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1', google.SCOPES.calendar);
        await probe('Gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/profile', google.SCOPES.gmail);
        await probe('Google Tasks', 'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1', google.SCOPES.tasks);
      }
      box.innerHTML = `<ul class="g-lines">${lines.map((l) => `<li class="${l.ok ? 'ok' : 'bad'}"><b>${l.ok ? '✓' : '✗'} ${esc(l.title)}</b>${l.detail ? `<span>${esc(l.detail)}</span>` : ''}</li>`).join('')}</ul><button type="button" class="link" data-action="google-check-copy">Copy these results</button>`;
      box.dataset.text = lines.map((l) => `${l.ok ? 'OK' : 'X'} ${l.title}${l.detail ? ` — ${l.detail}` : ''}`).join('\n');
      break;
    }
    case 'google-check-copy': {
      const t = $('#g-check')?.dataset.text || '';
      try { await navigator.clipboard.writeText(t); toast('Copied. Paste it to me.'); } catch { toast('Could not copy. Take a screenshot instead.'); }
      break;
    }
    case 'copy-redirect':
      try { await navigator.clipboard.writeText(google.redirectUri()); toast('Copied'); } catch { toast(google.redirectUri()); }
      break;
    case 'room-add': {
      const m = el.dataset.m;
      if (m === 'journal') { openRecorder(); break; }
      openQuickAdd(QUICK.includes(m) ? m : 'tasks');
      if (!QUICK.includes(m)) { const sheet = document.querySelector('#sheet form'); if (sheet) sheet.dataset.forceModule = m; const lab = document.querySelector('#sheet .label'); if (lab) lab.textContent = `Add to ${MODULE[m].name}`; document.querySelector('#sheet .chips')?.remove(); }
      break;
    }
    case 'gmail-ignore': await gmail.ignore(el.dataset.msg); render(); break;
    case 'gmail-reset': await gmail.resetScan(); toast('Next scan starts from scratch.'); break;
    case 'starter-links': {
      const existing = new Set(db.list('links').map((r) => (r.data.name || '').toLowerCase()));
      let n = 0;
      for (const l of starterLinks()) if (!existing.has(l.name.toLowerCase())) { await db.create('links', l); n++; }
      toast(`Added ${n} links. Fix the LinkedIn URL and add your own.`, { undo: false });
      go('#/links');
      render();
      break;
    }
    case 'sync-now': await sync.syncNow(); render(); break;
    case 'sync-off': await sync.disconnect(); toast('Sync disconnected. Data stays on this device.'); render(); break;
    case 'export': {
      const payload = { exportedAt: new Date().toISOString(), records: db.allRaw(), history: await db.allHistory() };
      const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), { href: url, download: `life-tracker-${todayStr()}.json` });
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      break;
    }
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.matches('input[name="theme"]')) { applyTheme(e.target.value); return; }
  if (e.target.matches('input[data-action="import"]')) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const n = await db.importAll(JSON.parse(await file.text()));
      toast(`Imported ${n} items`);
      sync.scheduleSync(2000);
      render();
    } catch {
      toast('That file could not be imported.');
    }
  }
});

document.addEventListener('input', (e) => {
  if (e.target.closest('form[data-form="edit"], form[data-form="new"]')) formDirty = true;
  if (e.target.matches('input[data-filter]')) {
    const m = MODULE[e.target.dataset.filter];
    $('#list').innerHTML = listHtml(m, e.target.dataset.status, e.target.value);
  }
  if (e.target.id === 'global-q') $('#search-results').innerHTML = searchHtml(e.target.value);
  if (e.target.id === 'merge-q') {
    const q = e.target.value.trim().toLowerCase();
    for (const b of document.querySelectorAll('#merge-list [data-name]')) b.hidden = q && !b.dataset.name.includes(q);
  }
  if (e.target.matches('form.capture input')) {
    const box = $('#capture-results');
    const q = e.target.value.trim();
    if (!box) return;
    if (q.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
    const ql = q.toLowerCase();
    const when = parseWhen(q);
    const words = when.title.toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
    const score = (r) => {
      const t = titleOf(r).toLowerCase();
      if (t.includes(ql) || JSON.stringify(r.data).toLowerCase().includes(ql)) return 3;
      return words.some((w) => t.split(/\W+/).includes(w)) ? 1 : 0;
    };
    const hits = db.all().filter((r) => MODULE[r.module]).map((r) => [score(r), r]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([, r]) => r);
    box.hidden = false;
    const asking = assistant.isQuestion(q);
    box.innerHTML = `${asking ? `<button type="button" class="cr-add cr-ask" data-action="capture-ask">${icon('spark', 16)}<span>Ask “${esc(q)}”</span><kbd>Enter</kbd></button>` : ''}<button type="button" class="cr-add" data-action="capture-add">${icon('plus', 16)}<span>Add “${esc(when.title)}”${when.due ? ` <em>· due ${esc(rel(when.days))}</em>` : ''}</span>${asking ? '' : '<kbd>Enter</kbd>'}</button>${hits.map((r) => row(r, { showModule: true })).join('')}`;
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  try {
    if (kind === 'new' || kind === 'edit') {
      const m = MODULE[form.dataset.module];
      const data = readForm(form, m);
      for (const h of form.querySelectorAll('input[data-hidden]')) data[h.dataset.hidden] = JSON.parse(h.value);
      if (m.id === 'tasks' && data.status === 'done' && !(kind === 'edit' && db.get(form.dataset.id)?.data.completedOn)) data.completedOn = todayStr();
      const missing = missingRequired(m, data);
      if (missing.length) { toast(`Fill in: ${missing.join(', ')}`); return; }
      if (kind === 'new') {
        const rec = await db.create(m.id, data);
        if (m.id === 'tasks') sendToGoogle(rec);
        toast('Saved', { undo: true });
        location.replace(`#/r/${rec.id}`);
      } else {
        await db.update(form.dataset.id, data);
        formDirty = false;
        if (m.id === 'tasks' && google.isSetUp()) {
          const cur = db.get(form.dataset.id);
          if (cur.data.time && cur.data.status !== 'done' && (!cur.data.gcalEvent || cur.data.gcalEvent.time !== cur.data.time || cur.data.gcalEvent.date !== cur.data.due)) sendToGoogle(cur);
        }
        toast('Saved', { undo: true });
        if (location.hash === `#/r/${form.dataset.id}`) render(); else location.hash = `#/r/${form.dataset.id}`;
      }
    } else if (kind === 'capture') {
      const q = form.elements.q.value.trim();
      if (!q) return;
      // "?something" or a match in your data → search; otherwise add it
      if (q.startsWith('?')) { location.hash = '#/search'; setTimeout(() => { const i = $('#global-q'); if (i) { i.value = q.slice(1).trim(); i.dispatchEvent(new Event('input', { bubbles: true })); } }, 60); return; }
      form.elements.q.value = ''; const box = $('#capture-results'); if (box) { box.hidden = true; box.innerHTML = ''; }
      form.elements.q.blur();
      if (assistant.isQuestion(q)) { openAsk(q); return; }
      openQuickAdd('tasks', q);
    } else if (kind === 'paste-link') {
      const t = form.elements.t.value;
      form.elements.t.value = '';
      await takeAddLink(t);
    } else if (kind === 'goal-add') {
      let t = form.elements.t.value.trim();
      if (!t) return;
      let horizon = 'year';
      const hm = t.match(/\b(?:this|next)?\s*(week|month|quarter|year)\b/i) || t.match(/\b(weekly|monthly|yearly)\b/i);
      if (hm) { horizon = hm[1].toLowerCase().replace(/ly$/, '').replace('week', 'week'); if (horizon === 'month' || horizon === 'week' || horizon === 'quarter' || horizon === 'year') t = t.replace(hm[0], '').replace(/\s{2,}/g, ' ').trim(); }
      form.elements.t.value = '';
      await db.create('goals', { title: t, horizon, status: 'active', progress: 0 });
      toast(`Goal added · ${horizon}`, { undo: true });
    } else if (kind === 'home-add') {
      const raw = form.elements.t.value.trim();
      if (!raw) return;
      const { data, w } = taskFromText(raw);
      form.elements.t.value = '';
      const rec = await db.create('tasks', data);
      refocusHomeAdd = true;
      const where = await sendToGoogle(rec);
      toast(`${data.time ? 'Event' : 'Task'} added${data.due ? ` · ${data.time ? `${rel(w.days)} ${data.time}` : `due ${rel(w.days)}`}` : ''}${where}`, { undo: true });
    } else if (kind === 'ask') {
      const q = form.elements.q.value.trim();
      if (q) openAsk(q);
    } else if (kind === 'inline-add') {
      const raw = form.elements.t.value.trim();
      if (!raw) return;
      const m = MODULE[form.dataset.module];
      const data = { ...defaults(m.id) };
      let text = raw;
      if (m.id === 'tasks') {
        const w = parseWhen(raw);
        if (w.due) { text = w.title; data.due = w.due; data.status = w.days <= 0 ? 'today' : w.days <= 7 ? 'this week' : 'later'; }
      }
      if (m.id === 'journal') Object.assign(data, { at: localStamp(), text, status: 'typed' });
      else data[titleKey(m)] = text;
      if (m.id === 'jobs' && !data.status) data.status = 'to apply';
      await db.create(m.id, data);
      form.elements.t.value = '';
      refocusInline = m.id;
      toast(`Added “${text}”`, { undo: true });
    } else if (kind === 'drive-import') {
      const fresh = driveFound.filter((p) => !drive.existing(p));
      const picks = [...form.querySelectorAll('input[name=pick]:checked')].map((x) => Number(x.value));
      let t = 0; let w = 0;
      for (const i of picks) {
        const travelled = form.querySelector(`input[name=t${i}]:checked`)?.value === '1';
        await drive.importPlace(fresh[i], travelled);
        if (travelled) t++; else w++;
      }
      toast(`Added ${t} trip${t === 1 ? '' : 's'} and ${w} place${w === 1 ? '' : 's'} to go`);
      location.hash = '#/room/travel';
    } else if (kind === 'drive-folder') {
      await db.kvSet('drive', { folder: form.elements.folder.value.trim() || 'Foreign Destinations' });
      toast('Saved');
    } else if (kind === 'review') {
      const fd = new FormData(form);
      const next = String(fd.get('next') || '').split('\n').map((x) => x.replace(/^[-*\d.\s]+/, '').trim()).filter(Boolean).slice(0, 5);
      const rec = await db.create('reviews', {
        period: 'week', date: todayStr(), score: fd.get('score') ? Number(fd.get('score')) : '',
        wentWell: String(fd.get('wentWell') || ''), didnt: String(fd.get('didnt') || ''), learned: String(fd.get('learned') || ''), next: next.join('\n'),
      });
      for (const g of next) await db.create('goals', { title: g, horizon: 'week', status: 'active', progress: 0 });
      toast(next.length ? `Review saved · ${plural(next.length, 'weekly goal')} set` : 'Review saved', { undo: false });
      location.hash = `#/r/${rec.id}`;
    } else if (kind === 'renew') {
      const v = form.elements.date.value;
      if (!v) return;
      const r = db.get(form.dataset.id);
      await db.update(form.dataset.id, { [form.dataset.k]: v });
      closeSheet();
      toast(`${MODULE[r.module].fields.find((x) => x.k === form.dataset.k).label}: ${fmtDay(v)}`, { undo: true });
    } else if (kind === 'quick') {
      const text = form.elements.text.value.trim();
      const id = form.dataset.forceModule || form.elements.module?.value || 'tasks';
      if (!text) return;
      const m = MODULE[id];
      const data = { ...defaults(id) };
      if (id === 'journal') Object.assign(data, { at: localStamp(), text, status: 'typed' });
      else data[titleKey(m)] = text;
      if (id === 'tasks') {
        const parsed = parseWhen(text);
        if (parsed.due) { data[titleKey(m)] = parsed.title; if (parsed.time) { data.time = parsed.time; if (parsed.durationMin) data.durationMin = parsed.durationMin; } }
        const due = form.elements.due?.value || parsed.due || '';
        if (due) {
          data.due = due;
          const dd = diffDays(parseDay(due), startOfToday());
          data.status = dd <= 0 ? 'today' : dd <= 7 ? 'this week' : 'later';
        } else if (!data.status) data.status = 'today';
      }
      const rec = await db.create(id, data);
      closeSheet();
      let where = '';
      if (id === 'tasks') where = await sendToGoogle(rec);
      toast(id === 'tasks' ? `${data.time ? 'Event' : 'Task'} added${data.due ? ` · ${data.time ? `${fmtDay(data.due)} ${data.time}` : `due ${rel(diffDays(parseDay(data.due), startOfToday()))}`}` : ''}${where}` : `Added to ${m.name}`, { undo: true });
      if (!['tasks', 'journal', 'ideas'].includes(id)) go(`#/r/${rec.id}`);
    } else if (kind === 'sync') {
      const fd = Object.fromEntries(new FormData(form));
      await sync.connect(fd);
      toast(sync.getStatus().state === 'ok' ? 'Connected and synced' : sync.getStatus().message);
      render();
    } else if (kind === 'voice') {
      const fd = new FormData(form);
      await db.kvSet('voice', { url: String(fd.get('url') || '').trim(), token: String(fd.get('token') || ''), cleanup: form.elements.cleanup.checked });
      toast('Saved');
      retryPending();
    } else if (kind === 'gmail-accept') {
      const fd = new FormData(form);
      const rec = await gmail.accept(form.dataset.msg, { company: String(fd.get('company') || '').trim(), role: String(fd.get('role') || '').trim(), status: String(fd.get('status')) });
      toast(rec ? `Saved to Jobs: ${titleOf(rec)}` : 'Already handled', { undo: !!rec });
      render();
    } else if (kind === 'gcal') {
      await db.kvSet('gcal', { birthdays: form.elements.birthdays.checked, deadlines: form.elements.deadlines.checked });
      toast('Saved');
    } else if (kind === 'gmail') {
      const fd = new FormData(form);
      await db.kvSet('gmail', { clientId: String(fd.get('clientId') || '').trim(), firstDays: Number(fd.get('firstDays')) || 90 });
      await google.prepare();
      toast('Saved');
    } else if (kind === 'device') {
      await db.kvSet('device', String(new FormData(form).get('device') || 'Device').trim());
      toast('Saved');
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'Something went wrong');
  }
});

// Laptop shortcuts: "/" find, "n" new, then g+t/l/p/s to jump between tabs.
let gPressed = 0;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#sheet').classList.contains('open') && !recorder) closeSheet();
  const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
  if (typing || e.metaKey || e.ctrlKey || e.altKey || $('#sheet').classList.contains('open')) return;
  if (e.key === '/') {
    e.preventDefault();
    const cap = document.querySelector('form.capture input') || $('#global-q');
    if (cap) cap.focus(); else { go('#/search'); setTimeout(() => $('#global-q')?.focus(), 60); }
  } else if (e.key === 'n') { e.preventDefault(); openQuickAdd(); }
  else if (e.key === 'g') gPressed = Date.now();
  else if (Date.now() - gPressed < 1200 && { t: 1, l: 1, p: 1, s: 1 }[e.key]) {
    gPressed = 0;
    go({ t: '#/now', l: '#/life', p: '#/plan', s: '#/search' }[e.key]);
  }
});

// ── boot ────────────────────────────────────────────────────────────────
let renderQueued = false;
let renderAfterTyping = false;
document.addEventListener('focusout', (e) => {
  if (renderAfterTyping && e.target.matches?.('form.capture input')) setTimeout(() => { if (renderAfterTyping && !document.activeElement?.matches?.('form.capture input')) { renderAfterTyping = false; queueRender(); } }, 250);
});
function queueRender(info) {
  // don't wipe a form the user is typing in
  if (formDirty) return;
  // don't wipe the top bar while someone is typing in it (a background sync can land mid-sentence)
  const typing = document.activeElement?.matches?.('form.capture input') && document.activeElement.value.trim();
  if (typing) { renderAfterTyping = true; return; }
  if (['settings', 'new', 'search', 'inbox', 'review', 'drive-travel'].includes(currentRoute.name)) return;
  if (currentRoute.name === 'r' && info?.rec && info.rec.id !== currentRoute.parts[0]) return;
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

async function boot() {
  const addLink = location.hash.startsWith('#add=');
  const backFromGoogle = google.consumeRedirect(); // back from Google's sign-in page (or a silent renewal)
  if (google.lastError) setTimeout(() => toast(`Google sign-in failed: ${google.lastError}`), 800);
  applyTheme(getTheme());
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => applyTheme(getTheme()));
  await db.init();
  // load Google sign-in early so the popup can open instantly on tap; then, if you connected before
  // and the 1-hour token has run out, renew it silently so everything keeps syncing by itself
  google.prepare().then(() => maybeRenewGoogle());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') maybeRenewGoogle(); });
  setInterval(() => { if (document.visibilityState === 'visible') maybeRenewGoogle(); }, 5 * 60000);
  db.onChange((info) => {
    if (info.type !== 'sync') sync.scheduleSync();
    if (info.rec && info.type !== 'sync' && gcal.isEligible(info.rec.module)) gcal.enqueue(info.rec.id).then(() => gcal.flush());
    queueRender(info);
  });
  sync.onStatus((s) => {
    const el = $('#sync-dot');
    el.dataset.state = s.state;
    el.title = s.message;
    el.setAttribute('aria-label', `Sync: ${s.message}`);
  });
  window.addEventListener('hashchange', () => { setSide(false); const box = $('#capture-results'); if (box) { box.hidden = true; } render(); });
  if (addLink) takeAddLink();
  await render();
  sync.initSync();
  autosync.start((r) => {
    const n = (r.jobs || 0) + (r.tasks || 0) + (r.places || 0);
    if (n) toast(`Synced from Google · ${n} new`);
    queueRender();
  });
  // a fresh token just arrived: catch up now rather than waiting for the next tick
  if (backFromGoogle) setTimeout(() => autosync.run().then(() => queueRender()), 300);
  retryPending();
  window.addEventListener('online', retryPending);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // Check for a new version on every open; reload once when it takes over.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || formDirty || recorder) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update();
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update(); });
      })
      .catch(() => {});
  }
}

boot().catch((e) => {
  console.error(e);
  $('#main').innerHTML = `<div class="empty"><p>Could not start: ${esc(e.message)}</p></div>`;
});
