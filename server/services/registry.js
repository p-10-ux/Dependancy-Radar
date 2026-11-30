// npm registry client. Fetches a package document and keeps only what the checker and scanner need.
import { config } from '../config/env.js';
import { fetchJson } from '../lib/outbound.js';

export const REGISTRY_TIMEOUT_MS = 8000;

/** "@scope/name" must be sent as "@scope%2fname"; plain names are already URL-safe (validated). */
export function packageUrl(name) {
  return `${config.registryUrl}/${name.replace('/', '%2f')}`;
}

/**
 * Returns { latestVersion, versions, deprecated, deprecatedVersions, publishedAt, dist }
 * where dist maps version -> { tarball, integrity, shasum } (used by the scanner).
 * Throws OutboundError (NOT_FOUND, TIMEOUT, NETWORK, ...).
 */
export async function fetchPackage(name) {
  const doc = await fetchJson(packageUrl(name), { timeoutMs: REGISTRY_TIMEOUT_MS });
  const versionsObj = doc && typeof doc.versions === 'object' && doc.versions ? doc.versions : {};
  const versions = Object.keys(versionsObj);
  const latestVersion = typeof doc?.['dist-tags']?.latest === 'string' ? doc['dist-tags'].latest : null;

  const deprecatedVersions = {};
  const dist = {};
  for (const [v, manifest] of Object.entries(versionsObj)) {
    if (typeof manifest?.deprecated === 'string' && manifest.deprecated) deprecatedVersions[v] = manifest.deprecated.slice(0, 500);
    if (manifest?.dist?.tarball) {
      dist[v] = { tarball: manifest.dist.tarball, integrity: manifest.dist.integrity ?? null, shasum: manifest.dist.shasum ?? null };
    }
  }
  const publishedAt = latestVersion && typeof doc?.time?.[latestVersion] === 'string' ? doc.time[latestVersion] : null;

  return {
    latestVersion,
    versions,
    deprecated: latestVersion ? deprecatedVersions[latestVersion] ?? null : null,
    deprecatedVersions,
    publishedAt,
    dist,
  };
}
