import { $, api, qs, esc, head, empty, pager, options, session, LEVELS, APP, go, toast, busy, bus, forgetState } from './shared.js';
import { icon } from './icons.js';
import { academicPicker, mountPickers, pickersValid, forgetAcademicCache } from './picker.js';

export async function pageHome() {
  const feature = (ic, title, text) => `<article class="card feature"><span class="tile">${icon(ic)}</span><h3>${title}</h3><p class="muted">${text}</p></article>`;
  return `
  <section class="hero">
    <div><p class="kicker">${icon('graduation-cap')} Your campus library, online</p>
      <h1>Walk into the exam hall having seen the questions.</h1>
      <p>Past questions and study materials arranged by institution, department, level and course, with explanations and timed practice.</p>
      <div class="btn-row"><a class="btn" href="#/register">Create account ${icon('arrow-right')}</a><a class="btn on-dark" href="#/explore">Explore the library</a></div>
    </div>
    <div class="paper" aria-hidden="true">
      <p class="paper-code">CSC 201 · 2024</p><p><b>1.</b> Which best describes an algorithm?</p>
      <ol><li class="right">${icon('check')} A finite sequence of well-defined steps</li><li>A computer monitor</li><li>A programming language only</li><li>A database table</li></ol>
    </div>
  </section>
  <div class="grid three">
    ${feature('target', 'Made for your course', 'See only what belongs to your institution and department.')}
    ${feature('timer', 'Timed practice', 'Sit objective tests against the clock and see exactly what you missed.')}
    ${feature('cloud-upload', 'Built by students', 'Upload papers and notes. A moderator checks everything before it is published.')}
  </div>`;
}

export async function pageLogin() {
  return `<div class="auth card"><h1>Sign in</h1><p class="muted">Continue your preparation.</p>
  <form data-form="login">
    <label class="field"><span>Email address</span><input type="email" name="email" required autocomplete="email"></label>
    <label class="field"><span>Password</span><input type="password" name="password" required autocomplete="current-password"></label>
    <button class="btn full">${icon('log-in')} Sign in</button></form>
  <p class="auth-note"><a href="#/reset">I have a reset code</a> · <a href="#/register">Create an account</a></p>
  <p class="auth-note muted">Forgot your password? Ask an administrator for a one-time reset code.</p></div>`;
}

export async function pageReset() {
  return `<div class="auth card"><h1>Reset password</h1><p class="muted">Enter the one-time code your administrator gave you.</p>
  <form data-form="reset">
    <label class="field"><span>Email address</span><input type="email" name="email" required></label>
    <label class="field"><span>Reset code</span><input name="code" required autocomplete="one-time-code"></label>
    <label class="field"><span>New password (at least 8 characters)</span><input type="password" name="new_password" required minlength="8" autocomplete="new-password"></label>
    <button class="btn full">Set new password</button></form></div>`;
}

export async function pageRegister() {
  return `<div class="auth card wide"><h1>Create your account</h1><p class="muted">Set up your academic profile so ${esc(APP)} shows you the right resources.</p>
  <form data-form="register">
    <label class="field"><span>Full name</span><input name="name" required autocomplete="name"></label>
    <div class="grid two">
      <label class="field"><span>Email address</span><input type="email" name="email" required autocomplete="email"></label>
      <label class="field"><span>Password (at least 8 characters)</span><input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
    </div>
    ${academicPicker({ allowAdd: true, required: true })}
    <p class="hint">${icon('info')} Start typing to filter. If yours is not listed, type the full name and choose <b>Add</b>.</p>
    <label class="field"><span>Current level</span><select name="level" required>${options(LEVELS, '', 'Choose level')}</select></label>
    <button class="btn full">Create account</button></form>
  <p class="auth-note">Already registered? <a href="#/login">Sign in</a></p></div>`;
}

export async function pageExplore(query) {
  const params = { school_id: query.get('school_id'), department_id: query.get('department_id'), q: query.get('q'), page: query.get('page'), limit: query.get('limit') };
  const res = await api('/catalog' + qs(params));
  const authed = !!session.token;
  return `${head('Explore the library', 'Preview what is available before you sign in.')}
  <form class="card filters" data-filter="/explore">
    <label class="field grow"><span>Search</span><input type="search" name="q" placeholder="Course code or title" value="${esc(query.get('q') || '')}"></label>
    ${academicPicker({ school: query.get('school_id') || '', dept: query.get('department_id') || '', anyLabels: true, auto: true })}
    <button class="btn">${icon('search')} Search</button></form>
  <section class="card">${res.data.length ? res.data.map((i) => `<div class="row-item"><span class="tile">${icon('file-text')}</span>
      <div class="grow"><h3>${esc(i.course_code)} · ${esc(i.title)}</h3><p class="muted">${esc(i.school)} · ${esc(i.department)} · Level ${esc(i.level)} · ${esc(i.exam_year)}</p></div>
      <a class="btn sm soft" href="#/${authed ? 'questions?q=' + encodeURIComponent(i.title) : 'login'}">Open</a></div>`).join('') : empty('search', 'No matching questions yet', 'Try another course code or institution.')}
    ${pager(res, '/explore', query)}</section>`;
}

const signIn = (r) => { session.set(r.token, r.user); forgetState(); go('/dashboard'); bus.refresh(); };

export const publicForms = {
  login: (f, btn) => busy(btn, async () => signIn(await api('/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(f)), quiet401: true }))),
  register: (f, btn) => {
    if (!pickersValid(f)) return;
    busy(btn, async () => { const r = await api('/auth/register', { method: 'POST', body: Object.fromEntries(new FormData(f)) }); forgetAcademicCache(); signIn(r); });
  },
  reset: (f, btn) => busy(btn, async () => {
    const r = await api('/auth/reset', { method: 'POST', body: Object.fromEntries(new FormData(f)), quiet401: true });
    toast(r.message); go('/login');
  }),
};

export const publicAfter = (view) => mountPickers(view);
export { $ };
