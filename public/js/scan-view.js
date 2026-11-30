// Shared scan helpers: poll a scan until it finishes, and render its results grouped by severity.
import { api } from './api.js';
import { el, formatDate } from './ui.js';

const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const SEVERITY_BADGE = { critical: 'badge-bad', high: 'badge-bad', medium: 'badge-warn', low: 'badge-unknown', info: 'badge-unknown' };

/** Poll GET /api/scans/:id every second until done/failed. Calls onUpdate(scan, meta) each time. */
export async function pollScan(id, onUpdate, { intervalMs = 1000, signal } = {}) {
  for (;;) {
    const { data, meta } = await api(`/api/scans/${id}`, { signal });
    onUpdate(data, meta);
    if (data.status === 'done' || data.status === 'failed') return data;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

function riskLabel(score) {
  if (score >= 60) return ['High risk', 'badge-bad'];
  if (score >= 20) return ['Medium risk', 'badge-warn'];
  if (score > 0) return ['Low risk', 'badge-unknown'];
  return ['No issues found', 'badge-ok'];
}

export function renderScan(container, scan) {
  if (scan.status === 'queued' || scan.status === 'running') {
    container.replaceChildren(el('p', { class: 'scan-progress', role: 'status' }, `Scan ${scan.status}… this can take a little while for large projects.`));
    return;
  }
  if (scan.status === 'failed') {
    container.replaceChildren(el('p', { class: 'form-error', role: 'alert' }, `Scan failed: ${scan.error ?? 'unknown error'}`));
    return;
  }

  const [label, cls] = riskLabel(scan.riskScore);
  const groups = SEVERITIES.map((sev) => [sev, scan.findings.filter((f) => f.severity === sev)]).filter(([, list]) => list.length);

  const parts = [
    el('div', { class: 'scan-head' },
      el('div', { class: 'risk' },
        el('span', { class: 'risk-score' }, String(scan.riskScore)),
        el('span', { class: 'muted small' }, '/ 100'),
      ),
      el('div', {},
        el('span', { class: `badge ${cls}` }, label),
        el('p', { class: 'muted small' }, `${scan.target} · ${scan.findings.length} finding${scan.findings.length === 1 ? '' : 's'} · finished ${formatDate(scan.finishedAt)}`),
        scan.summary?.truncated ? el('p', { class: 'muted small' }, 'Only the 500 most severe findings are shown.') : null,
      ),
    ),
    groups.length === 0 ? el('p', { class: 'empty' }, 'Nothing suspicious found.') : null,
    ...groups.map(([sev, list]) => el('details', { class: 'sev-group', open: sev !== 'info' },
      el('summary', {}, el('span', { class: `badge ${SEVERITY_BADGE[sev]}` }, sev), ` ${list.length} finding${list.length === 1 ? '' : 's'}`),
      el('ul', { class: 'findings' }, list.map((f) => el('li', {},
        el('p', {}, el('strong', {}, f.message)),
        el('p', { class: 'muted small mono' },
          [f.ruleId, f.package, f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : null].filter(Boolean).join(' · ')),
        f.snippet ? el('code', { class: 'snippet' }, f.snippet) : null,
      ))),
    )),
  ];
  container.replaceChildren(...parts.filter(Boolean)); // replaceChildren would print "null" otherwise
}
