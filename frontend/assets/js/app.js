/* Studious — router, app shell, global events and PWA install. Vanilla ES modules, hash routing. */
import { $, $$, api, APP, session, store, go, esc, toast, empty, loading, qs, bus } from './core.js';
import { icon } from './icons.js';
import { mountPickers } from './picker.js';
import { forgetState } from './state.js';
import { pageHome, pageLogin, pageRegister, pageReset, pageExplore, publicForms } from './pages-public.js';
import * as student from './pages-student.js';
import * as admin from './pages-admin.js';

const ROUTES = {
  '/': { render: pageHome, guest: true },
  '/login': { render: pageLogin, guest: true },
  '/register': { render: pageRegister, guest: true },
  '/reset': { render: pageReset },
  '/explore': { render: pageExplore },
  '/dashboard': { render: student.pageDashboard, auth: true },
  '/questions': { render: student.pageQuestions, auth: true },
  '/saved': { render: student.pageSaved, auth: true },
  '/materials': { render: student.pageMaterials, auth: true },
  '/practice': { render: student.pagePractice, auth: true },
  '/upload': { render: student.pageUpload, auth: true, after: student.studentAfter.upload },
  '/uploads': { render: student.pageUploads, auth: true },
  '/plans': { render: student.pagePlans, auth: true },
  '/payments': { render: student.pagePayments, auth: true },
  '/payment/callback': { render: student.pagePaymentCallback, auth: true },
  '/profile': { render: student.pageProfile, auth: true },
  '/notifications': { render: student.pageNotifications, auth: true },
  '/admin': { render: admin.adminOverview, admin: true },
  '/admin/queue': { render: admin.adminQueue, admin: true },
  '/admin/review': { render: admin.adminReview, admin: true },
  '/admin/questions': { render: admin.adminQuestions, admin: true },
  '/admin/question-new': { render: admin.adminQuestionNew, admin: true },
  '/admin/question-edit': { render: admin.adminQuestionEdit, admin: true },
  '/admin/materials': { render: admin.adminMaterials, admin: true },
  '/admin/institutions': { render: admin.adminInstitutions, admin: true },
  '/admin/users': { render: admin.adminUsers, admin: true },
  '/admin/reports': { render: admin.adminReports, admin: true },
  '/admin/payments': { render: admin.adminPayments, admin: true },
  '/admin/plans': { render: admin.adminPlans, admin: true },
  '/admin/audit': { render: admin.adminAudit, admin: true },
};

