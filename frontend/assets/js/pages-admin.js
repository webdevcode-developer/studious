import { $, api, qs, esc, nl2br, money, fmtDate, fmtSize, head, empty, badge, published, table, pager, options, ask, session, LEVELS, CURRENCY, go, toast, busy, bus } from './shared.js';
import { icon } from './icons.js';
import { academicPicker, pickersValid, forgetAcademicCache } from './picker.js';
import { statusBadge } from './pages-student.js';

const pick = (query, keys) => Object.fromEntries(keys.map((k) => [k, query.get(k)]));
const LIST_KEYS = ['q', 'page', 'limit', 'school_id', 'department_id', 'status', 'role', 'kind'];

export const ADMIN_TABS = [
  ['/admin', 'Overview', 'layout-dashboard'], ['/admin/queue', 'Approvals', 'inbox'], ['/admin/questions', 'Questions', 'file-text'],
  ['/admin/materials', 'Materials', 'book-open'], ['/admin/institutions', 'Institutions', 'building-2'], ['/admin/users', 'Users', 'users'],
  ['/admin/reports', 'Reports', 'flag'], ['/admin/payments', 'Payments', 'credit-card'], ['/admin/plans', 'Plans', 'tags'], ['/admin/audit', 'Activity', 'history'],
];
const tabs = (active) => `<nav class="tabs" aria-label="Administration">${ADMIN_TABS.map(([h, l, i]) => `<a href="#${h}" class="${h === active ? 'on' : ''}">${icon(i)} ${l}</a>`).join('')}</nav>`;
const page = (active, title, sub, actions = '') => head(title, sub, actions, 'Administration') + tabs(active);

/** Search + institution → department filter bar used by every admin list. */
function filters(path, query, { academic = true, search = 'Search', extra = '' } = {}) {
  return `<form class="card filters" data-filter="${path}">
    <label class="field grow"><span>Search</span><input type="search" name="q" placeholder="${search}" value="${esc(query.get('q') || '')}"></label>
    ${extra}
    ${academic ? academicPicker({ school: query.get('school_id') || '', dept: query.get('department_id') || '', anyLabels: true, auto: true }) : ''}
    <button class="btn">${icon('search')} Search</button></form>`;
}
const select = (name, label, list, sel, any) => `<label class="field"><span>${label}</span><select name="${name}" data-auto>${options(list, sel, any)}</select></label>`;
const listCard = (res, path, query, cols, rows, ic, none) => `<section class="card">${res.data.length ? table(cols, rows) : empty(ic, none)}${pager(res, path, query)}</section>`;
const toggle = (kind, id, on, labels = ['Disable', 'Enable']) => `<button class="btn sm soft" data-act="toggle" data-kind="${kind}" data-id="${id}">${on ? labels[0] : labels[1]}</button>`;
const del = (kind, id) => `<button class="icon-btn" data-act="delete" data-kind="${kind}" data-id="${id}" aria-label="Delete">${icon('trash-2')}</button>`;

export async function adminOverview() {
  const o = await api('/admin/overview');
  const stat = (ic, n, l, href) => `<a class="card stat" href="#${href}"><span class="tile">${icon(ic)}</span><b>${n}</b><span>${l}</span></a>`;
  return `${page('/admin', 'Control centre', 'What needs you, and how the library is doing.')}
  ${o.ai_configured ? '' : `<section class="card banner warn"><span class="tile">${icon('alert-triangle')}</span><div class="grow"><h3>AI extraction is off</h3><p class="muted">Set OPENROUTER_API_KEY on the server. Until then, uploads arrive for manual review.</p></div></section>`}
  <h2>Needs attention</h2><div class="grid four">
    ${stat('inbox', o.to_review, 'Uploads to approve', '/admin/queue?status=review')}
    ${stat('loader-circle', o.processing, `Processing${o.failed ? ` · ${o.failed} failed` : ''}`, '/admin/queue?status=working')}
    ${stat('building-2', o.unverified, 'Unverified institutions and departments', '/admin/institutions?unverified=1')}
    ${stat('flag', o.reports, 'Open reports', '/admin/reports')}</div>
  <h2>Library</h2><div class="grid four">
    ${stat('users', o.students, 'Students', '/admin/users')}${stat('file-text', o.questions, 'Questions', '/admin/questions')}
    ${stat('book-open', o.materials, 'Materials', '/admin/materials')}${stat('building-2', o.schools, 'Institutions', '/admin/institutions')}</div>
  <h2>Revenue</h2><div class="grid three">
    ${stat('credit-card', money(o.revenue), 'Total via Paystack', '/admin/payments')}${stat('badge-check', o.active_subscriptions, 'Active subscriptions', '/admin/users')}
    ${stat('clock', o.pending, 'Pending payments', '/admin/payments?status=pending')}</div>`;
}

