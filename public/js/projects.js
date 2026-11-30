// Projects list page: search, paging, create / edit / delete in a modal.
import { api, latestOnly } from './api.js';
import { confirmDialog, el, formDialog, formatDate, showError, toast } from './ui.js';

const state = { search: '', page: 1, limit: 10, totalPages: 1 };
const nextSignal = latestOnly(); // typing fast cancels older searches

const rows = document.getElementById('rows');
const empty = document.getElementById('empty');
const summary = document.getElementById('summary');
const pageInfo = document.getElementById('page-info');
const prevBtn = document.getElementById('prev');
const nextBtn = document.getElementById('next');

async function load() {
  const params = new URLSearchParams({ page: state.page, limit: state.limit });
  if (state.search) params.set('search', state.search);
  try {
    const { data, meta } = await api(`/api/projects?${params}`, { signal: nextSignal() });
    // Deleting the last item on a page leaves us past the end: step back.
    if (data.length === 0 && meta.total > 0 && state.page > 1) {
      state.page = meta.totalPages;
      return load();
    }
    state.totalPages = Math.max(meta.totalPages, 1);
    render(data, meta);
  } catch (err) {
    showError(err);
  }
}

function render(projects, meta) {
  rows.replaceChildren(...projects.map(renderRow));
  empty.hidden = projects.length > 0;
  empty.textContent = state.search ? `No projects match "${state.search}".` : 'No projects yet. Create one to get started.';
  summary.textContent = `${meta.total} project${meta.total === 1 ? '' : 's'}`;
  pageInfo.textContent = `Page ${state.page} of ${state.totalPages}`;
  prevBtn.disabled = state.page <= 1;
  nextBtn.disabled = state.page >= state.totalPages;
}

function renderRow(p) {
  return el('tr', {},
    el('td', {}, el('a', { href: `/project.html?id=${p.id}`, class: 'strong' }, p.name)),
    el('td', { class: 'muted clamp' }, p.description || '—'),
    el('td', { class: 'num' }, String(p.dependencyCount)),
    el('td', { class: 'muted nowrap' }, formatDate(p.updatedAt)),
    el('td', { class: 'actions' },
      el('button', { class: 'btn btn-sm', type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => editProject(p) }, 'Edit'),
      el('button', { class: 'btn btn-sm btn-danger-ghost', type: 'button', 'aria-label': `Delete ${p.name}`, onclick: () => deleteProject(p) }, 'Delete'),
    ),
  );
}

function projectFields(p = {}) {
  return [
    { name: 'name', label: 'Name', required: true, maxlength: 100, value: p.name },
    { name: 'description', label: 'Description', type: 'textarea', maxlength: 1000, value: p.description },
  ];
}

function createProject() {
  formDialog({
    title: 'New project',
    submitLabel: 'Create project',
    fields: projectFields(),
    onSubmit: async (values) => {
      const { data } = await api('/api/projects', { method: 'POST', body: values });
      toast(`Created "${data.name}"`, 'success');
      state.page = 1;
      await load();
    },
  });
}

function editProject(p) {
  formDialog({
    title: `Edit ${p.name}`,
    fields: projectFields(p),
    onSubmit: async (values) => {
      await api(`/api/projects/${p.id}`, { method: 'PATCH', body: values });
      toast('Project saved', 'success');
      await load();
    },
  });
}

async function deleteProject(p) {
  const ok = await confirmDialog({
    title: `Delete ${p.name}?`,
    message: `This also removes its ${p.dependencyCount} dependenc${p.dependencyCount === 1 ? 'y' : 'ies'}. This can't be undone.`,
    confirmLabel: 'Delete project',
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/projects/${p.id}`, { method: 'DELETE' });
    toast(`Deleted "${p.name}"`, 'success');
    await load();
  } catch (err) {
    showError(err);
  }
}

let searchTimer;
document.getElementById('search').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.search = event.target.value.trim();
    state.page = 1;
    load();
  }, 250);
});
prevBtn.addEventListener('click', () => { state.page -= 1; load(); });
nextBtn.addEventListener('click', () => { state.page += 1; load(); });
document.getElementById('new-project').addEventListener('click', createProject);

load();
