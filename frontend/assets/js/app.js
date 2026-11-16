/* Studious — static frontend (vanilla JS, hash routing). Talks to backend/api.php over fetch. */
(() => {
'use strict';

const CFG = window.STUDIOUS_CONFIG || {};
const API = String(CFG.API_BASE_URL || '').replace(/\/+$/, '');
const APP = CFG.APP_NAME || 'Studious';
const CURRENCY = CFG.CURRENCY || 'NGN';
const LEVELS = ['100', '200', '300', '400', '500', '600', 'Postgraduate'];

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
const money = (n) => (CURRENCY === 'NGN' ? '₦' : CURRENCY + ' ') + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d) => { if (!d) return '—'; const t = new Date(String(d).replace(' ', 'T')); return isNaN(t) ? esc(d) : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
const options = (list, sel, placeholder) => (placeholder ? `<option value="">${esc(placeholder)}</option>` : '') + list.map((v) => `<option ${String(v) === String(sel) ? 'selected' : ''}>${esc(v)}</option>`).join('');
const loading = () => '<div class="loading"><div class="spinner"></div>Loading…</div>';
const empty = (icon, msg) => `<div class="empty"><b>${icon}</b>${esc(msg)}</div>`;

const session = {
  get token() { try { return localStorage.getItem('studious.token') || ''; } catch { return ''; } },
  get user() { try { return JSON.parse(localStorage.getItem('studious.user') || 'null'); } catch { return null; } },
  set(token, user) { try { localStorage.setItem('studious.token', token); localStorage.setItem('studious.user', JSON.stringify(user)); } catch { /* storage blocked */ } },
  clear() { try { localStorage.removeItem('studious.token'); localStorage.removeItem('studious.user'); } catch { /* ignore */ } },
};

function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'err' ? 'err' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

async function api(path, opts = {}) {
  const headers = { Accept: 'application/json' };
  if (session.token) headers.Authorization = 'Bearer ' + session.token;
  let body;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(API + path, { method: opts.method || 'GET', headers, body }); }
  catch { throw new Error('Cannot reach the server. Check your connection and try again.'); }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (res.status === 401 && session.token && !opts.quiet401) {
    session.clear();
    go('/login');
    throw new Error((data && data.error) || 'Please sign in again.');
  }
  if (!res.ok || !data || data.ok === false) {
    throw new Error((data && data.error) || `Request failed (${res.status}).`);
  }
  return data;
}
const qs = (obj) => { const p = new URLSearchParams(); Object.entries(obj).forEach(([k, v]) => { if (v !== undefined && v !== null) p.set(k, v); }); const s = p.toString(); return s ? '?' + s : ''; };

/* ---------- router ---------- */
function go(path) { location.hash = '#' + path; }
function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, query] = h.split('?');
  return { path: path || '/', query: new URLSearchParams(query || '') };
}

const ROUTES = {
  '/': { render: pageHome },
  '/login': { render: pageLogin },
  '/register': { render: pageRegister },
  '/explore': { render: pageExplore },
  '/dashboard': { render: pageDashboard, auth: true },
  '/questions': { render: pageQuestions, auth: true },
  '/materials': { render: pageMaterials, auth: true },
  '/plans': { render: pagePlans, auth: true },
  '/payments': { render: pagePayments, auth: true },
  '/payment/callback': { render: pagePaymentCallback, auth: true },
  '/admin': { render: adminOverview, auth: true, admin: true },
  '/admin/questions': { render: adminQuestions, auth: true, admin: true, after: bindDeptFilters },
  '/admin/materials': { render: adminMaterials, auth: true, admin: true, after: bindDeptFilters },
  '/admin/payments': { render: adminPayments, auth: true, admin: true },
  '/admin/plans': { render: adminPlans, auth: true, admin: true },
  '/admin/institutions': { render: adminInstitutions, auth: true, admin: true },
  '/admin/users': { render: adminUsers, auth: true, admin: true },
};

let navToken = 0;
async function route() {
  const { path, query } = parseHash();
  const def = ROUTES[path];
  const user = session.user;
  renderChrome(path);
  const view = $('#view');
  if (!def) { view.innerHTML = empty('🧭', 'Page not found.') + '<p style="text-align:center"><a class="btn" href="#/">Go home</a></p>'; return; }
  if (def.auth && !session.token) { go('/login'); return; }
  if (def.admin && (!user || user.role !== 'admin')) { view.innerHTML = empty('🚫', 'Administrator access required.'); return; }
  if ((path === '/' || path === '/login' || path === '/register') && session.token) { go('/dashboard'); return; }
  const mine = ++navToken;
  view.innerHTML = loading();
  try {
    const html = await def.render(query);
    if (mine !== navToken) return;
    view.innerHTML = html;
    if (def.after) def.after(query);
    window.scrollTo(0, 0);
  } catch (e) {
    if (mine !== navToken) return;
    view.innerHTML = `<div class="card"><h3>Something went wrong</h3><p class="s">${esc(e.message)}</p><button class="btn sec" data-act="reload">Try again</button></div>`;
  }
}

function renderChrome(path) {
  const u = session.user;
  const link = (href, label) => `<a href="#${href}" class="${path === href ? 'on' : ''}">${label}</a>`;
  $('#hdr').innerHTML = `
    <a class="brand" href="#/"><span class="brand-mark">S</span><span>${esc(APP)}<small>Campus learning library</small></span></a>
    <button id="menuBtn" aria-label="Open menu" data-act="menu">☰</button>
    <div class="header-links" id="hdrLinks">
      ${link('/explore', 'Explore')}
      ${u ? link('/dashboard', 'Dashboard') + (u.role === 'admin' ? link('/admin', 'Admin') : '') + `<button class="linklike" data-act="logout">Sign out</button>`
          : link('/login', 'Sign in') + '<a class="mini-cta" href="#/register">Join</a>'}
    </div>`;
  $('#ftr').innerHTML = `<span>© ${new Date().getFullYear()} ${esc(APP)}</span><span>Learn with confidence.</span>`;
  document.title = APP;
}