/* ---------- approval queue ---------- */
export async function adminQueue(query) {
  const r = await api('/admin/submissions' + qs(pick(query, LIST_KEYS)));
  const working = r.data.some((x) => ['queued', 'processing'].includes(x.status));
  return `${page('/admin/queue', 'Approval queue', 'Nothing reaches students until you approve it.', `<a class="btn" href="#/upload">${icon('upload')} Upload with AI</a>`)}
  ${filters('/admin/queue', query, { search: 'Course, title or uploader', extra: select('status', 'Status', [['review', 'Awaiting approval'], ['working', 'Processing'], ['failed', 'Failed'], ['approved', 'Published'], ['rejected', 'Rejected']], query.get('status'), 'All') + select('kind', 'Type', [['question', 'Past questions'], ['material', 'Materials']], query.get('kind'), 'All') })}
  <div ${working ? 'data-poll' : ''}>${listCard(r, '/admin/queue', query, ['Upload', 'Department', 'From', 'Status', 'Questions', ''], r.data.map((s) => [
    `<b>${esc(s.course_code || s.title || (s.kind === 'question' ? 'Past paper' : 'Material'))}</b><br><small class="muted">${s.kind === 'question' ? 'Past questions' : 'Study material'} · ${fmtDate(s.created_at)}</small>`,
    `${esc(s.department)}<br><small class="muted">${esc(s.school)}</small>`, esc(s.uploader),
    `${statusBadge(s.status)}<br><small class="muted">${esc(s.stage)}</small>`, s.kind === 'question' ? `${s.items}${s.pending_items ? ` (${s.pending_items} pending)` : ''}` : '—',
    `<a class="btn sm" href="#/admin/review?id=${s.id}">${s.status === 'review' ? 'Review' : 'Open'}</a>`]), 'inbox', 'Nothing here')}</div>`;
}

let current = null; // submission being reviewed, for the item dialogs

