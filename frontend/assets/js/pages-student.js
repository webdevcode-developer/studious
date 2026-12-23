import { $, $$, api, upload, qs, esc, nl2br, money, fmtDate, fmtSize, head, empty, badge, table, pager, options, ask, session, store, LEVELS, go, toast, busy, bus } from './shared.js';
import { icon } from './icons.js';
import { academicPicker, pickersValid, forgetAcademicCache } from './picker.js';

const pick = (query, keys) => Object.fromEntries(keys.map((k) => [k, query.get(k)]));

/* ---------- dashboard ---------- */
export async function pageDashboard() {
  const [d, c] = await Promise.all([api('/dashboard'), api('/courses')]);
  session.set(session.token, d.user);
  const u = d.user;
  const stat = (ic, n, l, href) => `<a class="card stat" href="#${href}"><span class="tile">${icon(ic)}</span><b>${n}</b><span>${l}</span></a>`;
  return `${head(`Welcome, ${esc((u.name || '').split(' ')[0])}`, u.role === 'admin' ? 'Administrator account' : `${esc(d.department)} · ${esc(d.school)} · Level ${esc(u.level)}`,
    `<a class="btn" href="#/practice">${icon('timer')} Start practice</a><a class="btn soft" href="#/upload">${icon('upload')} Share a paper</a>`)}
  <div class="grid four">
    ${stat('file-text', d.counts.questions, 'Past questions', '/questions')}
    ${stat('book-open', d.counts.materials, 'Study materials', '/materials')}
    ${stat('bookmark', d.counts.bookmarks, 'Saved questions', '/saved')}
    ${stat('target', d.counts.average === null ? '—' : d.counts.average + '%', 'Practice average', '/practice')}
  </div>
  <section class="card banner ${d.premium ? 'good' : ''}"><span class="tile">${icon(d.premium ? 'badge-check' : 'lock')}</span>
    <div class="grow"><h3>${d.premium ? 'Full access is active' : 'Unlock answers and downloads'}</h3>
    <p class="muted">${d.premium ? (u.role === 'admin' ? 'Administrators have full access.' : `${esc(d.subscription?.plan || 'Subscription')} runs until ${fmtDate(d.subscription?.ends_at)}.`) : 'Subscribe to see explanations, take practice tests and open study materials.'}</p></div>
    ${u.role === 'admin' ? '' : `<a class="btn ${d.premium ? 'soft' : ''}" href="#/plans">${d.premium ? 'Extend' : 'See plans'}</a>`}</section>
  <section class="card"><h2>Your courses</h2>${c.data.length ? `<div class="course-grid">${c.data.slice(0, 12).map((x) => `<a class="course" href="#/questions?course=${encodeURIComponent(x.course_code)}"><b>${esc(x.course_code)}</b><span>${x.questions} question${x.questions === 1 ? '' : 's'}</span></a>`).join('')}</div>`
    : empty('library', 'Nothing here yet', 'Be the first to share a past paper for your department.', '<a class="btn" href="#/upload">Upload a paper</a>')}</section>`;
}

/* ---------- questions ---------- */
function questionCard(q, premium, number) {
  return `<article class="card question" data-q="${q.id}">
    <div class="q-top">${badge(q.course_code, 'accent')}${badge(q.exam_year)}<span class="muted">Level ${esc(q.level)}</span>
      <span class="spacer"></span>
      <button class="icon-btn ${q.bookmarked ? 'on' : ''}" data-act="bookmark" data-id="${q.id}" aria-label="Save question" aria-pressed="${q.bookmarked}">${icon(q.bookmarked ? 'bookmark-check' : 'bookmark')}</button>
      <button class="icon-btn" data-act="report" data-id="${q.id}" aria-label="Report a problem">${icon('flag')}</button></div>
    <h3>${number}. ${esc(q.title)}</h3>
    <p class="q-text">${nl2br(q.question_text)}</p>
    ${q.image_url ? `<img class="q-img" src="${esc(q.image_url)}" alt="Question illustration" loading="lazy">` : ''}
    ${q.options ? `<ul class="opts">${Object.entries(q.options).map(([k, v]) => `<li><b>${esc(k)}</b><span>${esc(v)}</span></li>`).join('')}</ul>` : ''}
    ${premium ? `<button class="btn soft sm" data-act="reveal" data-target="ans${q.id}">${icon('eye')} Show answer</button>
      <div class="answer" id="ans${q.id}" hidden>${q.ai_answer ? `<p class="ai-note">${icon('sparkles')} Answer suggested by AI and approved by a moderator. Check it against your course notes.</p>` : ''}
        <h4>Answer</h4><p>${nl2br(q.correct_answer || 'Not supplied')}</p><h4>Explanation</h4><p>${nl2br(q.explanation || 'No additional notes.')}</p></div>`
    : `<p class="muted locked">${icon('lock')} Answer and explanation come with a subscription.</p>`}
  </article>`;
}

