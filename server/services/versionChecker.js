// Version checker: compares each dependency's version spec with the latest version on npm.
import semver from 'semver';
import * as cache from '../repositories/packageVersionRepository.js';
import { mapLimit, OutboundError } from '../lib/outbound.js';
import { fetchPackage } from './registry.js';

export const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const MAX_CONCURRENT = 5;
export const STATUSES = ['up_to_date', 'minor_behind', 'major_behind', 'deprecated', 'unknown'];

/**
 * Decide a dependency's status from its spec and the cached registry data.
 * - resolved = highest published version the spec allows (semver.maxSatisfying)
 * - deprecated wins over everything (the resolved version itself is deprecated)
 * - major_behind: latest has a higher major; minor_behind: same major but newer minor/patch
 */
export function computeStatus(versionSpec, pkg) {
  const base = { resolvedVersion: null, latestVersion: pkg?.latestVersion ?? null, deprecated: null, checkedAt: pkg?.checkedAt ?? null };
  if (!pkg || !pkg.latestVersion || !semver.valid(pkg.latestVersion)) {
    return { ...base, status: 'unknown', reason: pkg?.fetchError ?? (pkg ? 'no latest version' : 'not checked yet') };
  }
  const resolved = semver.maxSatisfying(pkg.versions, versionSpec);
  if (!resolved) return { ...base, status: 'unknown', reason: 'no published version matches this range' };

  const deprecated = pkg.deprecatedVersions?.[resolved] ?? null;
  const result = { ...base, resolvedVersion: resolved, deprecated };
  if (deprecated) return { ...result, status: 'deprecated', reason: deprecated };
  if (semver.major(pkg.latestVersion) > semver.major(resolved)) return { ...result, status: 'major_behind', reason: null };
  if (semver.lt(resolved, pkg.latestVersion)) return { ...result, status: 'minor_behind', reason: null };
  return { ...result, status: 'up_to_date', reason: null };
}

function isFresh(row, now) {
  return row && now - new Date(row.checkedAt).getTime() < CACHE_TTL_MS;
}

/**
 * Make sure every name has fresh cache data (fetching stale/missing ones, ≤5 at a time).
 * Registry failures never throw: network errors keep the old cache row (if any), 404s are cached as NOT_FOUND.
 * Returns { rows: Map(name -> row), stats: { fetched, cached, failed } }.
 */
export async function refreshPackages(names, { now = Date.now(), force = false } = {}) {
  const unique = [...new Set(names)];
  const rows = await cache.findByNames(unique);
  const stale = unique.filter((n) => force || !isFresh(rows.get(n), now));
  const stats = { fetched: 0, cached: unique.length - stale.length, failed: 0 };

  await mapLimit(stale, MAX_CONCURRENT, async (name) => {
    try {
      const info = await fetchPackage(name);
      rows.set(name, await cache.upsert({ name, ...info, fetchError: null }));
      stats.fetched += 1;
    } catch (err) {
      stats.failed += 1;
      if (err instanceof OutboundError && err.code === 'NOT_FOUND') {
        rows.set(name, await cache.upsert({ name, latestVersion: null, versions: [], deprecated: null, deprecatedVersions: {}, publishedAt: null, fetchError: 'NOT_FOUND' }));
      } else if (!rows.has(name)) {
        // Registry down / timeout and nothing cached: report unknown, cache nothing so we retry next time.
        rows.set(name, { name, latestVersion: null, versions: [], deprecatedVersions: {}, checkedAt: null, fetchError: err.code ?? 'ERROR' });
      }
      if (!(err instanceof OutboundError)) console.error('[versions] unexpected error for', name, err);
    }
  });
  return { rows, stats };
}

/** Status for each dependency. With fetch=false only the cache is used (no network). */
export async function checkDependencies(deps, { fetch = true, force = false } = {}) {
  const names = deps.map((d) => d.name);
  const { rows, stats } = fetch ? await refreshPackages(names, { force }) : { rows: await cache.findByNames(names), stats: null };
  const results = deps.map((d) => ({
    dependencyId: d.id,
    name: d.name,
    versionSpec: d.versionSpec,
    depType: d.depType,
    ...computeStatus(d.versionSpec, rows.get(d.name)),
  }));
  const counts = Object.fromEntries(STATUSES.map((s) => [s, results.filter((r) => r.status === s).length]));
  return { results, counts, stats };
}