export async function adminReview(query) {
  const id = query.get('id');
  const d = await api(`/admin/submissions/${id}` + qs(pick(query, ['page', 'limit'])));
  current = d;
  const s = d.submission;
  const open = ['review', 'failed'].includes(s.status);
  const working = ['queued', 'processing'].includes(s.status);
  const q = s.kind === 'question';
  const actions = `${open ? `<button class="btn" data-act="approve-all" data-id="${s.id}">${icon('check')} ${q ? 'Publish all' : 'Approve and publish'}</button>` : ''}
    ${['review', 'failed'].includes(s.status) ? `<button class="btn soft" data-act="retry" data-id="${s.id}">${icon('refresh-cw')} Run AI again</button>` : ''}
    ${['approved', 'rejected'].includes(s.status) ? '' : `<button class="btn ghost danger-text" data-act="reject-upload" data-id="${s.id}">${icon('ban')} Reject</button>`}`;
  const items = d.items.data.map((it, i) => `<article class="card question ${it.status !== 'pending' ? 'done' : ''}">
    <div class="q-top">${badge(it.course_code || 'No course code', it.course_code ? 'accent' : 'bad')}${badge(Number(it.exam_year) || 'No year', Number(it.exam_year) ? '' : 'bad')}
      ${it.is_duplicate ? badge('Possible duplicate', 'warn') : ''}${it.ai_answer ? badge('AI-suggested answer', 'warn') : ''}${it.status !== 'pending' ? badge(it.status, it.status === 'approved' ? 'good' : 'bad') : ''}</div>
    <p class="q-text"><b>${(d.items.page - 1) * d.items.limit + i + 1}.</b> ${nl2br(it.question_text)}</p>
    ${it.options ? `<ul class="opts">${Object.entries(it.options).map(([k, v]) => `<li><b>${esc(k)}</b><span>${esc(v)}</span></li>`).join('')}</ul>` : ''}
    <div class="answer"><h4>Answer</h4><p>${nl2br(it.correct_answer || 'None supplied')}</p>${it.explanation ? `<h4>Explanation</h4><p>${nl2br(it.explanation)}</p>` : ''}</div>
    ${it.note ? `<p class="ai-note">${icon('info')} ${esc(it.note)}</p>` : ''}
    ${open && it.status === 'pending' ? `<div class="btn-row"><button class="btn sm" data-act="item-review" data-id="${it.id}" data-do="approve">${icon('check')} Approve</button>
      <button class="btn sm soft" data-act="item-edit" data-id="${it.id}">${icon('pencil')} Edit</button>
      <button class="btn sm ghost danger-text" data-act="item-review" data-id="${it.id}" data-do="reject">${icon('x')} Discard</button></div>` : ''}</article>`).join('');
  return `${page('/admin/queue', q ? 'Review past paper' : 'Review material', `${esc(s.department)}, ${esc(s.school)} · Level ${esc(s.level)} · from ${esc(s.uploader)}`, actions)}
  <section class="card" ${working ? 'data-poll' : ''}><p>${statusBadge(s.status)} <span class="muted">${esc(s.stage)}${s.ai_model ? ` · ${esc(s.ai_model)}` : ''}</span></p>
    ${working ? `<div class="progress"><i style="width:${Math.max(4, s.progress)}%"></i></div>` : ''}${s.error ? `<p class="bad-text">${esc(s.error)}</p>` : ''}
    <div class="files">${d.files.map((f) => `<a class="file" href="${esc(f.url)}" target="_blank" rel="noopener">${/PNG|JPG|JPEG|WEBP/.test(f.type) ? `<img src="${esc(f.url)}" alt="">` : icon('file-text', 'xl')}<span>${esc(f.name)}</span><small>${esc(f.type)} · ${fmtSize(f.size)}</small></a>`).join('')}</div></section>
  ${s.ai_result?.quality_notes ? `<section class="card banner warn"><span class="tile">${icon('alert-triangle')}</span><div class="grow"><h3>Assistant's note</h3><p>${esc(s.ai_result.quality_notes)}</p></div></section>` : ''}
  ${open ? `<form class="card" data-form="submission-meta" data-id="${s.id}"><h2>Details</h2><div class="grid two">
      <label class="field"><span>Title</span><input name="title" value="${esc(s.title)}"></label>
      <label class="field"><span>Course code</span><input name="course_code" value="${esc(s.course_code)}"></label>
      <label class="field"><span>Level</span><select name="level">${options([...LEVELS, 'All levels'], s.level)}</select></label>
      <label class="field"><span>Curriculum version</span><input name="curriculum_version" value="${esc(s.curriculum_version)}"></label>
      <label class="field"><span>Exam year</span><input type="number" name="exam_year" min="1950" max="2100" value="${esc(s.exam_year || '')}"></label></div>
      <label class="field"><span>Description</span><textarea name="description">${esc(s.description || '')}</textarea></label>
      ${s.ai_result?.topics?.length ? `<p>${s.ai_result.topics.map((t) => badge(t)).join(' ')}</p>` : ''}
      <button class="btn soft">Save details</button></form>` : ''}
  ${q ? `<div class="section-title"><h2>Questions (${d.items.total})</h2>${open ? `<button class="btn soft sm" data-act="item-add" data-id="${s.id}">${icon('plus')} Add question</button>` : ''}</div>
    ${items || empty('file-text', working ? 'The assistant is still reading' : 'No questions extracted', working ? 'This page updates itself.' : 'Open the file above and add them by hand, or run the AI again.')}
    ${pager(d.items, '/admin/review', query)}` : ''}`;
}

const itemFields = (it = {}) => [
  { name: 'question_text', label: 'Question', type: 'textarea', required: true, value: it.question_text },
  { name: 'options_text', label: 'Options (one per line: A. text)', type: 'textarea', value: it.options ? Object.entries(it.options).map(([k, v]) => `${k}. ${v}`).join('\n') : '' },
  { name: 'correct_answer', label: 'Correct answer (letter or model answer)', type: 'textarea', value: it.correct_answer },
  { name: 'explanation', label: 'Explanation', type: 'textarea', value: it.explanation },
  { name: 'course_code', label: 'Course code', value: it.course_code ?? current.submission.course_code, required: true },
  { name: 'exam_year', label: 'Exam year', type: 'number', value: Number(it.exam_year) || current.submission.exam_year || '', required: true },
  { name: 'title', label: 'Topic', value: it.title },
];

/* ---------- questions ---------- */
export async function adminQuestions(query) {
  const r = await api('/admin/questions' + qs(pick(query, LIST_KEYS)));
  return `${page('/admin/questions', 'Question bank', `${r.total} question(s)`, `<a class="btn" href="#/upload">${icon('sparkles')} Upload a paper (AI)</a><a class="btn soft" href="#/admin/question-new">${icon('plus')} Add by hand or CSV</a>`)}
  ${filters('/admin/questions', query, { search: 'Course, title or text', extra: select('status', 'Status', [['published', 'Published'], ['draft', 'Draft']], query.get('status'), 'All') })}
  ${listCard(r, '/admin/questions', query, ['Course', 'Title', 'Department', 'Level', 'Year', 'Status', ''], r.data.map((x) => [
    `<b>${esc(x.course_code)}</b>`, esc(x.title), `${esc(x.department)}<br><small class="muted">${esc(x.school)}</small>`, esc(x.level), esc(x.exam_year), published(x.is_published),
    `<div class="btn-row tight"><a class="btn sm soft" href="#/admin/question-edit?id=${x.id}">Edit</a>${toggle('questions', x.id, x.is_published, ['Unpublish', 'Publish'])}${del('questions', x.id)}</div>`]), 'file-text', 'No questions match')}`;
}

function questionForm(q = {}) {
  return `${q.id ? '' : academicPicker({ required: true })}
    <div class="grid two"><label class="field"><span>Level</span><select name="level">${options(LEVELS, q.level)}</select></label>
    <label class="field"><span>Exam year</span><input type="number" name="exam_year" min="1950" max="2100" value="${esc(q.exam_year || new Date().getFullYear())}" required></label>
    <label class="field"><span>Curriculum version</span><input name="curriculum_version" value="${esc(q.curriculum_version || '')}" placeholder="2024/2025" required></label>
    <label class="field"><span>Course code</span><input name="course_code" value="${esc(q.course_code || '')}" required></label></div>
    <label class="field"><span>Title or topic</span><input name="title" value="${esc(q.title || '')}" required></label>
    <label class="field"><span>Question text</span><textarea name="question_text" required>${esc(q.question_text || '')}</textarea></label>
    <label class="field"><span>Options as JSON (optional)</span><textarea name="options_json" placeholder='{"A":"First option","B":"Second option"}'>${esc(q.options_json || '')}</textarea></label>
    <label class="field"><span>Correct answer</span><textarea name="correct_answer">${esc(q.correct_answer || '')}</textarea></label>
    <label class="field"><span>Explanation</span><textarea name="explanation">${esc(q.explanation || '')}</textarea></label>
    ${q.image_url ? `<img class="q-img" src="${esc(q.image_url)}" alt="Current illustration">` : ''}
    <label class="field"><span>Illustration (optional)</span><input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif"></label>`;
}