async function questionList(query, path, saved) {
  const params = { ...pick(query, ['q', 'course', 'page', 'limit', 'year', 'school_id', 'department_id']), saved: saved ? 1 : null };
  const u = session.user || {};
  const level = query.has('level') ? query.get('level') : (u.role === 'admin' || saved || query.has('course') || query.has('q') ? '' : u.level);
  let r;
  let offline = false;
  try {
    r = await api('/questions' + qs(params) + (qs(params) ? '&' : '?') + 'level=' + encodeURIComponent(level || ''));
    if (saved && r.page === 1) store.set('studious.saved', JSON.stringify(r));
  } catch (e) {
    const cached = saved && e.offline ? store.get('studious.saved') : null;
    if (!cached) throw e;
    r = JSON.parse(cached);
    offline = true;
  }
  return { r, level, offline };
}

export async function pageQuestions(query) {
  const [{ r, level }, courses] = await Promise.all([questionList(query, '/questions', false), api('/courses')]);
  const u = session.user || {};
  return `${head('Past questions', `${r.total} found`, `<a class="btn soft" href="#/practice">${icon('timer')} Practice mode</a>`)}
  <form class="card filters" data-filter="/questions">
    <label class="field grow"><span>Search</span><input type="search" name="q" placeholder="Words in the question or title" value="${esc(query.get('q') || '')}"></label>
    <label class="field"><span>Course</span><select name="course" data-auto>${options(courses.data.map((c) => c.course_code), query.get('course'), 'All courses')}</select></label>
    <label class="field"><span>Level</span><select name="level" data-auto data-keep>${options(LEVELS, level, 'All levels')}</select></label>
    ${u.role === 'admin' ? academicPicker({ school: query.get('school_id') || '', dept: query.get('department_id') || '', anyLabels: true, auto: true }) : ''}
    <button class="btn">${icon('search')} Search</button></form>
  ${r.premium ? '' : `<section class="card banner"><span class="tile">${icon('lock')}</span><div class="grow"><h3>Previews are free</h3><p class="muted">Subscribe for answers, explanations and practice tests.</p></div><a class="btn" href="#/plans">Subscribe</a></section>`}
  ${r.data.length ? r.data.map((q, i) => questionCard(q, r.premium, (r.page - 1) * r.limit + i + 1)).join('') : empty('file-text', 'No questions match', 'Clear the filters or try another course.')}
  ${pager(r, '/questions', query)}`;
}

export async function pageSaved(query) {
  const { r, offline } = await questionList(query, '/saved', true);
  return `${head('Saved questions', offline ? 'You are offline. Showing your last saved copy.' : `${r.total} saved`)}
  ${r.data.length ? r.data.map((q, i) => questionCard(q, r.premium, (r.page - 1) * r.limit + i + 1)).join('') : empty('bookmark', 'No saved questions', 'Tap the bookmark on any question to keep it here.', '<a class="btn" href="#/questions">Browse questions</a>')}
  ${offline ? '' : pager(r, '/saved', query)}`;
}

