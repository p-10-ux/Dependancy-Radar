// A fake for outbound HTTP (npm registry, OSV). Tests register responses by URL; anything
// unregistered fails like a network error, so a test can never silently hit the internet.
import { setOutboundFetch } from '../server/lib/outbound.js';

export function installFakeOutbound() {
  const routes = new Map(); // url -> () => Response | Promise<Response>
  const calls = [];

  setOutboundFetch(async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body });
    const handler = routes.get(url);
    if (!handler) throw new TypeError(`fake outbound: no route for ${url}`);
    return handler(init);
  });

  return {
    calls,
    json(url, body, status = 200) {
      routes.set(url, () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    },
    handler(url, fn) {
      routes.set(url, fn);
    },
    status(url, status) {
      routes.set(url, () => new Response('{}', { status }));
    },
    clear() {
      routes.clear();
      calls.length = 0;
    },
    uninstall() {
      setOutboundFetch();
    },
  };
}

/** Minimal npm registry document. versions: { "1.0.0": { deprecated?: "msg" } } */
export function packument(name, latest, versions, extra = {}) {
  const v = {};
  for (const [ver, meta] of Object.entries(versions)) {
    v[ver] = { name, version: ver, dist: { tarball: `https://registry.npmjs.org/${name}/-/${name}-${ver}.tgz`, integrity: null }, ...meta };
  }
  return { name, 'dist-tags': { latest }, versions: v, time: { [latest]: '2026-01-15T10:00:00.000Z' }, ...extra };
}
