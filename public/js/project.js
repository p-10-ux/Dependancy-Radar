// Project page: dependency table with add / edit / remove and a prod/dev filter.
import { api, ApiError } from './api.js';
import { confirmDialog, el, formDialog, infoDialog, showError, toast } from './ui.js';
import { pollScan, renderScan } from './scan-view.js';

const projectId = new URLSearchParams(location.search).get('id');
const state = { project: null, deps: [], filter: 'all', versions: new Map() };

const STATUS_LABELS = {
  up_to_date: ['Up to date', 'badge-ok'],
  minor_behind: ['Minor update', 'badge-warn'],
  major_behind: ['Major update', 'badge-bad'],
  deprecated: ['Deprecated', 'badge-bad'],
  unknown: ['Unknown', 'badge-unknown'],
};

const $ = (id) => document.getElementById(id);
const rows = $('rows');
const empty = $('empty');

async function load() {
  if (!/^[1-9]\d*$/.test(projectId ?? '')) {
    showMissing('No project selected.');
    return;
  }
  try {
    const { data } = await api(`/api/projects/${projectId}`);
    state.project = data;
    state.deps = data.dependencies;
    render();
    await loadVersions('GET'); // cached statuses only; no registry calls on page load
    await loadLatestScan();
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) showMissing('This project does not exist (it may have been deleted).');
    else showError(err);
  }
}

function showMissing(message) {
  $('project-name').textContent = 'Project not found';
  $('project-desc').textContent = message;
  document.title = 'Not found · Dependency Radar';
}

function render() {
  const p = state.project;
  $('project-name').textContent = p.name;
  $('project-desc').textContent = p.description || 'No description.';
  document.title = `${p.name} · Dependency Radar`;
  $('head-actions').hidden = false;
  $('toolbar').hidden = false;

  const prod = state.deps.filter((d) => d.depType === 'prod').length;
  $('count-all').textContent = `(${state.deps.length})`;
  $('count-prod').textContent = `(${prod})`;
  $('count-dev').textContent = `(${state.deps.length - prod})`;

  const visible = state.filter === 'all' ? state.deps : state.deps.filter((d) => d.depType === state.filter);
  rows.replaceChildren(...visible.map(renderRow));
  $('table-wrap').hidden = visible.length === 0;
  empty.hidden = visible.length > 0;
  empty.textContent = state.deps.length === 0 ? 'No dependencies yet. Add one to start tracking.' : 'No dependencies of this type.';
}

function renderRow(d) {
  return el('tr', {},
    el('td', { class: 'strong mono' }, d.name),
    el('td', { class: 'mono' }, d.versionSpec),
    el('td', {}, el('span', { class: `badge badge-${d.depType}` }, d.depType === 'prod' ? 'prod' : 'dev')),
    el('td', {}, statusBadge(state.versions.get(d.id))),
    el('td', { class: 'muted clamp' }, d.notes || '—'),
    el('td', { class: 'actions' },
      el('button', { class: 'btn btn-sm', type: 'button', 'aria-label': `Edit ${d.name}`, onclick: () => editDep(d) }, 'Edit'),
      el('button', { class: 'btn btn-sm btn-danger-ghost', type: 'button', 'aria-label': `Remove ${d.name}`, onclick: () => removeDep(d) }, 'Remove'),
    ),
  );
}

function statusBadge(v) {
  if (!v) return el('span', { class: 'muted' }, '—');
  const [label, cls] = STATUS_LABELS[v.status] ?? STATUS_LABELS.unknown;
  const detail = v.status === 'unknown'
    ? `Unknown: ${v.reason ?? 'not checked'}`
    : `Resolves to ${v.resolvedVersion}, latest ${v.latestVersion}${v.deprecated ? ` — deprecated: ${v.deprecated}` : ''}`;
  return el('span', { class: 'status-cell' },
    el('span', { class: `badge ${cls}`, title: detail }, label),
    v.latestVersion && v.status !== 'up_to_date' ? el('span', { class: 'muted mono small' }, ` → ${v.latestVersion}`) : null,
    el('span', { class: 'visually-hidden' }, `. ${detail}`),
  );
}