/* ---------- public pages ---------- */
async function pageHome() {
  return `
  <section class="hero card">
    <span class="eyebrow">YOUR CAMPUS LIBRARY, ONLINE</span>
    <h2>Past questions.<br><em>Better preparation.</em></h2>
    <p>Find verified past examination questions and study materials organised around your school, department, level and curriculum.</p>
    <div class="hero-actions"><a class="btn" href="#/register">Create account</a><a class="btn sec" href="#/login">Sign in</a></div>
    <div class="hero-stats"><div><b>Past questions</b><small>With answer explanations</small></div><div><b>Study materials</b><small>PDFs, notes and images</small></div></div>
  </section>
  <section class="section-head"><div><span class="eyebrow">HOW IT WORKS</span><h2>Study with direction</h2></div></section>
  <div class="feature-grid">
    <article class="card"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 64 64" enable-background="new 0 0 64 64" xml:space="preserve"><g><circle fill="#F76D57" cx="32" cy="32" r="6"/><path fill="#F9EBB2" d="M32,20c-6.627,0-12,5.373-12,12s5.373,12,12,12s12-5.373,12-12S38.627,20,32,20z M32,40 c-4.418,0-8-3.582-8-8s3.582-8,8-8s8,3.582,8,8S36.418,40,32,40z"/><path fill="#45AAB8" d="M32,14c-9.941,0-18,8.059-18,18s8.059,18,18,18s18-8.059,18-18S41.941,14,32,14z M32,46 c-7.732,0-14-6.268-14-14s6.268-14,14-14s14,6.268,14,14S39.732,46,32,46z"/><path fill="#F9EBB2" d="M32,8C18.745,8,8,18.745,8,32s10.745,24,24,24s24-10.745,24-24S45.255,8,32,8z M32,52 c-11.046,0-20-8.954-20-20s8.954-20,20-20s20,8.954,20,20S43.046,52,32,52z"/><path fill="#45AAB8" d="M32,2C15.432,2,2,15.432,2,32s13.432,30,30,30s30-13.432,30-30S48.568,2,32,2z M32,58 C17.641,58,6,46.359,6,32S17.641,6,32,6s26,11.641,26,26S46.359,58,32,58z"/><path fill="#394240" d="M32,0c-8.477,0-16.178,3.302-21.903,8.683L9,7.586V5c0-0.168-0.051-0.318-0.124-0.457 C8.862,4.48,8.827,4.412,8.747,4.332L4.708,0.293H4.707C4.526,0.111,4.276,0,4,0C3.447,0,3,0.447,3,1v2H1C0.447,3,0,3.447,0,4 c0,0.276,0.112,0.526,0.293,0.707v0.001l3.999,3.998c0.001,0.001,0.001,0.001,0.001,0.001l0.041,0.041 c0.08,0.08,0.147,0.115,0.21,0.129C4.682,8.949,4.833,9,5,9h2.586l1.097,1.097C3.302,15.822,0,23.523,0,32 c0,17.673,14.327,32,32,32s32-14.327,32-32S49.673,0,32,0z M7,7H5.415L3.418,5.004L5,5l0.012-1.574L7,5.414V7z M32,62 C15.432,62,2,48.568,2,32c0-7.924,3.078-15.127,8.097-20.489l2.828,2.828C8.629,18.977,6,25.18,6,32c0,14.359,11.641,26,26,26 s26-11.641,26-26S46.359,6,32,6c-6.82,0-13.023,2.629-17.661,6.925l-2.828-2.828C16.874,5.078,24.075,2,32,2 c16.568,0,30,13.432,30,30S48.568,62,32,62z M17.185,18.599C13.973,22.146,12,26.837,12,32c0,11.046,8.954,20,20,20s20-8.954,20-20 s-8.954-20-20-20c-5.163,0-9.854,1.973-13.401,5.185l-2.846-2.845C20.028,10.404,25.732,8,32,8c13.255,0,24,10.745,24,24 S45.255,56,32,56S8,45.255,8,32c0-6.268,2.405-11.973,6.339-16.246L17.185,18.599z M21.427,22.841C19.298,25.297,18,28.494,18,32 c0,7.732,6.268,14,14,14s14-6.268,14-14s-6.268-14-14-14c-3.506,0-6.703,1.298-9.159,3.427l-2.828-2.828 C23.197,15.748,27.39,14,32,14c9.941,0,18,8.059,18,18s-8.059,18-18,18s-18-8.059-18-18c0-4.61,1.748-8.803,4.599-11.987 L21.427,22.841z M25.686,27.1C24.633,28.455,24,30.151,24,32c0,4.418,3.582,8,8,8s8-3.582,8-8s-3.582-8-8-8 c-1.849,0-3.545,0.633-4.9,1.686l-2.844-2.844C26.347,21.072,29.047,20,32,20c6.627,0,12,5.373,12,12s-5.373,12-12,12 s-12-5.373-12-12c0-2.953,1.072-5.653,2.842-7.744L25.686,27.1z M31.293,32.707c0.391,0.391,1.023,0.391,1.414,0 s0.391-1.023,0-1.414l-4.18-4.18C29.508,26.415,30.704,26,32,26c3.313,0,6,2.687,6,6s-2.687,6-6,6s-6-2.687-6-6 c0-1.295,0.415-2.492,1.113-3.473L31.293,32.707z"/><polygon fill="#B4CCB9" points="7,7 5.415,7 3.418,5.004 5,5 5.012,3.426 7,5.414"/></g></svg></div><h3>Curriculum-aware</h3><p class="s">Browse by institution, department, level, course and curriculum version.</p></article>
    <article class="card"><div class="ic"><svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M24.98 30.009h-23v-25h14.050l2.022-1.948-0.052-0.052h-16.020c-1.105 0-2 0.896-2 2v25c0 1.105 0.895 2 2 2h23c1.105 0 2-0.895 2-2v-14.646l-2 1.909v12.736zM30.445 1.295c-0.902-0.865-1.898-1.304-2.961-1.304-1.663 0-2.876 1.074-3.206 1.403-0.468 0.462-13.724 13.699-13.724 13.699-0.104 0.106-0.18 0.235-0.219 0.38-0.359 1.326-2.159 7.218-2.176 7.277-0.093 0.302-0.010 0.631 0.213 0.851 0.159 0.16 0.373 0.245 0.591 0.245 0.086 0 0.172-0.012 0.257-0.039 0.061-0.020 6.141-1.986 7.141-2.285 0.132-0.039 0.252-0.11 0.351-0.207 0.631-0.623 12.816-12.618 13.802-13.637 1.020-1.052 1.526-2.146 1.507-3.253-0.019-1.094-0.55-2.147-1.575-3.129zM29.076 6.285c-0.556 0.574-4.914 4.88-12.952 12.798l-0.615 0.607c-0.921 0.285-3.128 0.994-4.796 1.532 0.537-1.773 1.181-3.916 1.469-4.929 1.717-1.715 13.075-13.055 13.506-13.48 0.084-0.084 0.851-0.821 1.795-0.821 0.536 0 1.053 0.244 1.577 0.748 0.627 0.602 0.95 1.179 0.959 1.72 0.010 0.556-0.308 1.171-0.943 1.827z"></path></svg></div><h3>Learn the why</h3><p class="s">Questions can include answers, worked solutions and extra notes.</p></article>
    <article class="card"><div class="ic"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 16C2 13.1716 2 11.7574 2.87868 10.8787C3.75736 10 5.17157 10 8 10H16C18.8284 10 20.2426 10 21.1213 10.8787C22 11.7574 22 13.1716 22 16C22 18.8284 22 20.2426 21.1213 21.1213C20.2426 22 18.8284 22 16 22H8C5.17157 22 3.75736 22 2.87868 21.1213C2 20.2426 2 18.8284 2 16Z" stroke="#1C274C" stroke-width="1.5"/><path d="M6 10V8C6 4.68629 8.68629 2 12 2C14.7958 2 17.1449 3.91216 17.811 6.5" stroke="#1C274C" stroke-width="1.5" stroke-linecap="round"/></svg></div><h3>Flexible access</h3><p class="s">Pay securely and unlock everything for the period you choose.</p></article>
  </div>`;
}

async function pageLogin() {
  return `<div class="form-wrap card"><span class="eyebrow">WELCOME BACK</span><h1>Sign in</h1><p class="muted">Continue your preparation.</p>
  <form data-form="login"><label>Email address</label><input type="email" name="email" required autocomplete="email">
  <label>Password</label><input type="password" name="password" required autocomplete="current-password">
  <button class="btn full">Sign in</button></form>
  <p class="auth-note">New here? <a href="#/register">Create an account</a></p></div>`;
}

async function pageRegister() {
  const [s, d] = await Promise.all([api('/schools'), api('/departments')]);
  window.__deps = d.data;
  return `<div class="form-wrap card"><span class="eyebrow">GET STARTED</span><h1>Create your account</h1><p class="muted">Set up your academic profile to find relevant resources.</p>
  <form data-form="register">
    <label>Full name</label><input name="name" required autocomplete="name">
    <label>Email address</label><input type="email" name="email" required autocomplete="email">
    <label>Password (at least 8 characters)</label><input type="password" name="password" required minlength="8" autocomplete="new-password">
    <label>Institution</label><select name="school_id" required><option value="">Choose institution</option>${s.data.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
    <label>Department</label><select name="department_id" required><option value="">Choose department</option>${d.data.map((x) => `<option value="${x.id}" data-school="${x.school_id}">${esc(x.name)}</option>`).join('')}</select>
    <label>Current level</label><select name="level" required>${options(LEVELS, '', 'Choose level')}</select>
    <button class="btn full">Create account</button></form>
  <p class="auth-note">Already registered? <a href="#/login">Sign in</a></p></div>`;
}
ROUTES['/register'].after = bindDeptFilters;