/* ---------- materials ---------- */
export async function pageMaterials(query) {
  const r = await api('/materials' + qs(pick(query, ['q', 'level', 'page', 'limit', 'school_id', 'department_id'])));
  const u = session.user || {};
  return `${head('Study materials', 'Lecture notes, summaries and guides.', `<a class="btn soft" href="#/upload?kind=material">${icon('upload')} Share material</a>`)}
  <form class="card filters" data-filter="/materials">
    <label class="field grow"><span>Search</span><input type="search" name="q" placeholder="Title or course code" value="${esc(query.get('q') || '')}"></label>
    <label class="field"><span>Level</span><select name="level" data-auto>${options(LEVELS, query.get('level'), 'All levels')}</select></label>
    ${u.role === 'admin' ? academicPicker({ school: query.get('school_id') || '', dept: query.get('department_id') || '', anyLabels: true, auto: true }) : ''}
    <button class="btn">${icon('search')} Search</button></form>
  ${r.premium ? '' : `<section class="card banner"><span class="tile">${icon('lock')}</span><div class="grow"><h3>Premium resource library</h3><p class="muted">Subscribe to open and download materials.</p></div><a class="btn" href="#/plans">See plans</a></div></section>`}
  <section class="card">${r.data.length ? r.data.map((m) => `<div class="row-item"><span class="tile">${icon('book-open')}</span>
      <div class="grow"><h3>${esc(m.title)}</h3><p class="muted">${esc(m.course_code)} · ${esc(m.department)} · ${esc(m.file_type)} · ${fmtSize(m.file_size)}</p><p>${esc(m.description)}</p></div>
      ${m.download_url ? `<a class="btn sm" href="${esc(m.download_url)}" target="_blank" rel="noopener">${icon('external-link')} Open</a>` : badge('Locked')}</div>`).join('') : empty('book-open', 'No materials yet', 'Share your lecture notes to get the shelf started.')}
    ${pager(r, '/materials', query)}</section>`;
}

/* ---------- practice ---------- */
let test = null; // { attempt_id, questions, answers, index, ends, timer }

export const testRunning = () => !!test;
export function stopTest() {
  if (test) clearInterval(test.timer);
  test = null;
  document.body.classList.remove('testing');
}

export async function pagePractice(query) {
  stopTest();
  const [c, h] = await Promise.all([api('/courses'), api('/practice' + qs(pick(query, ['page', 'limit'])))]);
  const objective = c.data.filter((x) => x.objective > 0);
  return `${head('Practice mode', 'Timed objective tests, marked instantly.')}
  <div class="grid two top"><section class="card"><h2>New test</h2>
    <form data-form="practice">
      <label class="field"><span>Course</span><select name="course">${options(objective.map((x) => [x.course_code, `${x.course_code} (${x.objective})`]), query.get('course'), 'All my courses')}</select></label>
      <div class="grid two"><label class="field"><span>Questions</span><select name="count">${options([5, 10, 20, 40, 60], 10)}</select></label>
      <label class="field"><span>Minutes</span><select name="minutes">${options([5, 10, 20, 30, 60], 10)}</select></label></div>
      <button class="btn full" ${objective.length ? '' : 'disabled'}>${icon('timer')} Start test</button>
      ${objective.length ? '' : '<p class="muted">No objective questions are available for your courses yet.</p>'}
    </form></section>
  <section class="card"><h2>Recent results</h2>${h.data.length ? h.data.map((a) => `<div class="row-item"><div class="grow"><h3>${esc(a.course_code || 'Mixed courses')}</h3><p class="muted">${fmtDate(a.submitted_at)}</p></div>${badge(`${a.score}/${a.total}`, a.score * 2 >= a.total ? 'good' : 'bad')}</div>`).join('') : empty('history', 'No tests yet')}
    ${pager(h, '/practice', query)}</section></div>`;
}

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function drawTest() {
  const q = test.questions[test.index];
  const left = Math.max(0, Math.round((test.ends - Date.now()) / 1000));
  $('#view').innerHTML = `<div class="test">
    <div class="test-bar card"><b>Question ${test.index + 1} of ${test.questions.length}</b><span class="timer" id="timer">${icon('clock')} <span>${clock(left)}</span></span><span class="btn-row tight"><button class="btn sm ghost" data-act="quit-test">Quit</button><button class="btn sm" data-act="finish-test">Submit</button></span></div>
    <section class="card question">${badge(q.course_code, 'accent')}<p class="q-text big">${nl2br(q.question_text)}</p>
      ${q.image_url ? `<img class="q-img" src="${esc(q.image_url)}" alt="Question illustration">` : ''}
      <div class="choices" role="radiogroup">${Object.entries(q.options).map(([k, v]) => `<button role="radio" aria-checked="${test.answers[q.id] === k}" class="choice ${test.answers[q.id] === k ? 'on' : ''}" data-act="choose" data-key="${esc(k)}"><b>${esc(k)}</b><span>${esc(v)}</span></button>`).join('')}</div>
      <div class="test-nav"><button class="btn soft" data-act="test-go" data-n="${test.index - 1}" ${test.index ? '' : 'disabled'}>${icon('arrow-left')} Previous</button>
      <button class="btn soft" data-act="test-go" data-n="${test.index + 1}" ${test.index < test.questions.length - 1 ? '' : 'disabled'}>Next ${icon('arrow-right')}</button></div></section>
    <div class="dots">${test.questions.map((x, n) => `<button class="${test.answers[x.id] ? 'done' : ''} ${n === test.index ? 'on' : ''}" data-act="test-go" data-n="${n}" aria-label="Question ${n + 1}">${n + 1}</button>`).join('')}</div></div>`;
}

