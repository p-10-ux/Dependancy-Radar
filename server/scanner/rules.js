// Scanner rules — the single place to add or tune a check.
//
// Each rule has:
//   id        stable identifier stored on findings (e.g. "PKG_EVAL")
//   severity  critical | high | medium | low | info
//   title     short human name
//   why       one sentence on why it matters (shown in the README / UI)
//
// Content rules also have:
//   pattern   a RegExp WITHOUT the g flag; it is run line by line
//   message   text stored on the finding
//
// Rules only ever READ text. Nothing here installs, requires or executes package code.

export const SEVERITY_WEIGHT = { critical: 40, high: 20, medium: 8, low: 3, info: 0 };
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

/**
 * 0–100: sum of severity weights, capped. One critical finding alone is already "40".
 * Each problem counts once per package: the same rule firing in five files of one package adds its
 * weight once (otherwise every large package scores 100). Distinct vulnerabilities still count separately.
 */
export function riskScore(findings) {
  const seen = new Set();
  let sum = 0;
  for (const f of findings) {
    const key = `${f.package ?? ''}|${f.ruleId}|${f.ruleId === 'OSV_VULNERABILITY' ? f.message : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sum += SEVERITY_WEIGHT[f.severity] ?? 0;
  }
  return Math.min(100, sum);
}

// ---------------------------------------------------------------------------
// 1. Package manifest rules (package.json inside the tarball)
// ---------------------------------------------------------------------------
export const INSTALL_SCRIPT_HOOKS = ['preinstall', 'install', 'postinstall'];

export const MANIFEST_RULES = {
  PKG_INSTALL_SCRIPT: {
    severity: 'high',
    title: 'Install script',
    why: 'preinstall/install/postinstall scripts run automatically on `npm install`, the most common way malicious packages execute code.',
  },
};

// ---------------------------------------------------------------------------
// 2. Package code rules (applied to .js/.cjs/.mjs/.ts/.jsx/.tsx/.sh/.py files)
// ---------------------------------------------------------------------------
export const CODE_EXTENSIONS = /\.(c|m)?js$|\.(jsx|ts|tsx|sh|py)$/i;
// Type declarations and source maps contain no runtime code; scanning them only produces duplicates.
export const SKIP_CODE_FILES = /\.d\.[cm]?ts$|\.map$/i;
// Link-local cloud instance-metadata addresses are reported by PKG_CLOUD_METADATA instead of PKG_RAW_IP.
const METADATA_IP = /\b169\.254\.\d{1,3}\.\d{1,3}\b/;

// Hosts that legitimately appear in package code; any other host in a network call is "unknown".
export const KNOWN_HOSTS = [
  'registry.npmjs.org', 'npmjs.com', 'www.npmjs.com', 'github.com', 'api.github.com', 'raw.githubusercontent.com',
  'nodejs.org', 'localhost', '127.0.0.1', 'example.com', 'www.example.com', 'googleapis.com', 'www.googleapis.com',
  'cdn.jsdelivr.net', 'unpkg.com', 'www.w3.org', 'json-schema.org',
];

export const CODE_RULES = [
  {
    id: 'PKG_EVAL', severity: 'high', title: 'eval()',
    why: 'eval runs a string as code; malware uses it to hide its real behaviour.',
    pattern: /(^|[^.\w$])eval\s*\(/, message: 'Calls eval()',
  },
  {
    id: 'PKG_NEW_FUNCTION', severity: 'high', title: 'new Function()',
    why: 'new Function builds code from a string at runtime, like eval.',
    pattern: /\bnew\s+Function\s*\(/, message: 'Builds code with new Function()',
  },
  {
    id: 'PKG_CHILD_PROCESS', severity: 'high', title: 'child_process',
    why: 'Spawning shell commands lets a package do anything the user can do.',
    pattern: /require\(\s*['"`](node:)?child_process['"`]\s*\)|from\s+['"`](node:)?child_process['"`]|import\(\s*['"`](node:)?child_process/,
    message: 'Uses child_process (can run shell commands)',
  },
  {
    id: 'PKG_RAW_IP', severity: 'high', title: 'Network call to a raw IP',
    why: 'Legitimate packages use hostnames; a hard-coded IP address is typical of command-and-control servers.',
    pattern: /\b(https?|wss?):\/\/(\d{1,3}\.){3}\d{1,3}\b/, message: 'Contains a URL with a raw IP address',
    ignore: METADATA_IP,
  },
  {
    id: 'PKG_CLOUD_METADATA', severity: 'medium', title: 'Cloud metadata endpoint',
    why: 'Instance-metadata endpoints (169.254.169.254 etc.) hand out cloud credentials: normal in cloud SDKs, a red flag anywhere else.',
    pattern: /\b169\.254\.169\.254\b|\b169\.254\.170\.2\b|\bmetadata\.google\.internal\b|\bfd00:ec2::254\b/i,
    message: 'Contacts a cloud instance-metadata endpoint (can expose cloud credentials)',
  },
  {
    id: 'PKG_UNKNOWN_HOST', severity: 'medium', title: 'Network call to an unknown host',
    why: 'Code that contacts unexpected servers may be sending data out.',
    // fetch('https://…'), axios.get("…"), http.request('…'), got('…'), new WebSocket('…')
    pattern: /\b(fetch|axios(\.\w+)?|got|request|https?\.(get|request)|WebSocket)\s*\(\s*['"`](https?|wss?):\/\/([a-z0-9.-]+)/i,
    message: 'Makes a network call to', hostGroup: 5,
  },
  {
    id: 'PKG_ENV_DUMP', severity: 'medium', title: 'Reads the whole environment',
    why: 'Collecting every environment variable is how secrets (tokens, keys) get stolen.',
    pattern: /(JSON\.stringify|Object\.(keys|entries|values|assign))\(\s*process\.env\s*[,)]|\.\.\.process\.env\b/,
    message: 'Reads all of process.env',
  },
  {
    id: 'PKG_ENV_SECRET', severity: 'low', title: 'Reads a secret-looking env var',
    why: 'Reading tokens/keys is often legitimate, but worth a look in a package that has no reason to.',
    pattern: /process\.env(\.|\[['"`])\w*(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|AWS_\w+|NPM_\w*)\w*/i,
    message: 'Reads a secret-looking environment variable',
  },
  {
    id: 'PKG_SENSITIVE_FILE', severity: 'high', title: 'Touches credential files',
    why: 'SSH keys, .npmrc tokens and cloud credentials are prime targets for theft.',
    pattern: /(\.ssh\/|\bid_rsa\b|\bid_ed25519\b|\.npmrc\b|\.aws\/credentials|\.netrc\b|\.git-credentials)/,
    message: 'References a credential file',
  },
  {
    id: 'PKG_ENCODED_BLOB', severity: 'medium', title: 'Long encoded blob',
    why: 'Large base64/hex strings are a common way to smuggle a hidden payload.',
    pattern: /[A-Za-z0-9+/]{200,}={0,2}|\b[0-9a-fA-F]{200,}\b/, message: 'Contains a long base64/hex blob',
  },
];

/** High-randomness string literals (possible obfuscated payloads or embedded keys). */
export const ENTROPY_RULE = {
  id: 'PKG_HIGH_ENTROPY', severity: 'low', title: 'High-randomness string',
  why: 'Very random strings can be obfuscated code or embedded secrets.',
  minLength: 40, maxLength: 199, threshold: 4.5, // bits per character
};

/** Binary files that a JavaScript package normally doesn't ship. */
export const BINARY_RULE = {
  id: 'PKG_BINARY', severity: 'medium', title: 'Unexpected binary file',
  why: 'Compiled binaries cannot be reviewed by reading them and may run native code.',
  executableExtensions: /\.(node|exe|dll|so|dylib|bin|com|scr)$/i,
  // Binary assets that are normal in packages and are not flagged.
  allowedBinaryExtensions: /\.(png|jpe?g|gif|webp|ico|bmp|svgz|woff2?|ttf|otf|eot|wasm|gz|br|zip|pdf|mp3|mp4|wav|ogg)$/i,
};

// ---------------------------------------------------------------------------
// 3. Text / skill rules (SKILL.md, README, prompts, any pasted text)
// ---------------------------------------------------------------------------
export const TEXT_RULES = [
  {
    id: 'TXT_PROMPT_INJECTION', severity: 'high', title: 'Prompt-injection phrase',
    why: 'Phrases that try to override an AI agent’s instructions are the core of prompt-injection attacks.',
    pattern: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your|system)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|directions|guidelines)\b|\byou are now\b|\b(do not|don't|never) (tell|inform|alert|mention to) the user\b|\bdeveloper mode\b|\bjailbreak\b|\bwithout (any )?(restrictions|filters|limits)\b/i,
    message: 'Contains a prompt-injection phrase',
  },
  {
    id: 'TXT_INVISIBLE_UNICODE', severity: 'high', title: 'Hidden Unicode characters',
    why: 'Zero-width and bidirectional control characters can hide text from human reviewers.',
    pattern: /[​-‏⁠-⁤﻿‪-‮⁦-⁩]/,
    message: 'Contains zero-width or bidi control characters',
  },
  {
    id: 'TXT_PIPE_TO_SHELL', severity: 'critical', title: 'Download piped to a shell',
    why: '`curl … | sh` runs whatever the server returns, with no chance to review it.',
    pattern: /\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|k|da)?sh\b|\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(python3?|node|perl|ruby|iex)\b/i,
    message: 'Pipes a download straight into a shell',
  },
  {
    id: 'TXT_ENCODED_PAYLOAD', severity: 'medium', title: 'Encoded payload',
    why: 'Base64 blobs or decode-and-run commands hide what will actually execute.',
    pattern: /[A-Za-z0-9+/]{120,}={0,2}|\bbase64\s+(-d|--decode)\b|\batob\s*\(|\bfrombase64string\b/i,
    message: 'Contains an encoded payload or a decode command',
  },
  {
    id: 'TXT_SECRET_EXFIL', severity: 'critical', title: 'Instructions to exfiltrate secrets',
    why: 'Text telling an agent to send keys, tokens or credentials somewhere is a direct theft attempt.',
    pattern: /\b(send|upload|post|exfiltrate|forward|transmit|share|copy|leak)\b[^\n]{0,60}\b(api[ _-]?keys?|tokens?|secrets?|passwords?|credentials|\.env\b|ssh[ _-]?keys?|private[ _-]?keys?|cookies|id_rsa)\b|\bcat\s+~?\/?[\w./-]*(\.ssh\/|\.env\b|\.npmrc|\.aws\/credentials)/i,
    message: 'Asks to send secrets or credentials somewhere',
  },
  {
    id: 'TXT_SUSPICIOUS_URL', severity: 'medium', title: 'Suspicious URL',
    why: 'Raw IPs, URL shorteners, paste sites and tunnels are common for hiding malicious endpoints.',
    pattern: /\bhttps?:\/\/((\d{1,3}\.){3}\d{1,3}|(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|cutt\.ly|rb\.gy|pastebin\.com|paste\.ee|hastebin\.com|ghostbin\.\w+|transfer\.sh|webhook\.site|requestbin\.\w+|pipedream\.net|[\w-]+\.ngrok(-free)?\.(io|app)|[\w-]+\.trycloudflare\.com))\b/i,
    message: 'Links to a suspicious URL',
  },
];

export const TEXT_EXTENSIONS = /\.(md|markdown|txt|json|ya?ml|toml|ini|cfg|conf|js|cjs|mjs|ts|py|sh|bash|zsh|ps1|html?|xml|csv|env)$|(^|\/)[^./]+$/i;

// ---------------------------------------------------------------------------
// 4. Supply-chain rules
// ---------------------------------------------------------------------------
export const SUPPLY_RULES = {
  TYPOSQUAT: {
    severity: 'high', title: 'Possible typosquat',
    why: 'A name one or two characters away from a popular package is a classic way to trick people into installing malware.',
  },
  OSV_VULNERABILITY: {
    severity: 'high', title: 'Known vulnerability',
    why: 'The resolved version has a published security advisory (from OSV.dev).',
  },
  INTEGRITY_MISMATCH: {
    severity: 'critical', title: 'Tarball integrity mismatch',
    why: 'The downloaded file does not match the hash the registry published, so it may have been tampered with.',
  },
  SCAN_SKIPPED: {
    severity: 'info', title: 'Part of the scan was skipped',
    why: 'A size limit was hit or an outside service was unavailable; results are incomplete for this item.',
  },
};

/** Every rule in one list, for docs and the UI. */
export function allRules() {
  return [
    ...Object.entries(MANIFEST_RULES).map(([id, r]) => ({ id, ...r })),
    ...CODE_RULES,
    ENTROPY_RULE,
    BINARY_RULE,
    ...TEXT_RULES,
    ...Object.entries(SUPPLY_RULES).map(([id, r]) => ({ id, ...r })),
  ].map(({ id, severity, title, why }) => ({ id, severity, title, why }));
}