export async function adminQuestionNew() {
  return `${page('/admin/questions', 'Add questions', 'Type one in, or import many from CSV. For scans and photos use the AI upload.')}
  <div class="grid two top"><form class="card" data-form="admin-question"><h2>One question</h2>${questionForm()}
    <label class="check"><input type="checkbox" name="is_published" value="1" checked> Publish immediately</label><button class="btn full">Save question</button></form>
  <form class="card" data-form="admin-import"><h2>Import from CSV</h2>
    <p class="muted">Columns: school or school_id, department or department_id, level, curriculum_version, course_code, title, exam_year, question_text, options_json, correct_answer, explanation. UTF-8, up to 2,000 rows.</p>
    <p><a href="assets/samples/sample-questions.csv" download>${icon('download')} Download CSV template</a></p>
    <label class="field"><span>CSV file</span><input type="file" name="csv" accept=".csv,text/csv" required></label>
    <label class="check"><input type="checkbox" name="publish_import" value="1"> Publish imported rows immediately</label><button class="btn full">Import</button></form></div>`;
}

export async function adminQuestionEdit(query) {
  const id = query.get('id');
  const { question } = await api(`/admin/questions/${id}`);
  return `${page('/admin/questions', 'Edit question', '')}
  <form class="card narrow" data-form="admin-question-edit" data-id="${question.id}">${questionForm(question)}<div class="btn-row"><button class="btn">Save changes</button><a class="btn ghost" href="#/admin/questions">Cancel</a></div></form>`;
}

