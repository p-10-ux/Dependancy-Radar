// Runs security scans in the background. POST returns a scan id immediately; the work happens here
// and the client polls GET /api/scans/:id until status is "done" or "failed".
//
// Safety: package code is downloaded into memory, verified against the registry's integrity hash,
// unpacked with size caps, and only ever read as text. It is never installed, required or executed.
import crypto from 'node:crypto';
import semver from 'semver';
import * as scans from '../repositories/scanRepository.js';
import { fetchBuffer, mapLimit, OutboundError } from '../lib/outbound.js';
import { fetchPackage } from './registry.js';
import { queryVulnerabilities } from './osv.js';
import { analyzeFiles, typosquatFindings } from '../scanner/analyze.js';
import { ArchiveError, LIMITS, readTgz } from '../scanner/archive.js';
import { riskScore, SEVERITIES, SUPPLY_RULES } from '../scanner/rules.js';

const TARBALL_TIMEOUT_MS = 20_000;
const MAX_FINDINGS = 500;
const running = new Set(); // in-flight scan promises (tests can await them)

function skipped(message, pkg = null) {
  return { ruleId: 'SCAN_SKIPPED', severity: SUPPLY_RULES.SCAN_SKIPPED.severity, package: pkg, file: null, line: null, snippet: null, message };
}

/** Compare a downloaded tarball with the registry's published hash. true / false / null (no hash). */
export function verifyIntegrity(buf, dist) {
  if (dist?.integrity) {
    // Format: "sha512-<base64>" (possibly several, space-separated). Use the strongest we support.
    const entries = dist.integrity.split(/\s+/).map((e) => e.split(/-(.+)/)).filter(([algo, b64]) => b64 && ['sha512', 'sha384', 'sha256', 'sha1'].includes(algo));
    entries.sort((a, b) => b[0].localeCompare(a[0]));
    if (entries.length) {
      const [algo, expected] = entries[0];
      return crypto.createHash(algo).update(buf).digest('base64') === expected;
    }
  }
  if (dist?.shasum) return crypto.createHash('sha1').update(buf).digest('hex') === dist.shasum.toLowerCase();
  return null;
}

function track(promise) {
  running.add(promise);
  promise.finally(() => running.delete(promise));
  return promise;
}

/** Tests only: wait for all background scans to finish. */
export function waitForScans() {
  return Promise.allSettled([...running]);
}

async function complete(scanId, findings, summaryExtra) {
  // Keep the most severe findings if there are too many.
  const ordered = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  const kept = ordered.slice(0, MAX_FINDINGS);
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, kept.filter((f) => f.severity === s).length]));
  await scans.insertFindings(scanId, kept);
  await scans.finish(scanId, {
    riskScore: riskScore(kept),
    summary: { ...summaryExtra, counts, totalFindings: kept.length, truncated: findings.length > MAX_FINDINGS },
  });
}

async function runSafely(scanId, work) {
  try {
    await scans.markRunning(scanId);
    await work();
  } catch (err) {
    console.error(`[scan ${scanId}] failed:`, err);
    await scans.fail(scanId, err?.message ?? 'Scan failed').catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Project scan: typosquat + OSV + tarball analysis for every dependency
// ---------------------------------------------------------------------------

async function scanPackage(dep) {
  const findings = [...typosquatFindings(dep.name)];
  let info;
  try {
    info = await fetchPackage(dep.name);
  } catch (err) {
    findings.push(skipped(`Registry lookup failed (${err instanceof OutboundError ? err.code : 'ERROR'}); package not analysed`, dep.name));
    return { findings, resolved: null };
  }
  const version = semver.maxSatisfying(info.versions, dep.versionSpec);
  if (!version) {
    findings.push(skipped(`No published version matches ${dep.versionSpec}`, dep.name));
    return { findings, resolved: null };
  }
  const resolved = { name: dep.name, version };
  const dist = info.dist[version];
  if (!dist?.tarball) {
    findings.push(skipped(`No tarball published for ${version}`, dep.name));
    return { findings, resolved };
  }

  let tgz;
  try {
    tgz = await fetchBuffer(dist.tarball, { maxBytes: LIMITS.maxTotalBytes, timeoutMs: TARBALL_TIMEOUT_MS });
  } catch (err) {
    findings.push(skipped(err.code === 'TOO_LARGE' ? 'Tarball is larger than 20 MB; code not analysed' : `Tarball download failed (${err.code ?? 'ERROR'})`, dep.name));
    return { findings, resolved };
  }

  const integrity = verifyIntegrity(tgz, dist);
  if (integrity === false) {
    findings.push({ ruleId: 'INTEGRITY_MISMATCH', severity: SUPPLY_RULES.INTEGRITY_MISMATCH.severity, package: dep.name, file: null, line: null, snippet: null, message: `Downloaded tarball for ${dep.name}@${version} does not match the registry's integrity hash; not analysed` });
    return { findings, resolved };
  }
  if (integrity === null) findings.push(skipped(`No integrity hash published for ${version}; tarball could not be verified`, dep.name));

  try {
    const files = readTgz(tgz);
    findings.push(...analyzeFiles(files, { mode: 'package', pkg: `${dep.name}@${version}` }));
  } catch (err) {
    findings.push(skipped(err instanceof ArchiveError ? `Archive not analysed: ${err.message}` : 'Archive could not be read', dep.name));
  }
  return { findings, resolved };
}

export async function startProjectScan(project, deps) {
  const scan = await scans.create({ kind: 'project', projectId: project.id, target: `${project.name} (${deps.length} dependencies)` });
  track(new Promise((resolve) => setImmediate(resolve)).then(() => runSafely(scan.id, async () => {
    const perPackage = await mapLimit(deps, 5, scanPackage);
    const findings = perPackage.flatMap((p) => p.findings);
    const resolved = perPackage.map((p) => p.resolved).filter(Boolean);

    try {
      const vulns = await queryVulnerabilities(resolved);
      for (const [key, list] of vulns) {
        for (const v of list) {
          const aliases = v.aliases.length ? ` (${v.aliases.join(', ')})` : '';
          findings.push({ ruleId: 'OSV_VULNERABILITY', severity: v.severity, package: key, file: null, line: null, snippet: null, message: `${v.id}${aliases}: ${v.summary ?? 'known vulnerability'}` });
        }
      }
    } catch (err) {
      findings.push(skipped(`OSV.dev unavailable (${err.code ?? 'ERROR'}); known vulnerabilities not checked`));
    }

    await complete(scan.id, findings, { packages: deps.length, resolved: resolved.length });
  })));
  return scan;
}

// ---------------------------------------------------------------------------
// Text / skill scan: pasted text or an uploaded .zip
// ---------------------------------------------------------------------------

export async function startTextScan({ target, files }) {
  const scan = await scans.create({ kind: 'text', target });
  track(new Promise((resolve) => setImmediate(resolve)).then(() => runSafely(scan.id, async () => {
    const findings = analyzeFiles(files, { mode: 'text', pkg: null });
    await complete(scan.id, findings, { files: files.length });
  })));
  return scan;
}
