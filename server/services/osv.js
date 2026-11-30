// OSV.dev client: known vulnerabilities for exact npm package versions.
import { config } from '../config/env.js';
import { fetchJson, mapLimit } from '../lib/outbound.js';

const OSV_TIMEOUT_MS = 8000;
const MAX_DETAILS = 50; // cap detail lookups per scan

const SEVERITY_MAP = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' };

/**
 * packages: [{ name, version }]. Returns a Map("name@version" -> [{ id, summary, severity, aliases }]).
 * Throws OutboundError if the batch query itself fails (the caller records it as "skipped").
 * Detail lookups that fail fall back to severity "high" with no summary.
 */
export async function queryVulnerabilities(packages) {
  const result = new Map();
  if (packages.length === 0) return result;

  const batch = await fetchJson(`${config.osvUrl}/v1/querybatch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ queries: packages.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version })) }),
    timeoutMs: OSV_TIMEOUT_MS,
  });

  const idsByPackage = packages.map((p, i) => ({ key: `${p.name}@${p.version}`, ids: (batch?.results?.[i]?.vulns ?? []).map((v) => v.id).filter(Boolean) }));
  const uniqueIds = [...new Set(idsByPackage.flatMap((x) => x.ids))].slice(0, MAX_DETAILS);

  const details = new Map();
  await mapLimit(uniqueIds, 5, async (id) => {
    try {
      const v = await fetchJson(`${config.osvUrl}/v1/vulns/${encodeURIComponent(id)}`, { timeoutMs: OSV_TIMEOUT_MS });
      details.set(id, {
        summary: typeof v.summary === 'string' ? v.summary : (typeof v.details === 'string' ? v.details.slice(0, 200) : null),
        severity: SEVERITY_MAP[String(v.database_specific?.severity ?? '').toUpperCase()] ?? 'high',
        aliases: Array.isArray(v.aliases) ? v.aliases.filter((a) => typeof a === 'string').slice(0, 5) : [],
      });
    } catch {
      /* keep going without details */
    }
  });

  for (const { key, ids } of idsByPackage) {
    if (ids.length) result.set(key, ids.map((id) => ({ id, summary: null, severity: 'high', aliases: [], ...details.get(id) })));
  }
  return result;
}