/* ---------- materials ---------- */
export async function adminMaterials(query) {
  const r = await api('/admin/materials' + qs(pick(query, LIST_KEYS)));
  return `${page('/admin/materials', 'Study materials', `${r.total} item(s)`, `<a class="btn" href="#/upload?kind=material">${icon('sparkles')} Upload (AI)</a>`)}
  ${filters('/admin/materials', query, { search: 'Title or course code', extra: select('status', 'Status', [['published', 'Published'], ['draft', 'Draft']], query.get('status'), 'All') })}
  ${listCard(r, '/admin/materials', query, ['Title', 'Course', 'Department', 'Type', 'Status', ''], r.data.map((x) => [
    `<b>${esc(x.title)}</b>`, esc(x.course_code), `${esc(x.department)}<br><small class="muted">${esc(x.school)}</small>`, `${esc(x.file_type)} · ${fmtSize(x.file_size)}`, published(x.is_published),
    `<div class="btn-row tight">${toggle('materials', x.id, x.is_published, ['Unpublish', 'Publish'])}${del('materials', x.id)}</div>`]), 'book-open', 'No materials match')}
  <details class="card"><summary>Publish a file directly, without AI or review</summary>
    <form data-form="admin-material">${academicPicker({ required: true })}
      <div class="grid two"><label class="field"><span>Level</span><select name="level">${options([...LEVELS, 'All levels'])}</select></label>
      <label class="field"><span>Curriculum version</span><input name="curriculum_version" required></label>
      <label class="field"><span>Course code</span><input name="course_code" required></label><label class="field"><span>Title</span><input name="title" required></label></div>
      <label class="field"><span>Description</span><textarea name="description"></textarea></label>
      <label class="field"><span>File (max 20 MB)</span><input type="file" name="material" required accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp"></label>
      <label class="check"><input type="checkbox" name="is_published" value="1" checked> Publish immediately</label>
      <button class="btn">Upload</button></form></details>`;
}

/* ---------- institutions: pick one to see its departments ---------- */
let academic = { schools: [], depts: [], selected: null };

export async function adminInstitutions(query) {
  const school = Number(query.get('school')) || 0;
  const unverified = query.get('unverified') === '1';
  const [s, d] = await Promise.all([
    api('/admin/schools' + qs(pick(query, ['q', 'page', 'limit', 'unverified']))),
    school ? api('/admin/departments' + qs({ school_id: school, q: query.get('dq'), page: query.get('dpage'), limit: query.get('dlimit') })) : null,
  ]);
  const chosen = s.data.find((x) => x.id === school) || (academic.selected?.id === school ? academic.selected : null);
  academic = { schools: s.data, depts: d?.data || [], selected: chosen };
  const keep = (extra) => { const p = new URLSearchParams(query); Object.entries(extra).forEach(([k, v]) => (v === null ? p.delete(k) : p.set(k, v))); return `#/admin/institutions${p.size ? '?' + p : ''}`; };
  const state = (x) => `${x.is_verified ? '' : badge('Unverified', 'warn')}${x.is_active ? '' : badge('Disabled', 'bad')}`;
  const rowActions = (kind, x) => `<div class="btn-row tight">
    ${x.is_verified ? '' : `<button class="btn sm" data-act="verify-entry" data-kind="${kind}" data-id="${x.id}">${icon('check')} Verify</button>`}
    <button class="icon-btn" data-act="rename" data-kind="${kind}" data-id="${x.id}" aria-label="Rename">${icon('pencil')}</button>
    <button class="icon-btn" data-act="merge" data-kind="${kind}" data-id="${x.id}" aria-label="Merge duplicate">${icon('merge')}</button>
    ${toggle(kind, x.id, x.is_active)}</div>`;
  return `${page('/admin/institutions', 'Institutions and departments', 'Choose an institution to load its departments. Students can add missing ones at sign-up; check those here.', `<button class="btn" data-act="add-school">${icon('plus')} Add institution</button>`)}
  <div class="master">
    <section class="card">
      <form class="inline-search" data-filter="/admin/institutions">
        <input type="search" name="q" placeholder="Search institutions" value="${esc(query.get('q') || '')}" aria-label="Search institutions">
        <label class="check"><input type="checkbox" name="unverified" value="1" data-auto ${unverified ? 'checked' : ''}> Needs verification only</label>
        ${school ? `<input type="hidden" name="school" value="${school}">` : ''}</form>
      ${s.data.length ? s.data.map((x) => `<a class="row-item pickable ${x.id === school ? 'on' : ''}" href="${keep({ school: x.id, dpage: null, dq: null })}">
        <div class="grow"><h3>${esc(x.name)}</h3><p class="muted">${x.short_name ? esc(x.short_name) + ' · ' : ''}${x.departments} department${x.departments === 1 ? '' : 's'}${x.unverified_departments ? ` · ${x.unverified_departments} unverified` : ''}</p>${state(x)}</div>${icon('chevron-right')}</a>`).join('') : empty('building-2', 'No institutions match')}
      ${pager(s, '/admin/institutions', query)}
    </section>
    <section class="card" id="deptPanel">${!school ? empty('building-2', 'No institution selected', 'Select one to see its departments.') : `
      <div class="section-title"><div><h2>${esc(chosen?.name || 'Departments')}</h2>${chosen ? rowActions('schools', chosen) : ''}</div>
        <button class="btn sm" data-act="add-dept" data-school="${school}">${icon('plus')} Department</button></div>
      <form class="inline-search" data-filter="/admin/institutions">
        <input type="search" name="dq" placeholder="Search departments" value="${esc(query.get('dq') || '')}" aria-label="Search departments">
        ${['q', 'page', 'limit', 'school', 'unverified', 'dlimit'].filter((k) => query.get(k)).map((k) => `<input type="hidden" name="${k}" value="${esc(query.get(k))}">`).join('')}</form>
      ${d.data.length ? d.data.map((x) => `<div class="row-item wrap"><div class="grow"><h3>${esc(x.name)}</h3>${state(x)}</div>${rowActions('departments', x)}</div>`).join('') : empty('library', 'No departments found')}
      ${pager(d, '/admin/institutions', query, 'dpage', 'dlimit')}`}
    </section>
  </div>`;
}