async function submitTest() {
  const t = test;
  if (!t || t.sending) return;
  t.sending = true;
  try {
    const r = await api(`/practice/${t.attempt_id}/submit`, { method: 'POST', body: { answers: t.answers } });
    stopTest();
    const pct = r.total ? Math.round((r.score / r.total) * 100) : 0;
    $('#view').innerHTML = `<section class="card result">${icon(pct >= 50 ? 'check-circle-2' : 'target', 'xl')}<h1>${r.score} / ${r.total}</h1><p class="muted">${pct}% ${pct >= 70 ? 'Excellent work.' : pct >= 50 ? 'Good. Review what you missed.' : 'Keep going. Read the explanations below.'}</p>
      <a class="btn" href="#/practice?done=${Date.now()}">New test</a></section>
      ${r.review.map((q, i) => `<section class="card question"><h3>${icon(q.is_correct ? 'check-circle-2' : 'x-circle', q.is_correct ? 'good' : 'bad')} Question ${i + 1}</h3><p class="q-text">${nl2br(q.question_text)}</p>
        <ul class="opts">${Object.entries(q.options).map(([k, v]) => `<li class="${k === q.correct ? 'right' : k === q.given ? 'wrong' : ''}"><b>${esc(k)}</b><span>${esc(v)}${k === q.given ? ' <em>(your answer)</em>' : ''}</span></li>`).join('')}</ul>
        ${q.ai_answer ? `<p class="ai-note">${icon('sparkles')} Answer suggested by AI and approved by a moderator.</p>` : ''}${q.explanation ? `<div class="answer"><p>${nl2br(q.explanation)}</p></div>` : ''}</section>`).join('')}`;
    window.scrollTo(0, 0);
  } catch (e) {
    t.sending = false;
    toast(e.message, 'err');
    if (e.status === 409 || e.status === 410) { stopTest(); bus.refresh(); }
  }
}

/* ---------- upload ---------- */
export async function pageUpload(query) {
  const u = session.user || {};
  const kind = query.get('kind') === 'material' ? 'material' : 'question';
  return `${head('Share a resource', 'Upload it and carry on. The assistant reads it in the background and a moderator approves it before anyone sees it.')}
  <form class="card narrow" data-form="upload">
    <div class="segmented" role="radiogroup" aria-label="Type">
      <label><input type="radio" name="kind" value="question" ${kind === 'question' ? 'checked' : ''}><span>${icon('file-text')} Past question paper</span></label>
      <label><input type="radio" name="kind" value="material" ${kind === 'material' ? 'checked' : ''}><span>${icon('book-open')} Study material</span></label></div>
    <label class="drop" data-drop>${icon('cloud-upload', 'xl')}<b>Choose files or drop them here</b><span class="muted">PDF, DOCX, TXT or photos. Up to 8 pages for a paper, 1 file for material. 20 MB in total.</span>
      <input type="file" name="files" multiple accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"></label>
    <ul class="file-list" id="fileList"></ul>
    ${academicPicker({ school: u.school_id || '', dept: u.department_id || '', required: true })}
    <div class="grid two">
      <label class="field"><span>Level</span><select name="level" required>${options(LEVELS, u.level, 'Choose level')}</select></label>
      <label class="field"><span>Course code (optional)</span><input name="course_code" placeholder="e.g. CSC201" maxlength="40"></label>
      <label class="field"><span>Exam year (optional)</span><input type="number" name="exam_year" min="1950" max="2100"></label>
      <label class="field"><span>Curriculum version (optional)</span><input name="curriculum_version" placeholder="e.g. 2024/2025"></label></div>
    <label class="field"><span>Title or note (optional)</span><input name="title" maxlength="240"></label>
    <label class="check"><input type="checkbox" name="rights" value="1" required> I am allowed to share this, and it contains no private information about anyone.</label>
    <div class="progress" id="upProgress" hidden><i style="width:0"></i></div>
    <button class="btn full">${icon('upload')} Upload</button></form>`;
}