async function loadVersions(method) {
  const btn = $('check-btn');
  if (method === 'POST') { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const { data, meta } = await api(`/api/projects/${projectId}/check`, { method });
    state.versions = new Map(data.map((v) => [v.dependencyId, v]));
    const c = meta.counts;
    const checked = data.length - (method === 'GET' ? data.filter((v) => !v.checkedAt).length : 0);
    $('check-summary').textContent = data.length === 0 || checked === 0
      ? 'Versions not checked yet.'
      : `${c.up_to_date} up to date · ${c.minor_behind} minor · ${c.major_behind} major · ${c.deprecated} deprecated · ${c.unknown} unknown`;
    render();
    if (method === 'POST') toast(meta.failed ? `Checked, but ${meta.failed} package(s) couldn't be fetched` : 'Versions checked', meta.failed ? 'info' : 'success');
  } catch (err) {
    showError(err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Check versions';
  }
}

function depFields(d = {}) {
  return [
    { name: 'name', label: 'Package name', required: true, maxlength: 214, value: d.name, placeholder: 'e.g. express or @scope/pkg', spellcheck: false },
    { name: 'versionSpec', label: 'Version or range', required: true, maxlength: 100, value: d.versionSpec, placeholder: 'e.g. ^5.1.0', hint: 'Any semver version or range: 1.2.3, ^1.2.0, ~1.2, >=1 <2, 1.x, *' },
    { name: 'depType', label: 'Type', type: 'select', value: d.depType ?? 'prod', options: [['prod', 'Production'], ['dev', 'Development']] },
    { name: 'notes', label: 'Notes', type: 'textarea', maxlength: 1000, value: d.notes },
  ];
}

function addDep() {
  formDialog({
    title: 'Add dependency',
    submitLabel: 'Add',
    fields: depFields(),
    onSubmit: async (values) => {
      const { data } = await api(`/api/projects/${projectId}/dependencies`, { method: 'POST', body: values });
      toast(`Added ${data.name}`, 'success');
      await load();
    },
  });
}

function editDep(d) {
  formDialog({
    title: `Edit ${d.name}`,
    fields: depFields(d),
    onSubmit: async (values) => {
      await api(`/api/dependencies/${d.id}`, { method: 'PATCH', body: values });
      toast('Dependency saved', 'success');
      await load();
    },
  });
}

async function removeDep(d) {
  const ok = await confirmDialog({
    title: `Remove ${d.name}?`,
    message: `${d.name} ${d.versionSpec} will no longer be tracked in this project.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/dependencies/${d.id}`, { method: 'DELETE' });
    toast(`Removed ${d.name}`, 'success');
    await load();
  } catch (err) {
    showError(err);
  }
}

// ---------- security scan ----------

let scanning = false;

async function watchScan(id) {
  const btn = $('scan-btn');
  scanning = true;
  btn.disabled = true;
  btn.textContent = 'Scanning…';
  $('scan-section').hidden = false;
  try {
    const scan = await pollScan(id, (s) => renderScan($('scan-result'), s));
    if (scan.status === 'done') toast(`Scan finished: risk ${scan.riskScore}/100`, scan.riskScore >= 20 ? 'info' : 'success');
  } catch (err) {
    showError(err);
  } finally {
    scanning = false;
    btn.disabled = false;
    btn.textContent = 'Security scan';
  }
}

async function loadLatestScan() {
  if (scanning) return;
  try {
    const { data } = await api(`/api/projects/${projectId}/scans?limit=1`);
    if (data[0]) watchScan(data[0].id); // shows a finished scan at once, or keeps polling a running one
  } catch (err) {
    showError(err);
  }
}

async function startScan() {
  try {
    const { data } = await api(`/api/projects/${projectId}/scan`, { method: 'POST' });
    $('scan-section').scrollIntoView({ block: 'nearest' });
    await watchScan(data.id);
  } catch (err) {
    showError(err);
  }
}

function importPackageJson() {
  formDialog({
    title: 'Paste package.json',
    description: 'Reads "dependencies" and "devDependencies". Git, file, workspace, alias and tag specs are skipped, as are packages already tracked.',
    submitLabel: 'Import',
    fields: [{ name: 'packageJson', label: 'package.json contents', type: 'textarea', rows: 12, required: true, spellcheck: false }],
    onSubmit: async ({ packageJson }) => {
      const { data, meta } = await api(`/api/projects/${projectId}/import`, { method: 'POST', body: { packageJson } });
      await load();
      toast(`Imported ${meta.importedCount}, skipped ${meta.skippedCount}`, meta.importedCount ? 'success' : 'info');
      if (data.skipped.length) showSkipped(data.skipped);
    },
  });
}

function showSkipped(skipped) {
  // Opened after the import dialog closes, so focus lands here.
  setTimeout(() => infoDialog({
    title: `Skipped ${skipped.length} entr${skipped.length === 1 ? 'y' : 'ies'}`,
    content: el('ul', { class: 'skipped' }, skipped.map((s) => el('li', {},
      el('span', { class: 'mono strong' }, s.name), ' ',
      el('span', { class: 'mono muted' }, String(s.versionSpec)), ' — ', s.reason))),
  }), 0);
}

for (const btn of document.querySelectorAll('.seg')) {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter;
    for (const b of document.querySelectorAll('.seg')) b.setAttribute('aria-pressed', String(b === btn));
    render();
  });
}
$('add-dep').addEventListener('click', addDep);
$('import-btn').addEventListener('click', importPackageJson);
$('check-btn').addEventListener('click', () => loadVersions('POST'));
$('scan-btn').addEventListener('click', startScan);

load();