const parseHash = () => {
  const [path, query] = (location.hash.replace(/^#/, '') || '/').split('?');
  return { path: path || '/', query: new URLSearchParams(query || '') };
};

/* ---------- shell ---------- */
const NAV = [
  ['/dashboard', 'Home', 'house'], ['/questions', 'Questions', 'file-text'], ['/practice', 'Practice', 'timer'], ['/materials', 'Materials', 'book-open'],
  ['/saved', 'Saved', 'bookmark'], ['/upload', 'Upload', 'upload'], ['/uploads', 'My uploads', 'files'], ['/plans', 'Plans', 'credit-card'],
];
const TABBAR = ['/dashboard', '/questions', '/upload', '/practice'];
let unread = 0;
let installEvent = null;

const theme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const logo = () => `<a class="brand" href="#/"><span class="mark">${icon('graduation-cap')}</span><span>${esc(APP)}</span></a>`;
const link = (path, [href, label, ic]) => {
  const on = path === href || (href === '/admin' && path.startsWith('/admin'));
  return `<a href="#${href}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
};
const themeBtn = () => `<button class="icon-btn" data-act="theme" aria-label="Switch colour theme">${icon(theme() === 'dark' ? 'sun' : 'moon')}</button>`;

function renderChrome(path) {
  const u = session.token ? session.user : null;
  document.body.classList.toggle('signed-in', !!u);
  const bell = u ? `<a class="icon-btn bell" href="#/notifications" aria-label="Notifications">${icon('bell')}${unread ? `<b>${unread > 9 ? '9+' : unread}</b>` : ''}</a>` : '';
  const install = installEvent ? `<button class="btn sm soft" data-act="install">${icon('download')} Install</button>` : '';
  $('#hdr').innerHTML = u
    ? `${logo()}<span class="spacer"></span>${install}${themeBtn()}${bell}<a class="avatar" href="#/profile" aria-label="Profile">${esc((u.name || '?').trim()[0].toUpperCase())}</a>`
    : `${logo()}<span class="spacer"></span>${themeBtn()}<a class="hide-s" href="#/explore">Explore</a><a href="#/login">Sign in</a><a class="btn sm" href="#/register">Join</a>`;
  const items = u && u.role === 'admin' ? [...NAV, ['/admin', 'Admin', 'shield-check']] : NAV;
  $('#side').innerHTML = u ? items.map((n) => link(path, n)).join('') : '';
  $('#tabbar').innerHTML = u ? NAV.filter((n) => TABBAR.includes(n[0])).map((n) => link(path, n)).join('') + `<button data-act="more">${icon('menu')}<span>More</span></button>` : '';
  $('#more').innerHTML = u ? `<div class="sheet-grid">${[...items.filter((n) => !TABBAR.includes(n[0])), ['/explore', 'Explore', 'compass'], ['/profile', 'Profile', 'user']].map((n) => link(path, n)).join('')}
    <button data-act="logout">${icon('log-out')}<span>Sign out</span></button></div>` : '';
  $('#more').hidden = true;
}

async function refreshUnread() {
  if (!session.token) { unread = 0; return; }
  try {
    const n = (await api('/notifications', { quiet401: true })).unread;
    if (n !== unread) { unread = n; renderChrome(parseHash().path); }
  } catch { /* not important */ }
}

/* ---------- router ---------- */
let navToken = 0;
let pollTimer = 0;

async function route({ quiet = false } = {}) {
  const { path, query } = parseHash();
  const def = ROUTES[path];
  const user = session.user;
  const view = $('#view');
  clearTimeout(pollTimer);
  student.stopTest();
  if (def?.auth || def?.admin) { if (!session.token) { go('/login'); return; } }
  if (def?.guest && session.token) { go('/dashboard'); return; }
  renderChrome(path);
  if (!def) { view.innerHTML = empty('compass', 'Page not found', '', '<a class="btn" href="#/">Go home</a>'); return; }
  if (def.admin && user?.role !== 'admin') { view.innerHTML = empty('ban', 'Administrator access required'); return; }
  const mine = ++navToken;
  const y = window.scrollY;
  if (!quiet) view.innerHTML = loading();
  try {
    const html = await def.render(query);
    if (mine !== navToken) return;
    view.innerHTML = html;
    document.title = `${view.querySelector('h1')?.textContent || APP} · ${APP}`;
    if (def.after) def.after(view);
    await mountPickers(view);
    if (quiet) window.scrollTo(0, y); else { window.scrollTo(0, 0); if (query.get('school') && innerWidth < 900) $('#deptPanel')?.scrollIntoView(); }
    // Live progress for background processing.
    if (view.querySelector('[data-poll]')) pollTimer = setTimeout(poll, 4000);
  } catch (e) {
    if (mine !== navToken) return;
    if (quiet) { pollTimer = setTimeout(poll, 8000); return; }
    view.innerHTML = `<section class="card result">${icon(e.offline ? 'wifi-off' : 'alert-triangle', 'xl')}<h2>${e.offline ? 'You are offline' : 'Something went wrong'}</h2><p class="muted">${esc(e.message)}</p><button class="btn" data-act="reload">Try again</button></section>`;
  }
}
/** Re-render only when the person is not in the middle of typing or choosing. */
function poll() {
  const busyUser = document.hidden || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (busyUser) { pollTimer = setTimeout(poll, 4000); return; }
  route({ quiet: true });
}
bus.refresh = () => route({ quiet: true });

/* ---------- global events ---------- */
const actions = {
  ...student.studentActions,
  ...admin.adminActions,
  reload: () => route(),
  more: () => { $('#more').hidden = !$('#more').hidden; },
  theme: () => {
    const next = theme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.set('studious.theme', next);
    renderChrome(parseHash().path);
  },
  logout: async () => {
    try { await api('/auth/logout', { method: 'POST', quiet401: true }); } catch { /* ignore */ }
    session.clear(); forgetState(); unread = 0; go('/');
  },
  install: async () => {
    if (installEvent) { installEvent.prompt(); await installEvent.userChoice; installEvent = null; renderChrome(parseHash().path); return; }
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    toast(matchMedia('(display-mode: standalone)').matches ? 'The app is already installed.'
      : ios ? 'In Safari, tap Share, then “Add to Home Screen”.' : 'Open your browser menu and choose “Install app” or “Add to Home screen”.');
  },
};
const forms = { ...publicForms, ...student.studentForms, ...admin.adminForms };

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); return; }
  if (e.target.closest('#more a') || (!e.target.closest('#more') && !e.target.closest('#tabbar'))) $('#more').hidden = true;
});

document.addEventListener('submit', (e) => {
  const f = e.target;
  if (f.dataset.filter) { // search / filter bars: state goes into the URL, back to page 1
    e.preventDefault();
    const data = {};
    new FormData(f).forEach((v, k) => { if (!k.startsWith('new_')) data[k] = v; });
    if (f.querySelector('[name="level"][data-keep]')) data.level = data.level || 'all';
    delete data.page;
    if ('dq' in data) delete data.dpage;
    const current = parseHash().query;
    ['limit', 'school', 'dlimit'].forEach((k) => { if (current.get(k) && !(k in data)) data[k] = current.get(k); });
    const all = data.level === 'all'; // "All levels" must stay in the URL, or the student's own level applies
    if (all) delete data.level;
    let search = qs(data);
    if (all) search += (search ? '&' : '?') + 'level=';
    const target = `#${f.dataset.filter}${search}`;
    if (location.hash === target) route({ quiet: true }); else location.hash = target;
    return;
  }
  if (f.dataset.form && forms[f.dataset.form]) {
    e.preventDefault();
    forms[f.dataset.form](f, e.submitter || f.querySelector('button:not([type="button"])'));
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.limit) { // page-size selector
    const { query } = parseHash();
    query.set(t.dataset.limit, t.value);
    query.delete(t.dataset.page);
    go(`${t.dataset.path}?${query}`);
    return;
  }
  if (t.matches('[data-auto]:not([data-picker])')) t.closest('form')?.requestSubmit();
});

/* ---------- PWA ---------- */
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; renderChrome(parseHash().path); });
window.addEventListener('appinstalled', () => { installEvent = null; renderChrome(parseHash().path); });
window.addEventListener('online', () => { $('#offline').hidden = true; if (!student.testRunning()) route({ quiet: true }); });
window.addEventListener('offline', () => { $('#offline').hidden = false; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* http or unsupported */ });

/* ---------- boot ---------- */
// Paystack sends customers back to <site>/?reference=...&trxref=... — hand that to the callback page.
const sp = new URLSearchParams(location.search);
const ref = sp.get('reference') || sp.get('trxref');
if (ref) history.replaceState(null, '', location.pathname + '#/payment/callback?reference=' + encodeURIComponent(ref));

$('#offline').hidden = navigator.onLine;
window.addEventListener('hashchange', () => { route(); refreshUnread(); });
route();
refreshUnread();
setInterval(() => { if (!document.hidden) refreshUnread(); }, 60000);