async function pageExplore(query) {
  const school = query.get('school_id') || '';
  const term = query.get('q') || '';
  const [s, c] = await Promise.all([api('/schools'), api('/catalog' + qs({ school_id: school, q: term }))]);
  const authed = !!session.token;
  return `
  <div class="section-head"><div><span class="eyebrow">THE LIBRARY</span><h2>Explore resources</h2><p class="muted">Find questions by course, institution and level.</p></div></div>
  <form class="toolbar" data-form="explore"><input name="q" placeholder="Search course or title…" value="${esc(term)}">
    <select name="school_id"><option value="">All institutions</option>${s.data.map((x) => `<option value="${x.id}" ${String(x.id) === school ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    <button class="btn">Search</button></form>
  <section class="card"><h3>Past question previews</h3>
  ${c.data.length ? c.data.map((i) => `<div class="list-item"><div class="ic"><svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M24.98 30.009h-23v-25h14.050l2.022-1.948-0.052-0.052h-16.020c-1.105 0-2 0.896-2 2v25c0 1.105 0.895 2 2 2h23c1.105 0 2-0.895 2-2v-14.646l-2 1.909v12.736zM30.445 1.295c-0.902-0.865-1.898-1.304-2.961-1.304-1.663 0-2.876 1.074-3.206 1.403-0.468 0.462-13.724 13.699-13.724 13.699-0.104 0.106-0.18 0.235-0.219 0.38-0.359 1.326-2.159 7.218-2.176 7.277-0.093 0.302-0.010 0.631 0.213 0.851 0.159 0.16 0.373 0.245 0.591 0.245 0.086 0 0.172-0.012 0.257-0.039 0.061-0.020 6.141-1.986 7.141-2.285 0.132-0.039 0.252-0.11 0.351-0.207 0.631-0.623 12.816-12.618 13.802-13.637 1.020-1.052 1.526-2.146 1.507-3.253-0.019-1.094-0.55-2.147-1.575-3.129zM29.076 6.285c-0.556 0.574-4.914 4.88-12.952 12.798l-0.615 0.607c-0.921 0.285-3.128 0.994-4.796 1.532 0.537-1.773 1.181-3.916 1.469-4.929 1.717-1.715 13.075-13.055 13.506-13.48 0.084-0.084 0.851-0.821 1.795-0.821 0.536 0 1.053 0.244 1.577 0.748 0.627 0.602 0.95 1.179 0.959 1.72 0.010 0.556-0.308 1.171-0.943 1.827z"></path></svg></div><div class="grow"><h3>${esc(i.course_code)} · ${esc(i.title)}</h3><p>${esc(i.school)} · ${esc(i.department)} · Level ${esc(i.level)} · ${esc(i.exam_year)}</p></div>
    <a class="btn sm" href="#/${authed ? 'questions?q=' + encodeURIComponent(i.title) : 'login'}">Open</a></div>`).join('') : empty('🔎', 'No matching published questions yet.')}
  </section>`;
}

/* ---------- student pages ---------- */
async function pageDashboard() {
  const d = await api('/dashboard');
  session.set(session.token, d.user);
  const u = d.user;
  return `
  <div class="section-head"><div><span class="eyebrow">YOUR STUDY SPACE</span><h2>Hello, ${esc((u.name || '').split(' ')[0])} <svg viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg"><path d="M168,30.99268A8.00009,8.00009,0,0,1,176,23h.00781A60.21143,60.21143,0,0,1,227.9541,53.00439a8.00044,8.00044,0,1,1-13.85742,8A44.16357,44.16357,0,0,0,175.99219,39,8,8,0,0,1,168,30.99268Zm60.99512,139.772A88.01088,88.01088,0,0,1,67.7832,191.98828l-42-72.74609A27.991,27.991,0,0,1,47.77832,77.33807L44.4248,71.5293A28.00473,28.00473,0,0,1,87.44922,36.74976a27.99212,27.99212,0,0,1,48.11328.63549l17.34326,30.04a28.01379,28.01379,0,0,1,47.29834,1.92243l19.999,34.64062A87.41865,87.41865,0,0,1,228.99512,170.76465Zm-22.64746-58.77637-20-34.64062A12.00012,12.00012,0,1,0,165.5625,89.34717l10,17.3208a7.98085,7.98085,0,0,1,.36475.7121c.08007.17706.1455.35723.21191.53735.02393.0647.05322.12756.0752.19281.0747.22082.13574.44385.19043.66772.00634.02771.01611.05469.02294.08252.05323.23029.09327.4618.126.69373.00342.02508.00977.04974.01318.07489.02881.22156.04444.44342.05469.66522.00147.03882.00733.07733.00879.11621.00635.20417-.00049.40753-.00976.61078-.00245.05823,0,.11633-.00391.17456-.0127.19092-.03858.38007-.06494.56922-.00977.06988-.01319.14013-.0249.2099-.0376.227-.08838.45141-.145.67419-.00782.02972-.01172.05994-.01954.0896-.0083.0304-.0205.05914-.0288.08942-.062.22088-.13038.44-.21094.655-.02246.05945-.05127.11567-.07471.17444-.07422.18415-.1499.36774-.2373.54621-.02149.0429-.04688.083-.06885.12548-.09815.19062-.19971.37934-.31348.5622-.01318.02112-.02832.04053-.0415.06152-.12647.19947-.25977.3949-.4043.5835l-.01758.02087q-.22925.29737-.48779.575l-.01611.01586c-.17188.18268-.352.35907-.543.52668-.03125.0274-.06592.051-.09766.07788-.166.1416-.33545.28088-.51562.41009a7.96868,7.96868,0,0,1-.66992.43329,32.00043,32.00043,0,0,0-11.71387,43.71289,7.99959,7.99959,0,1,1-13.85547,8,48.025,48.025,0,0,1,10.9707-60.998L151.707,97.34766l-.00244-.0044L121.707,45.38574a12.00023,12.00023,0,1,0-20.78515,12l25.999,45.03369a8,8,0,0,1-13.85645,8l-26-45.03369-.01562-.02826L79.06543,51.5293A12.00012,12.00012,0,0,0,58.28027,63.52881l15.99707,27.7077.00293.00519,22,38.106A7.95946,7.95946,0,0,1,92.47852,140.706c-.08643.03675-.17334.06806-.26026.10157q-.33105.12771-.66748.22454c-.08935.02564-.17773.05225-.26758.07465a7.93311,7.93311,0,0,1-.84131.16473c-.0249.00342-.0498.00989-.0747.01307a7.94421,7.94421,0,0,1-.93018.05963c-.02539.00024-.05127.00494-.07666.00494-.05273,0-.10449-.00915-.15723-.01019q-.364-.00723-.72412-.04675c-.08593-.00953-.17138-.01832-.25683-.03058a8.05171,8.05171,0,0,1-.85449-.16712c-.01954-.00506-.03956-.00769-.05909-.01288a8.05256,8.05256,0,0,1-.88867-.29571c-.07471-.0293-.14648-.06305-.22021-.09454q-.33106-.14174-.64844-.313c-.07617-.041-.15186-.08075-.22705-.12421a8.0088,8.0088,0,0,1-.76807-.50262l-.01758-.012a8.00346,8.00346,0,0,1-.72412-.62359c-.06006-.05823-.11767-.12-.17627-.1803q-.25928-.26541-.4956-.5578c-.05469-.06781-.11035-.134-.16309-.204a8.01625,8.01625,0,0,1-.55566-.82623l-22-38.10547a11.99994,11.99994,0,0,0-20.78418,12.00049l42,72.7456a72.00015,72.00015,0,0,0,124.708-72ZM85.65234,233.42871a103.08083,103.08083,0,0,1-30.72461-33.438,7.99959,7.99959,0,1,0-13.85546,8,118.949,118.949,0,0,0,35.46289,38.58643,8.00007,8.00007,0,1,0,9.11718-13.14844Z"/></svg></h2><p class="muted">Pick up where your preparation takes you.</p></div></div>
  <div class="stats">
    <div class="card stat"><b>${d.counts.questions}</b><span>Published questions</span></div>
    <div class="card stat"><b>${d.counts.materials}</b><span>Study materials</span></div>
    <div class="card stat"><b>${d.premium ? '✓' : '—'}</b><span>Premium access</span></div>
    <div class="card stat"><b>${esc(u.level || '—')}</b><span>Your level</span></div>
  </div>
  <div class="grid-2">
    <section class="card"><div class="ic"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 21.515 21.515" xml:space="preserve" style="width: 30px;height: 30px;"><g><g><path d="M17.909,15.8c0.146-0.154,0.186-0.389,0.111-0.592c-0.08-0.201-0.263-0.332-0.468-0.332H2.16 c-0.282,0-0.504,0.242-0.504,0.541v5.557c0,0.299,0.222,0.541,0.504,0.541h15.392c0.004,0,0.004,0,0.004,0 c0.279,0,0.507-0.242,0.507-0.541c0-0.133-0.043-0.252-0.114-0.346C17.729,20.237,16.312,17.524,17.909,15.8z M2.352,20.524 v-4.662h14.489c-0.316,0.635-0.434,1.303-0.434,1.945H5.458c-0.203,0-0.361,0.176-0.361,0.389s0.158,0.385,0.361,0.385h11.003 c0.103,0.758,0.336,1.439,0.548,1.943H2.352z"></path><path d="M19.043,11.173H7.643c-0.285,0-0.517-0.232-0.517-0.518s0.231-0.516,0.517-0.516H18.96 c0.027-0.655,0.225-1.319,0.743-1.879c0.148-0.155,0.188-0.388,0.113-0.594c-0.08-0.201-0.264-0.331-0.467-0.331H3.954 c-0.28,0-0.501,0.242-0.501,0.542v5.558c0,0.297,0.222,0.543,0.501,0.543H19.35c0.003,0,0.003,0,0.003,0 c0.281,0,0.506-0.246,0.506-0.543c0-0.135-0.042-0.254-0.116-0.346C19.635,12.893,19.225,12.116,19.043,11.173z"></path><path d="M2.351,6.641h15.396c0.003,0,0.003,0,0.003,0c0.28,0,0.506-0.244,0.506-0.542 c0-0.133-0.043-0.252-0.116-0.345c-0.219-0.391-1.636-3.104-0.039-4.828c0.147-0.155,0.188-0.389,0.112-0.594 C18.134,0.131,17.951,0,17.748,0H2.351C2.071,0,1.85,0.243,1.85,0.542v5.556C1.85,6.397,2.072,6.641,2.351,6.641z M2.546,0.988 h14.49c-0.316,0.634-0.436,1.301-0.436,1.944H5.651c-0.202,0-0.359,0.175-0.359,0.387c0,0.213,0.157,0.388,0.359,0.388h11.003 c0.104,0.755,0.338,1.438,0.55,1.942H2.546V0.988z"></path></g></g></svg></div><h3>Past questions</h3><p class="s">Practice previous exam questions, check answers and read explanations.</p><a class="btn" href="#/questions">Browse questions</a></section>
    <section class="card"><div class="ic"><svg viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M11 3.99995C12.8839 2.91716 14.9355 2.15669 17.07 1.74995C17.551 1.63467 18.0523 1.63283 18.5341 1.74458C19.016 1.85632 19.4652 2.07852 19.8464 2.39375C20.2276 2.70897 20.5303 3.10856 20.7305 3.56086C20.9307 4.01316 21.0229 4.50585 21 4.99995V13.9999C20.9699 15.117 20.5666 16.1917 19.8542 17.0527C19.1419 17.9136 18.1617 18.5112 17.07 18.7499C14.9355 19.1567 12.8839 19.9172 11 20.9999" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.9995 3.99995C9.1156 2.91716 7.06409 2.15669 4.92957 1.74995C4.44856 1.63467 3.94731 1.63283 3.46546 1.74458C2.98362 1.85632 2.53439 2.07852 2.15321 2.39375C1.77203 2.70897 1.46933 3.10856 1.26911 3.56086C1.0689 4.01316 0.976598 4.50585 0.999521 4.99995V13.9999C1.0296 15.117 1.433 16.1917 2.14533 17.0527C2.85767 17.9136 3.83793 18.5112 4.92957 18.7499C7.06409 19.1567 9.1156 19.9172 10.9995 20.9999" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 21V4" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></div><h3>Study materials</h3><p class="s">Find lecture notes, guides, PDFs and other course resources.</p><a class="btn sec" href="#/materials">Browse materials</a></section>
  </div>
  <section class="card"><div class="row"><div class="grow"><h3>Access status</h3>
    <p class="s">${d.premium
      ? (u.role === 'admin' ? 'Administrator accounts have full access.' : `Your ${esc(d.subscription?.plan || 'subscription')} is active until ${fmtDate(d.subscription?.ends_at)}.`)
      : 'Subscribe to unlock full question answers, explanations and downloadable study materials.'}</p></div>
    ${u.role === 'admin' ? '' : `<a class="btn ${d.premium ? 'sec' : ''}" href="#/plans">${d.premium ? 'Extend access' : 'See plans'}</a>`}</div></section>
  ${u.role === 'admin' ? '<section class="card"><h3>Administration</h3><p class="s">Manage institutions, resources, plans and payments.</p><a class="btn" href="#/admin">Open admin panel</a></section>' : ''}`;
}

async function pageQuestions(query) {
  const u = session.user || {};
  const level = query.has('level') ? query.get('level') : (u.role === 'admin' ? '' : u.level || '');
  const term = query.get('q') || '';
  const course = query.get('course') || '';
  const page = Math.max(1, parseInt(query.get('page') || '1', 10));
  const r = await api('/questions' + qs({ q: term, course, level, page }));
  const pages = Math.max(1, Math.ceil(r.total / r.limit));
  const pageLink = (p) => `#/questions${qs({ q: term, course, level, page: p })}`;
  return `
  <div class="section-head"><div><span class="eyebrow">PRACTICE &amp; UNDERSTAND</span><h2>Past questions</h2><p class="muted">${level ? 'Level ' + esc(level) : 'All levels'} · ${r.total} found</p></div></div>
  <form class="toolbar" data-form="questions"><input name="q" placeholder="Search question or title" value="${esc(term)}"><input name="course" placeholder="Course code e.g. CSC201" value="${esc(course)}">
    <select name="level">${options(LEVELS, level, 'All levels')}</select><button class="btn">Filter</button></form>
  ${r.premium ? '' : `<div class="card"><div class="row"><div class="ic"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 16C2 13.1716 2 11.7574 2.87868 10.8787C3.75736 10 5.17157 10 8 10H16C18.8284 10 20.2426 10 21.1213 10.8787C22 11.7574 22 13.1716 22 16C22 18.8284 22 20.2426 21.1213 21.1213C20.2426 22 18.8284 22 16 22H8C5.17157 22 3.75736 22 2.87868 21.1213C2 20.2426 2 18.8284 2 16Z" stroke="#1C274C" stroke-width="1.5"/><path d="M6 10V8C6 4.68629 8.68629 2 12 2C15.3137 2 18 4.68629 18 8V10" stroke="#1C274C" stroke-width="1.5" stroke-linecap="round"/></svg></div><div class="grow"><h3>Unlock full explanations</h3><p class="s">Question previews are free, but answers, notes and full practice need an active subscription.</p></div><a class="btn" href="#/plans">Subscribe</a></div></div>`}
  <section class="card">${r.data.length ? r.data.map((q, i) => `
    <article class="question">
      <span class="pill">${esc(q.course_code)}</span> <span class="pill">${esc(q.exam_year)}</span>
      <h3>${(page - 1) * r.limit + i + 1}. ${esc(q.title)}</h3>
      <p class="s">${esc(q.school)} · ${esc(q.department)} · Level ${esc(q.level)} · ${esc(q.curriculum_version)}</p>
      <p>${nl2br(q.question_text)}</p>
      ${q.image_url ? `<img class="file-preview" src="${esc(q.image_url)}" alt="Question illustration" loading="lazy">` : ''}
      ${q.options ? Object.entries(q.options).map(([k, v]) => `<div class="option"><b>${esc(k)}.</b> ${esc(v)}</div>`).join('') : ''}
      ${r.premium
        ? `<button class="btn sec sm" data-act="reveal" data-target="ans${q.id}">Show answer &amp; notes</button>
           <div class="answer-box" id="ans${q.id}" hidden><h4>Correct answer</h4><p>${nl2br(q.correct_answer || 'Not supplied')}</p><h4>Explanation / additional notes</h4><p>${nl2br(q.explanation || 'No additional notes supplied.')}</p></div>`
        : '<p class="s">🔒 Answer and explanation available with a subscription.</p>'}
    </article>`).join('') : empty('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 21.515 21.515" xml:space="preserve" style="width: 30px;height: 30px;"><g><g><path d="M17.909,15.8c0.146-0.154,0.186-0.389,0.111-0.592c-0.08-0.201-0.263-0.332-0.468-0.332H2.16 c-0.282,0-0.504,0.242-0.504,0.541v5.557c0,0.299,0.222,0.541,0.504,0.541h15.392c0.004,0,0.004,0,0.004,0 c0.279,0,0.507-0.242,0.507-0.541c0-0.133-0.043-0.252-0.114-0.346C17.729,20.237,16.312,17.524,17.909,15.8z M2.352,20.524 v-4.662h14.489c-0.316,0.635-0.434,1.303-0.434,1.945H5.458c-0.203,0-0.361,0.176-0.361,0.389s0.158,0.385,0.361,0.385h11.003 c0.103,0.758,0.336,1.439,0.548,1.943H2.352z"></path><path d="M19.043,11.173H7.643c-0.285,0-0.517-0.232-0.517-0.518s0.231-0.516,0.517-0.516H18.96 c0.027-0.655,0.225-1.319,0.743-1.879c0.148-0.155,0.188-0.388,0.113-0.594c-0.08-0.201-0.264-0.331-0.467-0.331H3.954 c-0.28,0-0.501,0.242-0.501,0.542v5.558c0,0.297,0.222,0.543,0.501,0.543H19.35c0.003,0,0.003,0,0.003,0 c0.281,0,0.506-0.246,0.506-0.543c0-0.135-0.042-0.254-0.116-0.346C19.635,12.893,19.225,12.116,19.043,11.173z"></path><path d="M2.351,6.641h15.396c0.003,0,0.003,0,0.003,0c0.28,0,0.506-0.244,0.506-0.542 c0-0.133-0.043-0.252-0.116-0.345c-0.219-0.391-1.636-3.104-0.039-4.828c0.147-0.155,0.188-0.389,0.112-0.594 C18.134,0.131,17.951,0,17.748,0H2.351C2.071,0,1.85,0.243,1.85,0.542v5.556C1.85,6.397,2.072,6.641,2.351,6.641z M2.546,0.988 h14.49c-0.316,0.634-0.436,1.301-0.436,1.944H5.651c-0.202,0-0.359,0.175-0.359,0.387c0,0.213,0.157,0.388,0.359,0.388h11.003 c0.104,0.755,0.338,1.438,0.55,1.942H2.546V0.988z"></path></g></g></svg>', 'No questions found for these filters.')}</section>
  ${pages > 1 ? `<div class="pager">${page > 1 ? `<a class="btn sec sm" href="${pageLink(page - 1)}">← Prev</a>` : ''}<span class="s">Page ${page} of ${pages}</span>${page < pages ? `<a class="btn sec sm" href="${pageLink(page + 1)}">Next →</a>` : ''}</div>` : ''}`;
}

async function pageMaterials() {
  const r = await api('/materials');
  return `
  <div class="section-head"><div><span class="eyebrow">READ, REVIEW, REVISE</span><h2>Study materials</h2><p class="muted">Lecture notes, summaries, guides and course resources.</p></div></div>
  ${r.premium ? '' : `<div class="card"><div class="row"><div class="ic"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 16C2 13.1716 2 11.7574 2.87868 10.8787C3.75736 10 5.17157 10 8 10H16C18.8284 10 20.2426 10 21.1213 10.8787C22 11.7574 22 13.1716 22 16C22 18.8284 22 20.2426 21.1213 21.1213C20.2426 22 18.8284 22 16 22H8C5.17157 22 3.75736 22 2.87868 21.1213C2 20.2426 2 18.8284 2 16Z" stroke="#1C274C" stroke-width="1.5"/><path d="M6 10V8C6 4.68629 8.68629 2 12 2C15.3137 2 18 4.68629 18 8V10" stroke="#1C274C" stroke-width="1.5" stroke-linecap="round"/></svg></div><div class="grow"><h3>Premium resource library</h3><p class="s">Subscribe to download or open full study materials.</p></div><a class="btn" href="#/plans">See plans</a></div></div>`}
  <section class="card">${r.data.length ? r.data.map((m) => `
    <div class="list-item"><div class="ic"><svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g stroke="none" stroke-width="1" fill="none" fill-rule="evenodd"><g transform="translate(-310.000000, -101.000000)" fill="#000000"><path d="M334,111 L318,111 C317.447,111 317,110.553 317,110 C317,109.448 317.447,109 318,109 L334,109 C334.553,109 335,109.448 335,110 C335,110.553 334.553,111 334,111 L334,111 Z M334,117 L318,117 C317.447,117 317,116.553 317,116 C317,115.448 317.447,115 318,115 L334,115 C334.553,115 335,115.448 335,116 C335,116.553 334.553,117 334,117 L334,117 Z M334,123 L318,123 C317.447,123 317,122.553 317,122 C317,121.448 317.447,121 318,121 L334,121 C334.553,121 335,121.448 335,122 C335,122.553 334.553,123 334,123 L334,123 Z M338,101 L314,101 C311.806,101 310,102.969 310,105.165 L310,129.023 C310,131.22 311.779,133 313.974,133 L337.817,133 C340.012,133 342,131.196 342,129 L342,105 C342,102.804 340.194,101 338,101 L338,101 Z"></path></g></g></svg></div><div class="grow"><h3>${esc(m.title)}</h3>
      <p>${esc(m.course_code)} · ${esc(m.department)} · ${esc(m.file_type)} · ${(m.file_size / 1048576).toFixed(1)} MB</p><p>${esc(m.description)}</p></div>
      ${m.download_url ? `<a class="btn sm" href="${esc(m.download_url)}" target="_blank" rel="noopener">Open</a>` : '<span class="pill">Locked</span>'}</div>`).join('') : empty('<svg viewBox="0 0 22 22" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M11 3.99995C12.8839 2.91716 14.9355 2.15669 17.07 1.74995C17.551 1.63467 18.0523 1.63283 18.5341 1.74458C19.016 1.85632 19.4652 2.07852 19.8464 2.39375C20.2276 2.70897 20.5303 3.10856 20.7305 3.56086C20.9307 4.01316 21.0229 4.50585 21 4.99995V13.9999C20.9699 15.117 20.5666 16.1917 19.8542 17.0527C19.1419 17.9136 18.1617 18.5112 17.07 18.7499C14.9355 19.1567 12.8839 19.9172 11 20.9999" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.9995 3.99995C9.1156 2.91716 7.06409 2.15669 4.92957 1.74995C4.44856 1.63467 3.94731 1.63283 3.46546 1.74458C2.98362 1.85632 2.53439 2.07852 2.15321 2.39375C1.77203 2.70897 1.46933 3.10856 1.26911 3.56086C1.0689 4.01316 0.976598 4.50585 0.999521 4.99995V13.9999C1.0296 15.117 1.433 16.1917 2.14533 17.0527C2.85767 17.9136 3.83793 18.5112 4.92957 18.7499C7.06409 19.1567 9.1156 19.9172 10.9995 20.9999" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 21V4" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>', 'No materials published for your institution yet.')}</section>`;
}

async function pagePlans() {
  const r = await api('/plans');
  const u = session.user || {};
  return `
  <div class="section-head"><div><span class="eyebrow">SIMPLE, FLEXIBLE ACCESS</span><h2>Choose your plan</h2><p class="muted">Pay once — card, bank transfer, USSD or bank. Access starts the moment payment is confirmed.</p></div></div>
  ${u.role === 'admin' ? '<p class="flash">Administrator accounts already have full access.</p>' : ''}
  <div class="feature-grid">${r.data.map((p) => `
    <article class="card"><div class="ic"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M9.60966 5.86016C8.24522 6.40538 7.563 6.67798 7.48069 7.24324C7.39837 7.80849 7.97047 8.29204 9.11468 9.25915L9.4107 9.50935C9.73584 9.78417 9.89842 9.92158 9.99161 10.1089C10.0848 10.2962 10.0981 10.5121 10.1246 10.9441L10.1488 11.3373C10.2421 12.8574 10.2888 13.6174 10.7828 13.8794C11.2768 14.1414 11.8909 13.7319 13.1191 12.9129L13.4368 12.701C13.7858 12.4683 13.9603 12.3519 14.1599 12.32C14.3595 12.288 14.5616 12.344 14.9657 12.456L15.3336 12.558C16.7558 12.9522 17.4669 13.1493 17.8545 12.746C18.2421 12.3427 18.0495 11.6061 17.6644 10.1328M17.999 7.83522C18.7845 6.55883 19.1773 5.92063 18.9229 5.40935C18.6685 4.89806 17.9354 4.85229 16.4691 4.76076L16.0898 4.73708C15.6731 4.71107 15.4648 4.69807 15.2839 4.60208C15.1029 4.5061 14.9698 4.338 14.7037 4.00181L14.4614 3.69574C13.5247 2.51266 13.0564 1.92112 12.5115 2.00845C11.9667 2.09577 11.7062 2.80412 11.1851 4.22083" stroke="#1C274C" stroke-width="1.5" stroke-linecap="round"/><path d="M7.44645 7.24121C5.11144 8.94915 3.32371 12.2158 4.24844 18.0004C5.06701 15.5892 7.53446 13.6579 10.2908 12.7283" stroke="#1C274C" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.2808 16C10.2808 16 10.9135 17.3908 11.6935 17.8692C12.4735 18.3475 14 18.2808 14 18.2808C14 18.2808 12.6092 18.9135 12.1308 19.6935C11.6525 20.4735 11.7192 22 11.7192 22C11.7192 22 11.0865 20.6092 10.3065 20.1308C9.52652 19.6525 8 19.7192 8 19.7192C8 19.7192 9.39082 19.0865 9.86916 18.3065C10.3475 17.5265 10.2808 16 10.2808 16Z" stroke="#1C274C" stroke-linejoin="round"/><path d="M18.4795 15C18.4795 15 18.0577 15.9272 17.5377 16.2461C17.0177 16.565 16 16.5205 16 16.5205C16 16.5205 16.9272 16.9423 17.2461 17.4623C17.565 17.9823 17.5205 19 17.5205 19C17.5205 19 17.9423 18.0728 18.4623 17.7539C18.9823 17.435 20 17.4795 20 17.4795C20 17.4795 19.0728 17.0577 18.7539 16.5377C18.435 16.0177 18.4795 15 18.4795 15Z" stroke="#1C274C" stroke-linejoin="round"/></svg></div><h3>${esc(p.name)}</h3><div class="price">${money(p.price)}</div>
      <p class="s">${p.duration_days} days of access</p><p>${esc(p.description)}</p>
      <button class="btn full" data-act="pay" data-plan="${p.id}" ${u.role === 'admin' ? 'disabled' : ''}>Pay</button></article>`).join('')}</div>
  <section class="card"><h3>Secure checkout</h3><p class="s">Payments are processed externally. We never see or store your card details, and access is only granted after the payment is verified. Buying again while subscribed adds time to your current plan.</p></section>`;
}

async function pagePayments() {
  const r = await api('/payments');
  return `
  <div class="section-head"><div><span class="eyebrow">ACCOUNT</span><h2>Payments</h2></div><a class="btn" href="#/plans">View plans</a></div>
  <section class="card">${r.data.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Reference</th><th>Plan</th><th>Amount</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>
    ${r.data.map((p) => `<tr><td>${esc(p.reference)}</td><td>${esc(p.plan_name)}</td><td>${money(p.amount)}</td><td><span class="pill ${esc(p.status)}">${esc(p.status)}</span></td><td>${fmtDate(p.created_at)}</td>
      <td>${p.status === 'pending' ? `<button class="btn sm sec" data-act="verify" data-ref="${esc(p.reference)}">Check status</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : empty('<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M14.85 3.95078V7.75078H13.35V3.95078C13.35 3.68078 13.11 3.55078 12.95 3.55078C12.9 3.55078 12.85 3.56078 12.8 3.58078L4.87 6.57078C4.34 6.77078 4 7.27078 4 7.84078V8.51078C3.09 9.19078 2.5 10.2808 2.5 11.5108V7.84078C2.5 6.65078 3.23 5.59078 4.34 5.17078L12.28 2.17078C12.5 2.09078 12.73 2.05078 12.95 2.05078C13.95 2.05078 14.85 2.86078 14.85 3.95078Z" fill="#292D32"/><path d="M21.5007 14.5V15.5C21.5007 15.77 21.2907 15.99 21.0107 16H19.5507C19.0207 16 18.5407 15.61 18.5007 15.09C18.4707 14.78 18.5907 14.49 18.7907 14.29C18.9707 14.1 19.2207 14 19.4907 14H21.0007C21.2907 14.01 21.5007 14.23 21.5007 14.5Z" fill="#292D32"/><path d="M5 15C4.06 15 3.19 15.33 2.5 15.88C1.58 16.61 1 17.74 1 19C1 19.75 1.21 20.46 1.58 21.06C2.27 22.22 3.54 23 5 23C6.01 23 6.93 22.63 7.63 22C7.94 21.74 8.21 21.42 8.42 21.06C8.79 20.46 9 19.75 9 19C9 16.79 7.21 15 5 15ZM3.42 18.46C3.13 18.17 3.13 17.69 3.42 17.4C3.72 17.11 4.19 17.11 4.49 17.4L5.01 17.93L5.51 17.42C5.81 17.13 6.28 17.13 6.58 17.42C6.87 17.72 6.87 18.19 6.58 18.49L6.07 18.99L6.6 19.51C6.89 19.81 6.89 20.28 6.6 20.58C6.45 20.72 6.26 20.79 6.07 20.79C5.88 20.79 5.69 20.72 5.54 20.58L5.01 20.05L4.46 20.6C4.31 20.75 4.12 20.82 3.93 20.82C3.74 20.82 3.55 20.75 3.4 20.6C3.11 20.31 3.11 19.83 3.4 19.54L3.95 18.99L3.42 18.46Z" fill="#292D32"/><path d="M19.48 12.95H20.5C21.05 12.95 21.5 12.5 21.5 11.95V11.51C21.5 9.44 19.81 7.75 17.74 7.75H6.26C5.41 7.75 4.63 8.03 4 8.51C3.09 9.19 2.5 10.28 2.5 11.51V13.29C2.5 13.67 2.9 13.91 3.26 13.79C3.82 13.6 4.41 13.5 5 13.5C8.03 13.5 10.5 15.97 10.5 19C10.5 19.72 10.31 20.51 10.01 21.21C9.85 21.57 10.1 22 10.49 22H17.74C19.81 22 21.5 20.31 21.5 18.24V18.05C21.5 17.5 21.05 17.05 20.5 17.05H19.63C18.67 17.05 17.75 16.46 17.5 15.53C17.3 14.77 17.54 14.03 18.04 13.55C18.41 13.17 18.92 12.95 19.48 12.95ZM14 12.75H9C8.59 12.75 8.25 12.41 8.25 12C8.25 11.59 8.59 11.25 9 11.25H14C14.41 11.25 14.75 11.59 14.75 12C14.75 12.41 14.41 12.75 14 12.75Z" fill="#292D32"/></svg>', 'No payments yet.')}</section>
  <section class="card"><h3>Paid but no access?</h3><p class="s">Press “Check status” next to the payment — we confirm it directly with third-party. If it still doesn't show, contact support with your payment reference.</p></section>`;
}

async function pagePaymentCallback(query) {
  const ref = query.get('reference') || query.get('trxref');
  if (!ref) return empty('<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M30.555 25.219l-12.519-21.436c-1.044-1.044-2.738-1.044-3.782 0l-12.52 21.436c-1.044 1.043-1.044 2.736 0 3.781h28.82c1.046-1.045 1.046-2.738 0.001-3.781zM14.992 11.478c0-0.829 0.672-1.5 1.5-1.5s1.5 0.671 1.5 1.5v7c0 0.828-0.672 1.5-1.5 1.5s-1.5-0.672-1.5-1.5v-7zM16.501 24.986c-0.828 0-1.5-0.67-1.5-1.5 0-0.828 0.672-1.5 1.5-1.5s1.5 0.672 1.5 1.5c0 0.83-0.672 1.5-1.5 1.5z"></path></svg>', 'Missing payment reference.');
  const r = await api('/payments/verify' + qs({ reference: ref }));
  const p = r.payment;
  const icon = p.status === 'success' ? '<span style="color:var(--ok)">✓</span>' : p.status === 'pending' ? '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 198.951 198.951" xml:space="preserve"><path d="M170.79,23.97c2.762,0,5-2.238,5-5V5c0-2.762-2.238-5-5-5H28.162c-2.762,0-5,2.238-5,5v13.97c0,2.762,2.238,5,5,5h14.245 l43.44,75.24L42.1,174.98H28.162c-2.762,0-5,2.238-5,5v13.971c0,2.762,2.238,5,5,5H170.79c2.762,0,5-2.238,5-5V179.98 c0-2.762-2.238-5-5-5h-15.091l-43.747-75.77l43.441-75.24H170.79z M93.899,105.262v28.522H77.432L93.899,105.262z M120.367,133.784 h-16.468v-28.522L120.367,133.784z M115.685,72.745H82.114L53.953,23.97h89.893L115.685,72.745z"/></svg>' : '<svg viewBox="0 0 22 22" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g stroke="none" stroke-width="1" fill="none" fill-rule="evenodd"><g id="ui-gambling-website-lined-icnos-casinoshunter" transform="translate(-869.000000, -159.000000)" fill="#252528" fill-rule="nonzero"><g id="square-filled" transform="translate(50.000000, 120.000000)"><path d="M820.716328,39.2890737 L830,48.573 L839.283672,39.2890737 C839.644156,38.9285898 840.211387,38.9008602 840.603678,39.2058851 L840.710926,39.3021143 C841.101451,39.6926386 841.101451,40.3258036 840.710926,40.7163279 L831.427,50 L840.710926,59.2836721 C841.07141,59.6441561 841.09914,60.2113872 840.794115,60.6036784 L840.697886,60.7109263 C840.307361,61.1014506 839.674196,61.1014506 839.283672,60.7109263 L830,51.427 L820.716328,60.7109263 C820.355844,61.0714102 819.788613,61.0991398 819.396322,60.7941149 L819.289074,60.6978857 C818.898549,60.3073614 818.898549,59.6741964 819.289074,59.2836721 L828.573,50 L819.289074,40.7163279 C818.92859,40.3558439 818.90086,39.7886128 819.205885,39.3963216 L819.302114,39.2890737 C819.692639,38.8985494 820.325804,38.8985494 820.716328,39.2890737 Z M819.996181,40.0092211 L829.987233,50 L819.996181,59.9907789 L820.009221,60.0038195 L830,50.0127671 L839.990779,60.0038195 L840.003819,59.9907789 L830.012767,50 L840.003819,40.0092211 L839.990779,39.9961805 L830,49.9872329 L820.009221,39.9961805 L819.996181,40.0092211 Z"></path></g></g></g></svg>';
  const title = p.status === 'success' ? 'Payment confirmed' : p.status === 'pending' ? 'Payment not completed yet' : 'Payment failed';
  return `<div class="card result"><div class="big">${icon}</div><h2>${title}</h2><p class="s">${esc(p.message || '')}</p>
    <p class="s">Reference: ${esc(ref)}</p>
    <p><a class="btn" href="#/${p.status === 'success' ? 'dashboard' : 'plans'}">${p.status === 'success' ? 'Go to dashboard' : 'Back to plans'}</a> <a class="btn sec" href="#/payments">My payments</a></p></div>`;
}

/* ---------- admin pages ---------- */
function adminNav(active) {
  const items = [['/admin', 'Overview'], ['/admin/questions', 'Questions'], ['/admin/materials', 'Materials'], ['/admin/payments', 'Payments'], ['/admin/plans', 'Plans'], ['/admin/institutions', 'Institutions'], ['/admin/users', 'Users']];
  return `<nav class="admin-nav">${items.map(([h, l]) => `<a href="#${h}" class="${h === active ? 'on' : ''}">${l}</a>`).join('')}</nav>`;
}
const schoolOptions = (schools) => schools.filter((s) => s.is_active).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
const deptOptions = (depts) => depts.filter((d) => d.is_active).map((d) => `<option value="${d.id}" data-school="${d.school_id}">${esc(d.name)}</option>`).join('');
const toggleBtn = (kind, id) => `<button class="btn sm sec" data-act="toggle" data-kind="${kind}" data-id="${id}">Toggle</button>`;

async function adminOverview() {
  const o = await api('/admin/overview');
  const stat = (n, l) => `<div class="card stat"><b>${n}</b><span>${l}</span></div>`;
  return `<div class="section-head"><div><span class="eyebrow">LIBRARY CONTROL CENTRE</span><h2>Administration</h2><p class="muted">Manage content, plans and payments.</p></div></div>${adminNav('/admin')}
  <div class="stats">${stat(o.students, 'Students')}${stat(o.questions, 'Questions')}${stat(o.materials, 'Materials')}${stat(o.active_subscriptions, 'Active subscriptions')}</div>
  <div class="stats">${stat(money(o.revenue), 'Revenue')}${stat(o.payments, 'Payments')}${stat(o.pending, 'Pending payments')}</div>
  <div class="card"><h3>Needs attention</h3><p>${o.pending} pending payment(s). Pending payments are confirmed automatically by the third-party webhook; you can also re-check them manually.</p><a class="btn" href="#/admin/payments">Review payments</a></div>
  <div class="card"><h3>CSV question import</h3><p class="s">Bulk-add questions from the Questions section using the sample template.</p><a class="btn sec" href="#/admin/questions">Manage question bank</a></div>`;
}

async function adminQuestions() {
  const [t, q] = await Promise.all([api('/admin/taxonomy'), api('/admin/questions')]);
  return `<div class="section-head"><div><span class="eyebrow">CONTENT MANAGEMENT</span><h2>Past questions</h2></div></div>${adminNav('/admin/questions')}
  <div class="grid-2"><section class="card"><h3>Add a question</h3>
  <form data-form="admin-question">
    <label>Institution</label><select name="school_id" required>${schoolOptions(t.schools)}</select>
    <label>Department</label><select name="department_id" required>${deptOptions(t.departments)}</select>
    <div class="grid-2"><div><label>Level</label><select name="level">${options(LEVELS)}</select></div><div><label>Exam year</label><input type="number" name="exam_year" min="1950" max="2100" value="${new Date().getFullYear()}" required></div></div>
    <label>Curriculum version</label><input name="curriculum_version" placeholder="e.g. 2024/2025 curriculum" required>
    <label>Course code</label><input name="course_code" placeholder="CSC201" required>
    <label>Question title / topic</label><input name="title" required>
    <label>Question text</label><textarea name="question_text" required></textarea>
    <label>Options JSON (optional)</label><textarea name="options_json" placeholder='{"A":"First option","B":"Second option"}'></textarea>
    <label>Correct answer</label><textarea name="correct_answer"></textarea>
    <label>Explanation / additional notes</label><textarea name="explanation"></textarea>
    <label>Question image (optional, max 20 MB)</label><input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif">
    <label class="checkrow"><input type="checkbox" name="is_published" value="1" checked> Publish immediately</label>
    <button class="btn full">Save question</button></form></section>
  <section class="card"><h3>Import questions from CSV</h3>
    <p class="s">Columns: school (name) or school_id, department (name) or department_id, level, curriculum_version, course_code, title, exam_year, question_text, options_json, correct_answer, explanation. Save as UTF-8. Up to 2,000 rows.</p>
    <p><a href="assets/samples/sample-questions.csv" download>Download CSV template</a></p>
    <form data-form="admin-import"><label>CSV file</label><input type="file" name="csv" accept=".csv,text/csv" required>
    <label class="checkrow"><input type="checkbox" name="publish_import" value="1"> Publish imported rows immediately</label><button class="btn full">Import CSV</button></form></section></div>
  <section class="card"><h3>Recent questions</h3><div class="table-wrap"><table class="table"><thead><tr><th>Course</th><th>Title</th><th>Institution / department</th><th>Level</th><th>Curriculum</th><th>Status</th><th></th></tr></thead><tbody>
  ${q.data.map((x) => `<tr><td>${esc(x.course_code)}</td><td>${esc(x.title)}</td><td>${esc(x.school)} / ${esc(x.department)}</td><td>${esc(x.level)}</td><td>${esc(x.curriculum_version)}</td><td><span class="pill ${x.is_published ? 'success' : 'draft'}">${x.is_published ? 'Published' : 'Draft'}</span></td><td>${toggleBtn('questions', x.id)}</td></tr>`).join('')}
  </tbody></table></div></section>`;
}

async function adminMaterials() {
  const [t, m] = await Promise.all([api('/admin/taxonomy'), api('/admin/materials')]);
  return `<div class="section-head"><div><span class="eyebrow">RESOURCE MANAGEMENT</span><h2>Study materials</h2></div></div>${adminNav('/admin/materials')}
  <div class="grid-2"><section class="card"><h3>Upload a resource</h3>
  <form data-form="admin-material">
    <label>Institution</label><select name="school_id" required>${schoolOptions(t.schools)}</select>
    <label>Department</label><select name="department_id" required>${deptOptions(t.departments)}</select>
    <label>Level</label><select name="level">${options([...LEVELS, 'All levels'])}</select>
    <label>Curriculum version</label><input name="curriculum_version" required placeholder="2024/2025 curriculum">
    <label>Course code</label><input name="course_code" required><label>Title</label><input name="title" required>
    <label>Description</label><textarea name="description"></textarea>
    <label>File (PDF, DOC/DOCX, TXT or image; max 20 MB)</label><input type="file" name="material" required accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp">
    <label class="checkrow"><input type="checkbox" name="is_published" value="1" checked> Publish immediately</label>
    <button class="btn full">Upload material</button></form></section>
  <section class="card"><h3>File storage</h3><p class="s">With Google Drive credentials configured on the server, files are stored privately in Drive. Without them (local XAMPP) files are saved in <code>backend/uploads</code>. Students open files through short-lived signed links, only while their subscription is active.</p></section></div>
  <section class="card"><h3>Recent materials</h3><div class="table-wrap"><table class="table"><thead><tr><th>Title</th><th>Course</th><th>Institution / department</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody>
  ${m.data.map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.course_code)}</td><td>${esc(x.school)} / ${esc(x.department)}</td><td>${esc(x.file_type)}</td><td><span class="pill ${x.is_published ? 'success' : 'draft'}">${x.is_published ? 'Published' : 'Draft'}</span></td><td>${toggleBtn('materials', x.id)}</td></tr>`).join('')}
  </tbody></table></div></section>`;
}

async function adminPayments() {
  const r = await api('/admin/payments');
  return `<div class="section-head"><div><span class="eyebrow">BILLING</span><h2>Payments</h2></div></div>${adminNav('/admin/payments')}
  <section class="card"><p class="s">Payments are confirmed automatically. “Re-check” asks third-party for the latest status of a pending payment.</p>
  <div class="table-wrap"><table class="table"><thead><tr><th>Student</th><th>Plan</th><th>Amount</th><th>Reference</th><th>Channel</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>
  ${r.data.map((p) => `<tr><td>${esc(p.user_name)}<br><small>${esc(p.email)}</small></td><td>${esc(p.plan_name)}</td><td>${money(p.amount)}</td><td>${esc(p.reference)}</td><td>${esc(p.channel || '—')}</td>
    <td><span class="pill ${esc(p.status)}">${esc(p.status)}</span></td><td>${fmtDate(p.created_at)}</td>
    <td>${p.status === 'pending' ? `<button class="btn sm" data-act="admin-verify" data-id="${p.id}">Re-check</button>` : ''}</td></tr>`).join('')}
  </tbody></table></div></section>`;
}

async function adminPlans() {
  const r = await api('/admin/plans');
  return `<div class="section-head"><div><span class="eyebrow">SUBSCRIPTION SETUP</span><h2>Plans</h2></div></div>${adminNav('/admin/plans')}
  <div class="grid-2"><section class="card"><h3>Create plan</h3><form data-form="admin-plan">
    <label>Name</label><input name="name" required placeholder="Monthly access"><label>Description</label><textarea name="description"></textarea>
    <label>Price (${esc(CURRENCY)})</label><input type="number" min="1" step="0.01" name="price" required>
    <label>Duration in days</label><input type="number" min="1" name="duration_days" value="30" required>
    <label class="checkrow"><input type="checkbox" name="is_active" value="1" checked> Active</label><button class="btn full">Create plan</button></form></section>
  <section class="card"><h3>Available plans</h3>${r.data.map((p) => `<div class="list-item"><div class="grow"><h3>${esc(p.name)} · ${money(p.price)}</h3><p>${p.duration_days} days · ${p.is_active ? 'Active' : 'Inactive'}</p></div>${toggleBtn('plans', p.id)}</div>`).join('')}</section></div>`;
}

async function adminInstitutions() {
  const t = await api('/admin/taxonomy');
  return `<div class="section-head"><div><span class="eyebrow">ACADEMIC TAXONOMY</span><h2>Institutions &amp; departments</h2></div></div>${adminNav('/admin/institutions')}
  <div class="grid-2"><section class="card"><h3>Add institution</h3><form data-form="admin-school"><label>Institution name</label><input name="name" required><label>Short name</label><input name="short_name" placeholder="e.g. UNILAG"><button class="btn full">Add institution</button></form>
  <hr class="divider"><h3>Institutions</h3>${t.schools.map((s) => `<div class="list-item"><div class="grow"><h3>${esc(s.name)} <small>(${esc(s.short_name)})</small></h3><p>${s.is_active ? 'Active' : 'Inactive'}</p></div>${toggleBtn('schools', s.id)}</div>`).join('')}</section>
  <section class="card"><h3>Add department</h3><form data-form="admin-department"><label>Institution</label><select name="school_id" required>${schoolOptions(t.schools)}</select><label>Department name</label><input name="name" required><button class="btn full">Add department</button></form>
  <hr class="divider"><h3>Departments</h3>${t.departments.map((d) => `<div class="list-item"><div class="grow"><h3>${esc(d.name)}</h3><p>${esc(d.school)} · ${d.is_active ? 'Active' : 'Inactive'}</p></div>${toggleBtn('departments', d.id)}</div>`).join('')}</section></div>`;
}

async function adminUsers() {
  const r = await api('/admin/users');
  const me = session.user || {};
  return `<div class="section-head"><div><span class="eyebrow">ACCOUNT MANAGEMENT</span><h2>Users</h2></div></div>${adminNav('/admin/users')}
  <section class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Institution / department</th><th>Level</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>
  ${r.data.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.school || '—')} / ${esc(u.department || '—')}</td><td>${esc(u.level || '—')}</td><td>${esc(u.role)}</td><td>${u.is_active ? 'Active' : 'Disabled'}</td><td>${u.id !== me.id ? toggleBtn('users', u.id) : ''}</td></tr>`).join('')}
  </tbody></table></div></section>`;
}

