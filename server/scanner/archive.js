// In-memory readers for .tgz (npm tarballs) and .zip files. Nothing is written to disk and
// nothing is executed. Hard caps stop zip bombs and oversized packages.
import zlib from 'node:zlib';

export const LIMITS = {
  maxTotalBytes: 20 * 1024 * 1024, // 20 MB uncompressed per archive
  maxFileBytes: 2 * 1024 * 1024, // 2 MB per file (bigger files are listed but not read)
  maxEntries: 5000,
};

export class ArchiveError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // TOO_LARGE | CORRUPT | UNSUPPORTED
  }
}

function readString(buf, start, len) {
  const end = buf.indexOf(0, start);
  return buf.toString('utf8', start, end === -1 || end > start + len ? start + len : end);
}

/**
 * Gunzip + untar. Returns [{ path, size, data: Buffer|null, skipped?: 'too_large' }].
 * Only regular files are returned; links and directories are ignored.
 */
export function readTgz(gzBuffer, limits = LIMITS) {
  let tar;
  try {
    tar = zlib.gunzipSync(gzBuffer, { maxOutputLength: limits.maxTotalBytes });
  } catch (err) {
    if (err.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) throw new ArchiveError('TOO_LARGE', `Unpacked size exceeds ${limits.maxTotalBytes} bytes`);
    throw new ArchiveError('CORRUPT', 'Not a valid gzip file');
  }

  const files = [];
  let offset = 0;
  let longName = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break; // end-of-archive marker
    const size = parseInt(readString(header, 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new ArchiveError('CORRUPT', 'Bad tar header');
    const type = String.fromCharCode(header[156] || 48); // '\0' counts as a regular file
    const prefix = readString(header, 345, 155);
    let name = readString(header, 0, 100);
    if (prefix) name = `${prefix}/${name}`;
    const dataStart = offset + 512;
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'L') { longName = readString(data, 0, data.length); continue; } // GNU long name
    if (type === 'x') { // PAX extended header: may carry the real path
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8'));
      if (m) longName = m[1];
      continue;
    }
    if (type === 'g') continue;
    if (longName) { name = longName; longName = null; }
    if (type !== '0' && type !== '7') continue; // regular files only

    if (files.length >= limits.maxEntries) throw new ArchiveError('TOO_LARGE', `More than ${limits.maxEntries} files`);
    files.push(size > limits.maxFileBytes
      ? { path: name, size, data: null, skipped: 'too_large' }
      : { path: name, size, data: Buffer.from(data) });
  }
  return files;
}

/**
 * Read a .zip from memory (stored or deflated entries). Returns the same shape as readTgz.
 */
export function readZip(buf, limits = LIMITS) {
  // End of central directory: last 22+ bytes, signature 0x06054b50 (search back over a comment).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ArchiveError('CORRUPT', 'Not a valid zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  if (count > limits.maxEntries) throw new ArchiveError('TOO_LARGE', `More than ${limits.maxEntries} files`);

  const files = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) throw new ArchiveError('CORRUPT', 'Bad zip central directory');
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const size = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue; // directory
    if (size > limits.maxFileBytes) { files.push({ path: name, size, data: null, skipped: 'too_large' }); continue; }
    total += size;
    if (total > limits.maxTotalBytes) throw new ArchiveError('TOO_LARGE', `Unpacked size exceeds ${limits.maxTotalBytes} bytes`);

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) throw new ArchiveError('CORRUPT', 'Bad zip local header');
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(start, start + compSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: limits.maxFileBytes });
      } catch {
        throw new ArchiveError('CORRUPT', `Cannot inflate ${name}`);
      }
    } else throw new ArchiveError('UNSUPPORTED', `Unsupported zip compression method ${method} for ${name}`);
    files.push({ path: name, size, data });
  }
  return files;
}

/** Heuristic: a file is binary if its first 8 KB contain a NUL byte. */
export function isBinary(data) {
  return data.subarray(0, 8192).includes(0);
}