/* ---------- users, reports, payments, plans, audit ---------- */
export async function adminUsers(query) {
  const r = await api('/admin/users' + qs(pick(query, LIST_KEYS)));
  const me = session.user || {};
  return `${page('/admin/users', 'Users', `${r.total} account(s)`)}
  ${filters('/admin/users', query, { search: 'Name or email', extra: select('role', 'Role', [['student', 'Students'], ['admin', 'Admins']], query.get('role'), 'All') })}
  ${listCard(r, '/admin/users', query, ['Name', 'Department', 'Level', 'Role', 'Status', ''], r.data.map((u) => [
    `<b>${esc(u.name)}</b><br><small class="muted">${esc(u.email)}</small>`, `${esc(u.department || '—')}<br><small class="muted">${esc(u.school || '')}</small>`, esc(u.level || '—'), esc(u.role),
    badge(u.is_active ? 'Active' : 'Disabled', u.is_active ? 'good' : 'bad'),
    `<div class="btn-row tight"><button class="btn sm soft" data-act="reset-code" data-id="${u.id}">${icon('key-round')} Reset code</button>${u.id !== me.id ? toggle('users', u.id, u.is_active) : ''}</div>`]), 'users', 'No users match')}`;
}

export async function adminReports(query) {
  const r = await api('/admin/reports' + qs(pick(query, ['status', 'page', 'limit'])));
  return `${page('/admin/reports', 'Reported questions', 'Problems students have flagged.')}
  <form class="card filters" data-filter="/admin/reports">${select('status', 'Status', [['open', 'Open'], ['resolved', 'Resolved']], query.get('status') || 'open')}</form>
  ${listCard(r, '/admin/reports', query, ['Question', 'Problem', 'Reported by', 'Date', ''], r.data.map((x) => [
    `<b>${esc(x.course_code)}</b> ${esc(x.title)}`, `${esc(x.reason.replace('_', ' '))}<br><small class="muted">${esc(x.details)}</small>`, esc(x.user_name), fmtDate(x.created_at),
    `<div class="btn-row tight"><a class="btn sm soft" href="#/admin/question-edit?id=${x.question_id}">Fix</a>${x.status === 'open' ? `<button class="btn sm" data-act="resolve" data-id="${x.id}">Resolve</button>` : ''}</div>`]), 'flag', 'No reports')}`;
}

