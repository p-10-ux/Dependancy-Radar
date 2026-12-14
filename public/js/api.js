// Thin fetch wrapper for the Dependency Radar API.
// - Sends/receives JSON, returns the parsed `{ data, meta }` body (or null for 204).
// - Turns `{ error: { code, message, fields } }` responses into ApiError.
// - Supports AbortController so a newer request can cancel an older one.

export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export async function api(path, { method = 'GET', body, signal } = {}) {
  const init = { method, headers: { accept: 'application/json' }, signal };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (isAbort(err)) throw err;
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Is it running?');
  }

  if (res.status === 204) return null;
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/') && window.location.pathname !== '/') {
      window.location.assign(`/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    const e = json?.error ?? {};
    throw new ApiError(res.status, e.code ?? `HTTP_${res.status}`, e.message ?? `Request failed (${res.status})`, e.fields);
  }
  return json;
}

export function isAbort(err) {
  return err?.name === 'AbortError';
}

/** Returns a function that hands out a fresh AbortSignal and aborts the previous one. */
export function latestOnly() {
  let controller;
  return () => {
    controller?.abort();
    controller = new AbortController();
    return controller.signal;
  };
}
