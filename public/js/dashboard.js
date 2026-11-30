// Dashboard: totals, version-status counts, riskiest packages, and "which projects use package X".
import { api, ApiError, latestOnly } from './api.js';
import { el, showError } from './ui.js';

const $ = (id) => document.getElementById(id);
const STATUS = [
  ['up_to_date', 'Up to date', 'badge-ok'], ['minor_behind', 'Minor update', 'badge-warn'],
  ['major_behind', 'Major update', 'badge-bad'], ['deprecated', 'Deprecated', 'badge-bad'], ['unknown', 'Unknown', 'badge-unknown'],
];
const ISSUE_LABEL = { deprecated: 'deprecated', major_behind: 'major update', minor_behind: 'minor update' };

async function load() {
  try {
    const { data } = await api('/api/dashboard');
    const t = data.totals;
    $('stats').replaceChildren(...[
      ['Projects', t.projects], ['Dependencies', t.dependencies], ['Unique packages', t.packages],
      ['Production', t.prod], ['Dev', t.dev], ['Scans run', t.scans],
    ].map(([label, value]) => el('div', { class: 'stat' }, el('dt', {}, label), el('dd', {}, String(value)))));

    $('status').replaceChildren(...STATUS.map(([key, label, cls]) =>
      el('span', { class: 'status-chip' }, el('span', { class: `badge ${cls}` }, label), ` ${data.versionStatus[key]}`)));

    $('risky').replaceChildren(...data.riskiest.map((p) => el('tr', {},
      el('td', {}, el('a', { href: '#usage-title', class: 'mono strong', onclick: () => showUsage(p.name) }, p.name)),
      el('td', { class: 'num strong' }, String(p.score)),
      el('td', {}, [
        ...Object.entries(p.findings).map(([sev, n]) => el('span', { class: `badge ${sev === 'critical' || sev === 'high' ? 'badge-bad' : sev === 'medium' ? 'badge-warn' : 'badge-unknown'}` }, `${n} ${sev}`)),
        ...p.versionIssues.map((v) => el('span', { class: `badge ${v === 'minor_behind' ? 'badge-warn' : 'badge-bad'}` }, ISSUE_LABEL[v])),
      ].flatMap((b, i) => (i ? [' ', b] : [b]))),
      el('td', {}, p.projects.flatMap((pr, i) => [i ? ', ' : null, el('a', { href: `/project.html?id=${pr.id}` }, pr.name)])),
    )));
    $('risky-wrap').hidden = data.riskiest.length === 0;
    $('risky-empty').hidden = data.riskiest.length > 0;
  } catch (err) {
    showError(err);
  }
}

async function showUsage(name) {
  $('usage-name').value = name;
  const out = $('usage-result');
  try {
    const { data } = await api(`/api/packages/usage?name=${encodeURIComponent(name)}`);
    out.replaceChildren(data.length === 0
      ? el('p', { class: 'muted' }, `No project uses "${name}".`)
      : el('div', { class: 'stack' },
        el('p', {}, el('strong', {}, name), ` is used in ${data.length} project${data.length === 1 ? '' : 's'}:`),
        el('ul', { class: 'usage' }, data.map((u) => el('li', {},
          el('a', { href: `/project.html?id=${u.projectId}` }, u.projectName), ' ',
          el('span', { class: 'mono' }, u.versionSpec), ' ',
          el('span', { class: `badge badge-${u.depType}` }, u.depType))))));
  } catch (err) {
    if (err instanceof ApiError && err.fields?.name) out.replaceChildren(el('p', { class: 'field-error' }, err.fields.name));
    else showError(err);
  }
}

// Suggestions while typing (cancels older requests).
const nextSignal = latestOnly();
let timer;
$('usage-name').addEventListener('input', (event) => {
  clearTimeout(timer);
  const q = event.target.value.trim();
  if (!q) return;
  timer = setTimeout(async () => {
    try {
      const { data } = await api(`/api/packages/search?q=${encodeURIComponent(q)}`, { signal: nextSignal() });
      $('usage-suggestions').replaceChildren(...data.map((p) => el('option', { value: p.name }, `${p.projects} project(s)`)));
    } catch (err) {
      showError(err);
    }
  }, 200);
});

$('usage-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = $('usage-name').value.trim();
  if (name) showUsage(name);
});

load();