/** Shrinks phone photos before upload to save mobile data. */
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 900 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

function mountUpload(view) {
  const zone = view.querySelector('[data-drop]');
  if (!zone) return;
  const input = zone.querySelector('input');
  const show = () => { $('#fileList').innerHTML = [...input.files].map((f) => `<li>${icon('paperclip')} <span class="grow">${esc(f.name)}</span><small>${fmtSize(f.size)}</small></li>`).join(''); };
  input.addEventListener('change', show);
  ['dragover', 'dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => {
    e.preventDefault();
    zone.classList.toggle('over', ev === 'dragover');
    if (ev === 'drop' && e.dataTransfer.files.length) { input.files = e.dataTransfer.files; show(); }
  }));
}

const STATUS = { queued: ['Waiting', ''], processing: ['Processing', 'accent'], review: ['Awaiting approval', 'warn'], approved: ['Published', 'good'], rejected: ['Not accepted', 'bad'], failed: ['Failed', 'bad'] };
export const statusBadge = (s) => badge(...(STATUS[s] || [s, '']));

export async function pageUploads(query) {
  const r = await api('/submissions' + qs(pick(query, ['page', 'limit'])));
  const working = r.data.some((x) => ['queued', 'processing'].includes(x.status));
  return `${head('My uploads', 'You can leave this page at any time. Processing continues without you.', `<a class="btn" href="#/upload">${icon('upload')} New upload</a>`)}
  <section class="card" ${working ? 'data-poll' : ''}>${r.data.length ? r.data.map((s) => `<div class="row-item top"><span class="tile">${icon(s.kind === 'question' ? 'file-text' : 'book-open')}</span>
    <div class="grow"><h3>${esc(s.course_code || s.title || (s.kind === 'question' ? 'Past question paper' : 'Study material'))}</h3>
      <p class="muted">${esc(s.department)} · Level ${esc(s.level)} · ${fmtDate(s.created_at)}</p>
      <p>${statusBadge(s.status)} <span class="muted">${esc(s.stage)}</span></p>
      ${['queued', 'processing'].includes(s.status) ? `<div class="progress" role="progressbar" aria-valuenow="${s.progress}"><i style="width:${Math.max(4, s.progress)}%"></i></div>` : ''}
      ${s.status === 'failed' ? `<p class="bad-text">${esc(s.error)}</p>` : ''}${s.review_note ? `<p class="muted">Moderator: ${esc(s.review_note)}</p>` : ''}</div>
    ${['queued', 'failed'].includes(s.status) ? `<button class="icon-btn" data-act="withdraw" data-id="${s.id}" aria-label="Withdraw upload">${icon('trash-2')}</button>` : ''}</div>`).join('')
    : empty('cloud-upload', 'Nothing uploaded yet', 'Share a past paper and help your coursemates.', '<a class="btn" href="#/upload">Upload</a>')}
    ${pager(r, '/uploads', query)}</section>`;
}

/* ---------- plans & payments ---------- */
export async function pagePlans() {
  const r = await api('/plans');
  const u = session.user || {};
  return `${head('Choose your plan', 'Pay once with Paystack by card, transfer, USSD or bank. Access starts as soon as payment is confirmed.', '<a class="btn soft" href="#/payments">My payments</a>')}
  ${u.role === 'admin' ? '<p class="card">Administrator accounts already have full access.</p>' : ''}
  <div class="grid three">${r.data.map((p) => `<article class="card plan"><h3>${esc(p.name)}</h3><div class="price">${money(p.price)}</div><p class="muted">${p.duration_days} days of access</p><p>${esc(p.description)}</p>
    <button class="btn full" data-act="pay" data-plan="${p.id}" ${u.role === 'admin' ? 'disabled' : ''}>${icon('credit-card')} Pay</button></article>`).join('')}</div>
  <p class="hint">${icon('shield-check')} We never see your card details. Access is granted only after Paystack confirms the payment. Buying again adds time to your current plan.</p>`;
}