/* ---------- department <-> institution select filtering ---------- */
function bindDeptFilters() {
  $$('form').forEach((f) => {
    const school = f.querySelector('select[name="school_id"]');
    const dept = f.querySelector('select[name="department_id"]');
    if (!school || !dept) return;
    const apply = () => {
      let firstVisible = null;
      [...dept.options].forEach((o) => {
        if (!o.dataset.school) return;
        o.hidden = o.disabled = school.value !== '' && o.dataset.school !== school.value;
        if (!o.hidden && !firstVisible) firstVisible = o;
      });
      const cur = dept.options[dept.selectedIndex];
      if (!cur || cur.hidden) dept.value = firstVisible ? firstVisible.value : '';
    };
    school.addEventListener('change', apply);
    apply();
  });
}

/* ---------- actions & forms ---------- */
async function busy(btn, fn) {
  if (btn) { btn.disabled = true; }
  try { return await fn(); }
  catch (e) { toast(e.message, 'err'); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
}

const actions = {
  reload: () => route(),
  menu: () => $('#hdrLinks').classList.toggle('open'),
  reveal: (el) => { const box = document.getElementById(el.dataset.target); if (box) box.hidden = !box.hidden; },
  logout: async () => { try { await api('/auth/logout', { method: 'POST', quiet401: true }); } catch { /* ignore */ } session.clear(); go('/'); route(); },
  pay: (el) => busy(el, async () => {
    const r = await api('/payments/initialize', { method: 'POST', body: { plan_id: Number(el.dataset.plan) } });
    window.location.href = r.authorization_url;
  }),
  verify: (el) => busy(el, async () => {
    const r = await api('/payments/verify' + qs({ reference: el.dataset.ref }));
    toast(r.payment.message || r.payment.status, r.payment.status === 'failed' ? 'err' : 'ok');
    route();
  }),
  'admin-verify': (el) => busy(el, async () => {
    const r = await api(`/admin/payments/${el.dataset.id}/verify`, { method: 'POST' });
    toast(r.payment.message || r.payment.status, r.payment.status === 'failed' ? 'err' : 'ok');
    route();
  }),
  toggle: (el) => busy(el, async () => {
    const r = await api(`/admin/${el.dataset.kind}/${el.dataset.id}/toggle`, { method: 'POST' });
    toast(r.message || 'Updated.');
    route();
  }),
};

const forms = {
  login: (f) => busy(f.querySelector('button'), async () => {
    const r = await api('/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(f)), quiet401: true });
    session.set(r.token, r.user); go('/dashboard'); route();
  }),
  register: (f) => busy(f.querySelector('button'), async () => {
    const r = await api('/auth/register', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
    session.set(r.token, r.user); go('/dashboard'); route();
  }),
  explore: (f) => { const d = Object.fromEntries(new FormData(f)); go('/explore' + qs({ q: d.q || undefined, school_id: d.school_id || undefined })); },
  questions: (f) => { const d = Object.fromEntries(new FormData(f)); go('/questions' + qs({ q: d.q || undefined, course: d.course || undefined, level: d.level })); },
  'admin-question': (f) => adminPost(f, '/admin/questions'),
  'admin-import': (f) => adminPost(f, '/admin/questions/import', (r) => { if (r.skipped && r.skipped.length) alert('Some rows were skipped:\n\n' + r.skipped.join('\n')); }),
  'admin-material': (f) => adminPost(f, '/admin/materials'),
  'admin-plan': (f) => adminPost(f, '/admin/plans', null, true),
  'admin-school': (f) => adminPost(f, '/admin/schools', null, true),
  'admin-department': (f) => adminPost(f, '/admin/departments', null, true),
};

function adminPost(f, path, then, asJson = false) {
  return busy(f.querySelector('button'), async () => {
    const fd = new FormData(f);
    const r = asJson ? await api(path, { method: 'POST', body: Object.fromEntries(fd) }) : await api(path, { method: 'POST', form: fd });
    toast(r.message || 'Saved.');
    if (then) then(r);
    route();
  });
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el); return; }
  const links = $('#hdrLinks');
  if (links && e.target.closest('#hdrLinks a')) links.classList.remove('open');
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (f && forms[f.dataset.form]) { e.preventDefault(); forms[f.dataset.form](f); }
});

/* ---------- boot ---------- */
// Paystack sends customers back to  <site>/?reference=...&trxref=...  — hand that to the callback page.
(function handlePaystackReturn() {
  const sp = new URLSearchParams(location.search);
  const ref = sp.get('reference') || sp.get('trxref');
  if (ref) history.replaceState(null, '', location.pathname + '#/payment/callback?reference=' + encodeURIComponent(ref));
})();

window.addEventListener('hashchange', route);
route();
})();
