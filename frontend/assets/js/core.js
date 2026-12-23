/* Shared helpers: configuration, session, API client and reusable UI pieces. */
import { icon } from './icons.js';

const CFG = window.STUDIOUS_CONFIG || {};
export const API = String(CFG.API_BASE_URL || '').replace(/\/+$/, '');
export const APP = CFG.APP_NAME || 'Studious';
export const CURRENCY = CFG.CURRENCY || 'NGN';
export const LEVELS = ['100', '200', '300', '400', '500', '600', 'Postgraduate'];

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const nl2br = (s) => esc(s).replace(/\n/g, '<br>');
export const money = (n) => (CURRENCY === 'NGN' ? '₦' : CURRENCY + ' ') + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtDate = (d) => { if (!d) return '—'; const t = new Date(String(d).replace(' ', 'T')); return isNaN(t) ? esc(d) : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
export const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
export const options = (list, sel, placeholder) => (placeholder ? `<option value="">${esc(placeholder)}</option>` : '')
  + list.map((v) => { const [val, label] = Array.isArray(v) ? v : [v, v]; return `<option value="${esc(val)}" ${String(val) === String(sel ?? '') ? 'selected' : ''}>${esc(label)}</option>`; }).join('');
export const qs = (obj) => {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? '?' + s : '';
};

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
export { store };

export const session = {
  get token() { return store.get('studious.token') || ''; },
  get user() { try { return JSON.parse(store.get('studious.user') || 'null'); } catch { return null; } },
  set(token, user) { store.set('studious.token', token); store.set('studious.user', JSON.stringify(user)); },
  clear() { ['studious.token', 'studious.user', 'studious.saved'].forEach(store.del); },
};

export function go(path) { location.hash = '#' + path; }
/** Re-renders the current page (set by app.js). */
export const bus = { refresh: () => {} };

export function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'err' ? 'err' : '');
  el.innerHTML = `${icon(type === 'err' ? 'alert-triangle' : 'check-circle-2')}<span>${esc(msg)}</span>`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

function handle(status, data, quiet401) {
  if (status === 401 && session.token && !quiet401) {
    session.clear();
    go('/login');
  }
  if (status < 200 || status >= 300 || !data || data.ok === false) {
    const err = new Error((data && data.error) || `Request failed (${status}).`);
    err.status = status;
    throw err;
  }
  return data;
}

export async function api(path, opts = {}) {
  const headers = { Accept: 'application/json' };
  if (session.token) headers.Authorization = 'Bearer ' + session.token;
  let body;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(API + path, { method: opts.method || 'GET', headers, body }); }
  catch { const e = new Error('Cannot reach the server. Check your connection and try again.'); e.offline = true; throw e; }
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return handle(res.status, data, opts.quiet401);
}

/** Multipart upload with a progress callback (fetch cannot report upload progress). */
export function upload(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', API + path);
    if (session.token) x.setRequestHeader('Authorization', 'Bearer ' + session.token);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => {
      let data = null;
      try { data = JSON.parse(x.responseText); } catch { /* non-JSON */ }
      try { resolve(handle(x.status, data)); } catch (e) { reject(e); }
    };
    x.onerror = () => reject(new Error('The upload was interrupted. Check your connection and try again.'));
    x.send(form);
  });
}

export async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message, 'err'); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
  return undefined;
}

/* ---------- reusable UI ---------- */
export const head = (title, sub = '', actions = '', crumb = '') => `
  <header class="page-head"><div>${crumb ? `<p class="crumb">${crumb}</p>` : ''}<h1>${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>
  ${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;

export const empty = (ic, title, text = '', action = '') => `<div class="empty">${icon(ic, 'xl')}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${action}</div>`;
export const loading = () => `<div class="loading" role="status">${icon('loader-circle', 'xl spin')}<span>Loading…</span></div>`;
export const badge = (text, tone = '') => `<span class="badge ${tone}">${esc(text)}</span>`;
export const published = (on) => badge(on ? 'Published' : 'Draft', on ? 'good' : '');

/** Table that collapses into labelled cards on narrow screens. rows: arrays of HTML cells. */
export const table = (cols, rows) => `<div class="table-wrap"><table class="table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((cell, i) => `<td data-label="${esc(cols[i])}">${cell ? `<div>${cell}</div>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

/**
 * Pager with a page-size selector. State lives in the URL so Back and refresh work.
 * @param res   {page,limit,total,pages}
 * @param path  route, e.g. /admin/users
 * @param query current URLSearchParams
 */
export function pager(res, path, query, pageKey = 'page', limitKey = 'limit') {
  if (!res.total) return '';
  const link = (p) => { const q = new URLSearchParams(query); q.set(pageKey, p); return `#${path}?${q}`; };
  const from = (res.page - 1) * res.limit + 1;
  const to = Math.min(res.total, res.page * res.limit);
  const nums = [...new Set([1, res.page - 1, res.page, res.page + 1, res.pages])].filter((n) => n >= 1 && n <= res.pages);
  let prev = 0;
  const numbers = nums.map((n) => {
    const gap = n - prev > 1 ? '<span class="gap">…</span>' : '';
    prev = n;
    return `${gap}<a class="pg ${n === res.page ? 'on' : ''}" href="${link(n)}" ${n === res.page ? 'aria-current="page"' : ''}>${n}</a>`;
  }).join('');
  const arrow = (p, name, label, off) => (off ? `<span class="pg off">${icon(name)}</span>` : `<a class="pg" href="${link(p)}" aria-label="${label}">${icon(name)}</a>`);
  return `<nav class="pager" aria-label="Pagination">
    <span class="muted">${from}–${to} of ${res.total}</span>
    ${res.pages > 1 ? `<div class="pages">${arrow(res.page - 1, 'chevron-left', 'Previous page', res.page <= 1)}${numbers}${arrow(res.page + 1, 'chevron-right', 'Next page', res.page >= res.pages)}</div>` : '<span></span>'}
    <label class="per">Per page <select data-limit="${limitKey}" data-page="${pageKey}" data-path="${path}">${options([10, 20, 50, 100], res.limit)}</select></label>
  </nav>`;
}

/**
 * Modal form. fields: [{name,label,type,value,options,required,placeholder,help}]
 * Resolves with the entered values, or null if dismissed.
 */
export function ask({ title, text = '', fields = [], confirm = 'Save', danger = false }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    const control = (f) => {
      const req = f.required ? 'required' : '';
      if (f.type === 'textarea') return `<textarea name="${f.name}" ${req} placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`;
      if (f.type === 'select') return `<select name="${f.name}" ${req}>${options(f.options, f.value, f.placeholder)}</select>`;
      return `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${req} placeholder="${esc(f.placeholder || '')}" ${f.type === 'file' ? `accept="${f.accept || ''}"` : ''}>`;
    };
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}
      ${fields.map((f) => `<label class="field"><span>${esc(f.label)}</span>${control(f)}${f.help ? `<small>${esc(f.help)}</small>` : ''}</label>`).join('')}
      <div class="dialog-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : ''}" value="ok">${esc(confirm)}</button></div></form>`;
    document.body.appendChild(d);
    let result = null;
    d.querySelector('[data-close]').onclick = () => d.close();
    d.querySelector('form').onsubmit = () => { result = Object.fromEntries(new FormData(d.querySelector('form'))); };
    d.onclose = () => { d.remove(); resolve(result); };
    d.showModal();
  });
}
