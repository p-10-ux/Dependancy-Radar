// Every request to an outside service (npm registry, OSV.dev) goes through here, so that:
// - each one has a timeout,
// - failures become an OutboundError with a short code instead of crashing a request,
// - tests can swap in a fake fetch (setOutboundFetch) and never touch the internet.

const defaultFetch = (...args) => globalThis.fetch(...args);
let impl = defaultFetch;

/** Tests only: replace the fetch used for outbound calls. Pass nothing to restore the real one. */
export function setOutboundFetch(fn) {
  impl = fn ?? defaultFetch;
}

export class OutboundError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'OutboundError';
    this.code = code; // TIMEOUT | NETWORK | NOT_FOUND | HTTP_<status> | BAD_JSON | TOO_LARGE
  }
}

async function send(url, { timeoutMs = 8000, ...init }) {
  let res;
  try {
    res = await impl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new OutboundError('TIMEOUT', `Timed out after ${timeoutMs} ms: ${url}`);
    }
    throw new OutboundError('NETWORK', `Network error for ${url}: ${err?.message ?? err}`);
  }
  if (res.status === 404) throw new OutboundError('NOT_FOUND', `Not found: ${url}`);
  if (!res.ok) throw new OutboundError(`HTTP_${res.status}`, `HTTP ${res.status} from ${url}`);
  return res;
}

export async function fetchJson(url, options = {}) {
  const res = await send(url, { ...options, headers: { accept: 'application/json', ...options.headers } });
  try {
    return await res.json();
  } catch {
    throw new OutboundError('BAD_JSON', `Invalid JSON from ${url}`);
  }
}

/** Download a binary body, refusing anything larger than maxBytes (checked while streaming). */
export async function fetchBuffer(url, { maxBytes, ...options } = {}) {
  const res = await send(url, options);
  const declared = Number(res.headers.get('content-length'));
  if (maxBytes && declared > maxBytes) throw new OutboundError('TOO_LARGE', `${url} is ${declared} bytes (limit ${maxBytes})`);
  if (!res.body) return Buffer.from(await res.arrayBuffer());

  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of res.body) {
      total += chunk.byteLength;
      if (maxBytes && total > maxBytes) throw new OutboundError('TOO_LARGE', `${url} exceeds ${maxBytes} bytes`);
      chunks.push(Buffer.from(chunk));
    }
  } catch (err) {
    if (err instanceof OutboundError) throw err;
    throw new OutboundError(err?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK', `Download failed for ${url}`);
  }
  return Buffer.concat(chunks);
}

/** Run fn over items with at most `limit` running at once. Results keep input order. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
