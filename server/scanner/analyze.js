// Static analysis helpers. Every function here only reads text/bytes and returns findings.
import {
  BINARY_RULE, CODE_EXTENSIONS, CODE_RULES, ENTROPY_RULE, INSTALL_SCRIPT_HOOKS, KNOWN_HOSTS,
  MANIFEST_RULES, SKIP_CODE_FILES, SUPPLY_RULES, TEXT_EXTENSIONS, TEXT_RULES,
} from './rules.js';
import { isBinary } from './archive.js';
import { POPULAR_PACKAGES } from './popularPackages.js';

const MAX_PER_RULE_PER_FILE = 3;
const SNIPPET_LENGTH = 160;

/** Make invisible characters visible in snippets, e.g. "​" -> "<U+200B>". */
function visible(text) {
  return text.replace(/[​-‏⁠-⁤﻿‪-‮⁦-⁩]/g, (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);
}

function snippetAround(line, index) {
  const start = Math.max(0, index - 40);
  let s = line.slice(start, start + SNIPPET_LENGTH);
  if (start > 0) s = `…${s}`;
  if (start + SNIPPET_LENGTH < line.length) s = `${s}…`;
  return visible(s.trim());
}

function finding(rule, { severity, file, line, snippet, message, pkg }) {
  return {
    ruleId: rule.id ?? rule,
    severity: severity ?? rule.severity,
    package: pkg ?? null,
    file: file ?? null,
    line: line ?? null,
    snippet: snippet ?? null,
    message,
  };
}

function hostIsKnown(host) {
  const h = host.toLowerCase();
  return KNOWN_HOSTS.some((k) => h === k || h.endsWith(`.${k}`));
}

/** Shannon entropy in bits per character. */
export function entropy(s) {
  const counts = new Map();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Run line-based regex rules over a text. */
function runLineRules(rules, text, { file, pkg }) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (const rule of rules) {
    let hits = 0;
    for (let i = 0; i < lines.length && hits < MAX_PER_RULE_PER_FILE; i++) {
      const m = rule.pattern.exec(lines[i]);
      if (!m || rule.ignore?.test(m[0])) continue;
      let message = rule.message;
      if (rule.hostGroup) {
        const host = m[rule.hostGroup];
        if (!host || hostIsKnown(host)) continue;
        if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) continue; // raw IPs are reported by PKG_RAW_IP
        message = `${rule.message} ${host}`;
      }
      hits += 1;
      out.push(finding(rule, { file, line: i + 1, snippet: snippetAround(lines[i], m.index), message, pkg }));
    }
  }
  return out;
}

export function analyzeCode(text, { file, pkg } = {}) {
  const out = runLineRules(CODE_RULES, text, { file, pkg });

  // High-entropy string literals (skipping anything already caught as a long blob).
  const lines = text.split(/\r?\n/);
  let hits = 0;
  const literal = new RegExp(`(['"\`])([^'"\`\\s]{${ENTROPY_RULE.minLength},${ENTROPY_RULE.maxLength}})\\1`, 'g');
  for (let i = 0; i < lines.length && hits < MAX_PER_RULE_PER_FILE; i++) {
    for (const m of lines[i].matchAll(literal)) {
      if (entropy(m[2]) >= ENTROPY_RULE.threshold) {
        hits += 1;
        out.push(finding(ENTROPY_RULE, { file, line: i + 1, snippet: snippetAround(lines[i], m.index), message: `High-randomness string (${entropy(m[2]).toFixed(1)} bits/char)`, pkg }));
        if (hits >= MAX_PER_RULE_PER_FILE) break;
      }
    }
  }
  return out;
}

export function analyzeManifest(text, { file = 'package.json', pkg } = {}) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    return [];
  }
  const scripts = manifest && typeof manifest.scripts === 'object' && manifest.scripts ? manifest.scripts : {};
  return INSTALL_SCRIPT_HOOKS.filter((hook) => typeof scripts[hook] === 'string').map((hook) =>
    finding({ id: 'PKG_INSTALL_SCRIPT', ...MANIFEST_RULES.PKG_INSTALL_SCRIPT }, {
      file, snippet: visible(`"${hook}": ${JSON.stringify(scripts[hook]).slice(0, SNIPPET_LENGTH)}`),
      message: `Runs a "${hook}" script on install`, pkg,
    }));
}

export function analyzeText(text, { file, pkg } = {}) {
  return runLineRules(TEXT_RULES, text, { file, pkg });
}

/**
 * Analyse the files of an unpacked archive.
 * mode 'package': npm tarball (manifest + code rules + binaries)
 * mode 'text':    uploaded skill/zip (text rules on every text file, plus code rules on scripts)
 */
export function analyzeFiles(files, { mode, pkg }) {
  const out = [];
  for (const f of files) {
    const display = mode === 'package' ? f.path.replace(/^package\//, '') : f.path;
    if (!f.data) {
      out.push(finding({ id: 'SCAN_SKIPPED', ...SUPPLY_RULES.SCAN_SKIPPED }, { file: display, message: `Skipped: file is larger than 2 MB (${f.size} bytes)`, pkg }));
      continue;
    }
    if (isBinary(f.data)) {
      if (BINARY_RULE.executableExtensions.test(display) || !BINARY_RULE.allowedBinaryExtensions.test(display)) {
        out.push(finding(BINARY_RULE, { file: display, message: `Binary file (${f.size} bytes)`, pkg }));
      }
      continue;
    }
    if (BINARY_RULE.executableExtensions.test(display)) {
      out.push(finding(BINARY_RULE, { file: display, message: 'Native/executable file extension', pkg }));
    }
    const text = f.data.toString('utf8');
    if (SKIP_CODE_FILES.test(display)) continue;
    if (mode === 'package') {
      if (display === 'package.json') out.push(...analyzeManifest(text, { file: display, pkg }));
      if (CODE_EXTENSIONS.test(display)) out.push(...analyzeCode(text, { file: display, pkg }));
    } else {
      if (TEXT_EXTENSIONS.test(display)) out.push(...analyzeText(text, { file: display, pkg }));
      if (CODE_EXTENSIONS.test(display)) out.push(...analyzeCode(text, { file: display, pkg }));
    }
  }
  return out;
}

/** Levenshtein distance with an early exit once it exceeds `max`. */
export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const POPULAR_SET = new Set(POPULAR_PACKAGES);

/**
 * Typosquat check: distance ≤ 2 from a popular package (≤ 1 for names of 4–5 characters,
 * skipped below 4 characters, where nearly every short name is "close" to another).
 */
export function typosquatMatch(name) {
  if (POPULAR_SET.has(name) || name.length < 4) return null;
  const max = name.length <= 5 ? 1 : 2;
  let best = null;
  for (const popular of POPULAR_PACKAGES) {
    const d = editDistance(name, popular, max);
    if (d >= 1 && d <= max && (!best || d < best.distance)) best = { popular, distance: d };
  }
  return best;
}

export function typosquatFindings(name) {
  const m = typosquatMatch(name);
  return m ? [finding({ id: 'TYPOSQUAT', ...SUPPLY_RULES.TYPOSQUAT }, {
    pkg: name, message: `"${name}" is ${m.distance} edit${m.distance > 1 ? 's' : ''} away from the popular package "${m.popular}"`,
  })] : [];
}