export async function pagePayments(query) {
  const r = await api('/payments' + qs(pick(query, ['page', 'limit'])));
  return `${head('Payments', '', '<a class="btn" href="#/plans">View plans</a>')}
  <section class="card">${r.data.length ? table(['Reference', 'Plan', 'Amount', 'Status', 'Date', ''], r.data.map((p) => [esc(p.reference), esc(p.plan_name), money(p.amount),
    badge(p.status, p.status === 'success' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'), fmtDate(p.created_at),
    p.status === 'pending' ? `<button class="btn sm soft" data-act="verify" data-ref="${esc(p.reference)}">Check status</button>` : ''])) : empty('credit-card', 'No payments yet')}
    ${pager(r, '/payments', query)}</section>
  <p class="hint">${icon('info')} Paid but no access? Press “Check status”. If it still does not show, contact support with the reference.</p>`;
}

export async function pagePaymentCallback(query) {
  const ref = query.get('reference') || query.get('trxref');
  if (!ref) return empty('alert-triangle', 'Missing payment reference');
  const p = (await api('/payments/verify' + qs({ reference: ref }))).payment;
  const [ic, title] = p.status === 'success' ? ['check-circle-2', 'Payment confirmed'] : p.status === 'pending' ? ['clock', 'Payment not completed yet'] : ['x-circle', 'Payment failed'];
  return `<section class="card result">${icon(ic, 'xl')}<h1>${title}</h1><p class="muted">${esc(p.message || '')}</p><p class="muted">Reference: ${esc(ref)}</p>
    <div class="btn-row center"><a class="btn" href="#/${p.status === 'success' ? 'dashboard' : 'plans'}">${p.status === 'success' ? 'Go to dashboard' : 'Back to plans'}</a><a class="btn soft" href="#/payments">My payments</a></div></section>`;
}

/* ---------- profile ---------- */
export async function pageProfile() {
  const u = session.user || {};
  return `${head('Profile', esc(u.email))}
  <div class="grid two top"><form class="card" data-form="profile"><h2>Your details</h2>
    <label class="field"><span>Full name</span><input name="name" value="${esc(u.name)}" required></label>
    ${u.role === 'admin' ? '' : `${academicPicker({ school: u.school_id || '', dept: u.department_id || '', allowAdd: true, required: true })}
    <label class="field"><span>Current level</span><select name="level" required>${options(LEVELS, u.level, 'Choose level')}</select></label>`}
    <button class="btn">Save changes</button></form>
  <div><form class="card" data-form="password"><h2>Change password</h2>
    <label class="field"><span>Current password</span><input type="password" name="current_password" required autocomplete="current-password"></label>
    <label class="field"><span>New password</span><input type="password" name="new_password" minlength="8" required autocomplete="new-password"></label>
    <button class="btn soft">${icon('key-round')} Change password</button></form>
  <section class="card"><h2>Install the app</h2><p class="muted">Add it to your home screen or desktop for quick, full-screen access.</p><button class="btn soft" data-act="install">${icon('smartphone')} Install</button></section>
  <button class="btn ghost full" data-act="logout">${icon('log-out')} Sign out</button></div></div>`;
}

export async function pageNotifications() {
  const r = await api('/notifications');
  if (r.unread) await api('/notifications/read', { method: 'POST' });
  return `${head('Notifications')}<section class="card">${r.data.length ? r.data.map((n) => `<a class="row-item ${n.read_at ? '' : 'unread'}" href="#${esc(n.link || '/notifications')}"><span class="tile">${icon('bell')}</span><div class="grow"><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p><p class="muted">${fmtDate(n.created_at)}</p></div></a>`).join('') : empty('bell', 'You are all caught up')}</section>`;
}

export const studentAfter = { upload: mountUpload };