export async function adminPayments(query) {
  const r = await api('/admin/payments' + qs(pick(query, LIST_KEYS)));
  return `${page('/admin/payments', 'Payments', 'Confirmed automatically by Paystack. Re-check asks Paystack for the latest status.')}
  ${filters('/admin/payments', query, { academic: false, search: 'Name, email or reference', extra: select('status', 'Status', ['pending', 'success', 'failed'], query.get('status'), 'All') })}
  ${listCard(r, '/admin/payments', query, ['Student', 'Plan', 'Amount', 'Reference', 'Status', 'Date', ''], r.data.map((p) => [
    `${esc(p.user_name)}<br><small class="muted">${esc(p.email)}</small>`, esc(p.plan_name), money(p.amount), esc(p.reference),
    badge(p.status, p.status === 'success' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'), fmtDate(p.created_at),
    p.status === 'pending' ? `<button class="btn sm" data-act="admin-verify" data-id="${p.id}">Re-check</button>` : '']), 'credit-card', 'No payments')}`;
}

export async function adminPlans(query) {
  const r = await api('/admin/plans' + qs(pick(query, ['page', 'limit'])));
  return `${page('/admin/plans', 'Plans', 'What students can buy.')}
  <div class="grid two top"><form class="card" data-form="admin-plan"><h2>New plan</h2>
    <label class="field"><span>Name</span><input name="name" required placeholder="Monthly access"></label><label class="field"><span>Description</span><textarea name="description"></textarea></label>
    <label class="field"><span>Price (${esc(CURRENCY)})</span><input type="number" min="1" step="0.01" name="price" required></label>
    <label class="field"><span>Duration in days</span><input type="number" min="1" name="duration_days" value="30" required></label>
    <label class="check"><input type="checkbox" name="is_active" value="1" checked> Active</label><button class="btn full">Create plan</button></form>
  <section class="card"><h2>Current plans</h2>${r.data.map((p) => `<div class="row-item"><div class="grow"><h3>${esc(p.name)} · ${money(p.price)}</h3><p class="muted">${p.duration_days} days</p>${badge(p.is_active ? 'Active' : 'Inactive', p.is_active ? 'good' : '')}</div>${toggle('plans', p.id, p.is_active)}</div>`).join('')}${pager(r, '/admin/plans', query)}</section></div>`;
}

export async function adminAudit(query) {
  const r = await api('/admin/audit' + qs(pick(query, ['q', 'page', 'limit'])));
  return `${page('/admin/audit', 'Activity log', 'Who changed what.')}
  ${filters('/admin/audit', query, { academic: false, search: 'Action, target or person' })}
  ${listCard(r, '/admin/audit', query, ['When', 'Who', 'Action', 'Target', 'Details'], r.data.map((a) => [
    esc(a.created_at), esc(a.user_name || 'System'), esc(a.action), esc(a.target), esc(a.action === 'taxonomy.suggest' ? 'from ' + a.details : a.details)]), 'history', 'No activity yet')}`;
}

/* ---------- actions and forms ---------- */
const post = (path, body) => api(path, { method: 'POST', body: body || {} });
const done = (r) => { toast(r.message || 'Saved.'); forgetAcademicCache(); bus.refresh(); };

