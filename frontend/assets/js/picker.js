/*
 * Type-to-filter institution and department pickers.
 * Departments are only requested (and rendered) after an institution has been chosen.
 *   academicPicker({ school, dept, allowAdd, required, anyLabels, auto })
 * then call mountPickers(container).
 */
import { api, esc } from './core.js';
import { icon } from './icons.js';

let schoolCache = null;
const deptCache = new Map();
export function forgetAcademicCache() { schoolCache = null; deptCache.clear(); }

const getSchools = async () => (schoolCache ||= (await api('/schools')).data);
const getDepts = async (id) => {
  if (!deptCache.has(id)) deptCache.set(id, (await api('/departments?school_id=' + id)).data);
  return deptCache.get(id);
};

let uid = 0;
function combo(kind, label, name, required) {
  const id = `cb${++uid}`;
  return `<div class="field combo" data-combo="${kind}">
    <label for="${id}">${label}</label>
    <div class="combo-box">${icon('search')}<input id="${id}" type="text" role="combobox" aria-expanded="false" aria-controls="${id}-list" autocomplete="off" spellcheck="false" ${required ? 'data-required' : ''}>
      <button type="button" class="combo-clear" aria-label="Clear" hidden>${icon('x')}</button></div>
    <ul class="combo-list" id="${id}-list" role="listbox" hidden></ul>
    <input type="hidden" name="${name}">
    <input type="hidden" name="${kind === 'school' ? 'new_school' : 'new_department'}">
    <small class="combo-note"></small>
  </div>`;
}

export function academicPicker({ school = '', dept = '', allowAdd = false, required = false, anyLabels = false, auto = false } = {}) {
  return `<div class="picker" data-picker data-school="${esc(school)}" data-dept="${esc(dept)}" ${allowAdd ? 'data-add' : ''} ${auto ? 'data-auto' : ''} data-any="${anyLabels ? 1 : ''}">
    ${combo('school', 'Institution', 'school_id', required)}${combo('dept', 'Department', 'department_id', required)}</div>`;
}

const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function makeCombo(root, { allowAdd, noun, onChange }) {
  const input = root.querySelector('[role="combobox"]');
  const list = root.querySelector('ul');
  const [idField, newField] = root.querySelectorAll('input[type="hidden"]');
  const clear = root.querySelector('.combo-clear');
  const note = root.querySelector('.combo-note');
  let items = [];
  let shown = [];
  let active = -1;
  let text = '';

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
  const set = (item, fresh = '', silent = false) => {
    const before = idField.value + '|' + newField.value;
    idField.value = item ? item.id : '';
    newField.value = fresh;
    text = item ? item.name : fresh;
    input.value = text;
    input.setCustomValidity('');
    clear.hidden = !text;
    note.innerHTML = fresh ? `${icon('plus')} Will be added as a new ${noun}.` : '';
    close();
    if (!silent && before !== idField.value + '|' + newField.value) onChange(item, fresh);
  };
  const render = () => {
    const typed = input.value === text ? '' : input.value;
    const q = norm(typed);
    const hits = items.filter((i) => !q || norm(i.name + ' ' + (i.short_name || '')).includes(q));
    shown = hits.slice(0, 50).map((i) => ({ item: i }));
    const clean = typed.trim().replace(/\s+/g, ' ');
    if (allowAdd && clean.length >= 3 && !items.some((i) => norm(i.name) === q || norm(i.short_name || '') === q)) shown.push({ fresh: clean });
    active = q && shown.length ? 0 : -1;
    list.innerHTML = shown.map((s, n) => (s.fresh
      ? `<li role="option" data-n="${n}" class="add">${icon('plus')}<span>Add “${esc(s.fresh)}”</span></li>`
      : `<li role="option" data-n="${n}"><span>${esc(s.item.name)}${s.item.short_name ? ` <small>${esc(s.item.short_name)}</small>` : ''}</span>${String(s.item.is_verified) === '0' ? '<small class="tag">unverified</small>' : ''}</li>`)).join('')
      || `<li class="none">${allowAdd ? `Type the full name to add your ${noun}` : 'No matches'}</li>`;
    if (hits.length > 50) list.innerHTML += `<li class="none">Keep typing to narrow ${hits.length} results</li>`;
    mark();
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };
  const mark = () => [...list.children].forEach((li, n) => { li.classList.toggle('active', n === active); if (n === active) li.scrollIntoView({ block: 'nearest' }); });
  const choose = (s) => (s.fresh ? set(null, s.fresh) : set(s.item));

  input.addEventListener('focus', () => { if (!input.disabled) { input.select(); render(); } });
  input.addEventListener('click', () => { if (list.hidden && !input.disabled) render(); });
  input.addEventListener('input', () => { clear.hidden = !input.value; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) render();
      active = shown.length ? (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length : -1;
      mark();
    } else if (e.key === 'Enter' && !list.hidden) {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    } else if (e.key === 'Escape') { input.value = text; close(); }
  });
  input.addEventListener('blur', () => {
    const q = norm(input.value);
    if (input.value !== text) {
      const exact = items.find((i) => norm(i.name) === q || norm(i.short_name || '') === q);
      if (exact) set(exact);
      else if (!q) set(null);
      else input.value = text; // unfinished typing: keep the previous choice
    }
    close();
  });
  list.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus while choosing
  list.addEventListener('click', (e) => { const li = e.target.closest('li[data-n]'); if (li) choose(shown[Number(li.dataset.n)]); });
  clear.addEventListener('click', () => { set(null); input.focus(); render(); });

  return {
    input,
    load(next, selected) {
      items = next;
      set(items.find((i) => String(i.id) === String(selected)) || null, '', true);
    },
    enable(on, placeholder) { input.disabled = !on; input.placeholder = placeholder; },
  };
}

export async function mountPickers(scope) {
  for (const el of scope.querySelectorAll('[data-picker]')) {
    const allowAdd = el.hasAttribute('data-add');
    const any = el.dataset.any === '1';
    const notify = () => { if (el.hasAttribute('data-auto')) el.closest('form')?.requestSubmit(); };
    const dept = makeCombo(el.querySelector('[data-combo="dept"]'), { allowAdd, noun: 'department', onChange: notify });
    const loadDepts = async (schoolId, selected) => {
      if (!schoolId) { dept.load([], ''); dept.enable(false, 'Choose an institution first'); return; }
      dept.enable(false, 'Loading departments…');
      const rows = await getDepts(schoolId);
      dept.load(rows, selected);
      dept.enable(true, any ? 'All departments' : 'Type to search departments');
    };
    const school = makeCombo(el.querySelector('[data-combo="school"]'), {
      allowAdd,
      noun: 'institution',
      onChange: async (item, fresh) => {
        if (fresh) { dept.load([], ''); dept.enable(true, 'Type your department to add it'); }
        else await loadDepts(item?.id, '');
        notify();
      },
    });
    school.enable(true, any ? 'All institutions' : 'Type to search institutions');
    dept.enable(false, 'Choose an institution first');
    school.load(await getSchools(), el.dataset.school);
    if (el.dataset.school) await loadDepts(el.dataset.school, el.dataset.dept);
  }
}

/** Checks required pickers before a form is sent. */
export function pickersValid(form) {
  for (const input of form.querySelectorAll('[data-combo] [data-required]')) {
    const [id, fresh] = input.closest('[data-combo]').querySelectorAll('input[type="hidden"]');
    if (!id.value && !fresh.value) {
      input.setCustomValidity('Choose an option from the list.');
      input.reportValidity();
      return false;
    }
  }
  return true;
}