export const studentActions = {
  reveal: (el) => { const box = document.getElementById(el.dataset.target); if (box) box.hidden = !box.hidden; },
  bookmark: (el) => busy(el, async () => {
    const r = await api(`/questions/${el.dataset.id}/bookmark`, { method: 'POST' });
    el.classList.toggle('on', r.bookmarked);
    el.setAttribute('aria-pressed', r.bookmarked);
    el.innerHTML = icon(r.bookmarked ? 'bookmark-check' : 'bookmark');
    toast(r.message);
  }),
  report: async (el) => {
    const v = await ask({ title: 'Report a problem', confirm: 'Send report', fields: [
      { name: 'reason', label: 'What is wrong?', type: 'select', required: true, placeholder: 'Choose…', options: [['wrong_answer', 'The answer is wrong'], ['typo', 'Typing mistake'], ['unreadable', 'Unreadable or incomplete'], ['wrong_course', 'Wrong course or year'], ['copyright', 'Should not be published'], ['other', 'Something else']] },
      { name: 'details', label: 'Details (optional)', type: 'textarea' }] });
    if (v) busy(null, async () => toast((await api(`/questions/${el.dataset.id}/report`, { method: 'POST', body: v })).message));
  },
  choose: (el) => { test.answers[test.questions[test.index].id] = el.dataset.key; drawTest(); },
  'test-go': (el) => { test.index = Number(el.dataset.n); drawTest(); },
  'finish-test': async () => {
    const missing = test.questions.length - Object.keys(test.answers).length;
    if (!missing || await ask({ title: 'Submit test?', text: `${missing} question(s) are unanswered.`, confirm: 'Submit' })) submitTest();
  },
  'quit-test': async () => {
    if (await ask({ title: 'Quit this test?', text: 'Your answers will not be marked.', confirm: 'Quit', danger: true })) { stopTest(); bus.refresh(); }
  },
  withdraw: (el) => busy(el, async () => { toast((await api(`/submissions/${el.dataset.id}/cancel`, { method: 'POST' })).message); bus.refresh(); }),
  pay: (el) => busy(el, async () => {
    const r = await api('/payments/initialize', { method: 'POST', body: { plan_id: Number(el.dataset.plan) } });
    window.location.href = r.authorization_url;
  }),
  verify: (el) => busy(el, async () => {
    const r = await api('/payments/verify' + qs({ reference: el.dataset.ref }));
    toast(r.payment.message || r.payment.status, r.payment.status === 'failed' ? 'err' : 'ok');
    bus.refresh();
  }),
};

export const studentForms = {
  practice: (f, btn) => busy(btn, async () => {
    const r = await api('/practice', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
    stopTest();
    test = { ...r, answers: {}, index: 0, ends: Date.now() + r.seconds * 1000 };
    test.timer = setInterval(() => {
      const left = Math.max(0, Math.round((test.ends - Date.now()) / 1000));
      const el = $('#timer span');
      if (el) { el.textContent = clock(left); el.parentElement.classList.toggle('low', left <= 60); }
      if (!left) { clearInterval(test.timer); toast('Time is up. Submitting your answers.'); submitTest(); }
    }, 500);
    document.body.classList.add('testing'); // hides navigation so a stray tap cannot end the test
    drawTest();
    window.scrollTo(0, 0);
  }),
  upload: (f, btn) => {
    if (!pickersValid(f)) return;
    const input = f.querySelector('input[type="file"]');
    if (!input.files.length) { toast('Choose at least one file.', 'err'); return; }
    busy(btn, async () => {
      const fd = new FormData(f);
      fd.delete('files');
      const files = await Promise.all([...input.files].map(shrink));
      if (files.reduce((n, x) => n + x.size, 0) > 100 * 1048576) throw new Error('These files add up to more than 100 MB. Upload fewer at a time.');
      files.forEach((x) => fd.append('files[]', x));
      const bar = $('#upProgress');
      bar.hidden = false;
      try {
        const r = await upload('/submissions', fd, (p) => { bar.firstElementChild.style.width = p + '%'; });
        toast(r.message);
        go('/uploads');
      } finally { bar.hidden = true; }
    });
  },
  profile: (f, btn) => {
    if (!pickersValid(f)) return;
    busy(btn, async () => {
      const r = await api('/auth/profile', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
      session.set(session.token, r.user);
      forgetAcademicCache();
      toast(r.message);
      bus.refresh();
    });
  },
  password: (f, btn) => busy(btn, async () => {
    const r = await api('/auth/password', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
    session.set(r.token, session.user);
    f.reset();
    toast(r.message);
  }),
};

export { $$ };