export const adminActions = {
  toggle: (el) => busy(el, async () => done(await post(`/admin/${el.dataset.kind}/${el.dataset.id}/toggle`))),
  delete: async (el) => {
    if (await ask({ title: 'Delete permanently?', text: 'This cannot be undone.', confirm: 'Delete', danger: true })) {
      busy(el, async () => done(await post(`/admin/${el.dataset.kind}/${el.dataset.id}/delete`)));
    }
  },
  resolve: (el) => busy(el, async () => done(await post(`/admin/reports/${el.dataset.id}/resolve`))),
  'admin-verify': (el) => busy(el, async () => {
    const r = await post(`/admin/payments/${el.dataset.id}/verify`);
    toast(r.payment.message || r.payment.status, r.payment.status === 'failed' ? 'err' : 'ok');
    bus.refresh();
  }),
  'reset-code': (el) => busy(el, async () => {
    const r = await post(`/admin/users/${el.dataset.id}/reset-code`);
    await ask({ title: 'One-time reset code', text: `Give this to ${r.email}. They enter it on the “I have a reset code” page within one hour.`, confirm: 'Done', fields: [{ name: 'code', label: 'Code', value: r.code }] });
  }),
  'item-review': (el) => busy(el, async () => done(await post(`/admin/items/${el.dataset.id}/${el.dataset.do}`))),
  'item-edit': async (el) => {
    const it = current.items.data.find((x) => String(x.id) === el.dataset.id);
    const v = await ask({ title: 'Edit question', fields: itemFields(it) });
    if (v) busy(el, async () => done(await post(`/admin/items/${it.id}`, v)));
  },
  'item-add': async (el) => {
    const v = await ask({ title: 'Add question', fields: itemFields(), confirm: 'Add' });
    if (v) busy(el, async () => done(await post(`/admin/submissions/${el.dataset.id}/items`, v)));
  },
  'approve-all': async (el) => {
    const question = current.submission.kind === 'question';
    if (await ask({ title: 'Publish now?', text: question ? 'All pending questions except possible duplicates will become visible to students.' : 'This file will become visible to students. Save any changes to the details first.', confirm: 'Publish' })) {
      busy(el, async () => done(await post(`/admin/submissions/${el.dataset.id}/approve`)));
    }
  },
  'reject-upload': async (el) => {
    const v = await ask({ title: 'Reject upload', confirm: 'Reject', danger: true, fields: [{ name: 'note', label: 'Reason shown to the uploader', type: 'textarea' }] });
    if (v) busy(el, async () => done(await post(`/admin/submissions/${el.dataset.id}/reject`, v)));
  },
  retry: (el) => busy(el, async () => done(await post(`/admin/submissions/${el.dataset.id}/retry`))),
  'add-school': async () => {
    const v = await ask({ title: 'Add institution', confirm: 'Add', fields: [{ name: 'name', label: 'Institution name', required: true }, { name: 'short_name', label: 'Short name', placeholder: 'e.g. UNILAG' }] });
    if (v) busy(null, async () => done(await post('/admin/schools', v)));
  },
  'add-dept': async (el) => {
    const v = await ask({ title: 'Add department', confirm: 'Add', fields: [{ name: 'name', label: 'Department name', required: true }] });
    if (v) busy(null, async () => done(await post('/admin/departments', { ...v, school_id: el.dataset.school })));
  },
  'verify-entry': (el) => busy(el, async () => done(await post(`/admin/${el.dataset.kind}/${el.dataset.id}/verify`))),
  rename: async (el) => {
    const isSchool = el.dataset.kind === 'schools';
    const x = (isSchool ? [...academic.schools, academic.selected] : academic.depts).find((e) => e && String(e.id) === el.dataset.id);
    const v = await ask({ title: 'Rename', fields: [{ name: 'name', label: 'Name', value: x.name, required: true }, ...(isSchool ? [{ name: 'short_name', label: 'Short name', value: x.short_name }] : [])] });
    if (v) busy(el, async () => done(await post(`/admin/${el.dataset.kind}/${x.id}`, v)));
  },
  merge: (el) => busy(el, async () => {
    const isSchool = el.dataset.kind === 'schools';
    const list = isSchool ? (await api('/schools')).data : (await api('/departments?school_id=' + academic.selected.id)).data;
    const v = await ask({ title: 'Merge duplicate', text: 'Everything in this entry (students, questions, materials) moves to the one you choose, and this entry is deleted.', confirm: 'Merge', danger: true,
      fields: [{ name: 'into', label: 'Move into', type: 'select', required: true, placeholder: 'Choose…', options: list.filter((x) => String(x.id) !== el.dataset.id).map((x) => [x.id, x.name]) }] });
    if (!v) return;
    const r = await post(`/admin/${el.dataset.kind}/${el.dataset.id}/merge`, v);
    if (isSchool) { toast(r.message); forgetAcademicCache(); go('/admin/institutions?school=' + v.into); } else done(r);
  }),
};

function formPost(f, btn, path, then) {
  if (!pickersValid(f)) return;
  busy(btn, async () => {
    const r = await api(path, { method: 'POST', form: new FormData(f) });
    toast(r.message || 'Saved.');
    if (then) then(r); else bus.refresh();
  });
}

export const adminForms = {
  'admin-question': (f, b) => formPost(f, b, '/admin/questions'),
  'admin-question-edit': (f, b) => formPost(f, b, `/admin/questions/${f.dataset.id}`, () => go('/admin/questions')),
  'admin-import': (f, b) => formPost(f, b, '/admin/questions/import', async (r) => {
    if (r.skipped?.length) await ask({ title: 'Some rows were skipped', text: r.skipped.join(' '), confirm: 'OK' });
    bus.refresh();
  }),
  'admin-material': (f, b) => formPost(f, b, '/admin/materials'),
  'admin-plan': (f, b) => formPost(f, b, '/admin/plans'),
  'submission-meta': (f, b) => formPost(f, b, `/admin/submissions/${f.dataset.id}`),
};

export { $ };
