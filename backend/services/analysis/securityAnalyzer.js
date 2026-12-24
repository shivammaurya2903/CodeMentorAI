/**
 * Security Analyzer Service (deterministic static rules).
 *
 * Design requirements:
 * - Rules are evaluated per line with fresh regex instances so repeated scans
 *   and repeated matches on the same line are deterministic (no shared `lastIndex`).
 * - Evidence is redacted before being returned or stored.
 * - Every finding carries a stable rule id and an explicit confidence level.
 * - Patterns avoid the broad "any long string is a secret" heuristics that
 *   caused false positives; secret detection is delegated to lib/redaction.
 */

const { scanSecrets, redactSecrets } = require('../../lib/redaction');

const MAX_FINDINGS_PER_FILE = 200;
const MAX_EVIDENCE_CHARS = 200;

const STATIC_SECURITY_RULES = [
  {
    id: 'SEC_EVAL',
    title: 'Dangerous Code Execution (eval / Function constructor)',
    regex: /\b(?:eval\s*\(|new\s+Function\s*\()/i,
    severity: 'critical',
    confidence: 'high',
    cwe: 'CWE-95',
    owasp: 'A03:Injection',
    impact: 'Dynamic evaluation of strings as code can lead to remote code execution.',
    fix: 'Remove eval/new Function and use explicit parsing or dispatch tables.',
  },
  {
    id: 'SEC_INNER_HTML',
    title: 'Potential Cross-Site Scripting (XSS via innerHTML)',
    regex: /\.innerHTML\s*=/i,
    severity: 'high',
    confidence: 'medium',
    cwe: 'CWE-79',
    owasp: 'A03:Injection',
    impact: 'Assigning HTML to innerHTML can execute injected scripts when the value is attacker-controlled.',
    fix: 'Use textContent or sanitize HTML with a maintained sanitizer (e.g. DOMPurify).',
  },
  {
    id: 'SEC_OUTER_HTML',
    title: 'Potential Cross-Site Scripting (XSS via outerHTML)',
    regex: /\.outerHTML\s*=/i,
    severity: 'high',
    confidence: 'medium',
    cwe: 'CWE-79',
    owasp: 'A03:Injection',
    impact: 'Assigning HTML to outerHTML can execute injected scripts when the value is attacker-controlled.',
    fix: 'Use DOM APIs with text content or sanitize the HTML before assignment.',
  },
  {
    id: 'SEC_DOCUMENT_WRITE',
    title: 'Potential XSS via document.write',
    regex: /\bdocument\s*\.\s*write(?:ln)?\s*\(/i,
    severity: 'medium',
    confidence: 'medium',
    cwe: 'CWE-79',
    owasp: 'A03:Injection',
    impact: 'document.write can inject untrusted markup and blocks HTML parsing.',
    fix: 'Build DOM nodes with createElement/textContent instead of document.write.',
  },
  {
    id: 'SEC_PATH_TRAVERSAL',
    title: 'Potential Path Traversal in File Access',
    regex: /\bfs\.(?:readFile|writeFile|createReadStream|readFileSync|writeFileSync|unlink|rm)\s*\([^)]*(?:req\.(?:query|body|params)|request\.(?:query|body|params))/i,
    severity: 'high',
    confidence: 'medium',
    cwe: 'CWE-22',
    owasp: 'A01:Broken Access Control',
    impact: 'A user-controlled path can read or overwrite files outside the intended directory.',
    fix: 'Resolve the path, confirm it stays within an allowed root, and reject traversal segments.',
  },
  {
    id: 'SEC_CORS_WILDCARD',
    title: 'Insecure Permissive CORS Configuration',
    regex: /\b(?:origin\s*:\s*(?:true|['"]\*['"])|Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"])/i,
    severity: 'medium',
    confidence: 'medium',
    cwe: 'CWE-942',
    owasp: 'A05:Security Misconfiguration',
    impact: 'Allowing arbitrary origins can expose authenticated responses across sites.',
    fix: 'Allow-list explicit trusted origins and avoid credentialed wildcard CORS.',
  },
  {
    id: 'SEC_SQL_INJECTION',
    title: 'Potential SQL Injection via Unparameterized Query',
    regex: /\b(?:query|execute)\s*\(\s*[`'"][^`'"]*\$\{/i,
    severity: 'critical',
    confidence: 'medium',
    cwe: 'CWE-89',
    owasp: 'A03:Injection',
    impact: 'String interpolation of untrusted values into SQL can expose or corrupt data.',
    fix: 'Use parameterized queries or an ORM with bound parameters.',
  },
  {
    id: 'SEC_COMMAND_INJECTION',
    title: 'Potential Command Injection via Process Execution',
    regex: /\b(?:exec|execSync|spawn|spawnSync)\s*\(\s*[^)]*(?:req\.(?:query|body|params)|request\.(?:query|body|params)|userInput|user_input)/i,
    severity: 'critical',
    confidence: 'medium',
    cwe: 'CWE-78',
    owasp: 'A03:Injection',
    impact: 'User-controlled command input can execute arbitrary shell commands.',
    fix: 'Use argument-array process APIs and validate inputs against an allow-list.',
  },
  {
    id: 'SEC_TLS_REJECT_UNAUTHORIZED',
    title: 'TLS Certificate Verification Disabled',
    regex: /\brejectUnauthorized\s*:\s*false\b/i,
    severity: 'high',
    confidence: 'high',
    cwe: 'CWE-295',
    owasp: 'A02:Cryptographic Failures',
    impact: 'Disabling certificate verification enables man-in-the-middle attacks.',
    fix: 'Keep rejectUnauthorized enabled and configure a trusted CA bundle when needed.',
  },
  {
    id: 'SEC_WEAK_HASH',
    title: 'Weak Cryptographic Hash Algorithm',
    regex: /\bcreateHash\s*\(\s*['"](?:md[45]|sha1)['"]\s*\)/i,
    severity: 'medium',
    confidence: 'high',
    cwe: 'CWE-327',
    owasp: 'A02:Cryptographic Failures',
    impact: 'MD5/SHA-1 are broken for collision resistance and unsuitable for security-sensitive hashing.',
    fix: 'Use SHA-256/SHA-3 for integrity and a password KDF (bcrypt/scrypt/argon2) for passwords.',
  },
  {
    id: 'SEC_HARDCODED_JWT_SECRET',
    title: 'Suspicious Hardcoded Signing Secret',
    regex: /\b(?:jwt|session|csrf)[A-Za-z0-9_]*secret\s*[:=]\s*['"][^'"]{8,}['"]/i,
    severity: 'high',
    confidence: 'medium',
    cwe: 'CWE-798',
    owasp: 'A07:Identification and Authentication Failures',
    impact: 'Hardcoded signing secrets can be leaked through source control.',
    fix: 'Load signing secrets from environment variables or a secrets manager.',
  },
];

const SECRET_RULE_PREFIX = 'SECRET_';

function lineAndColumnFromIndex(content, index) {
  const safeIndex = Math.max(0, Math.min(Number(index) || 0, content.length));
  const before = content.slice(0, safeIndex);
  const lines = before.split('\n');
  const line = lines.length;
  const column = lines[lines.length - 1].length + 1;
  return { line, column };
}

function snippetForLine(lines, lineNumber) {
  const line = lines[lineNumber - 1] || '';
  return redactSecrets(line).trim().slice(0, MAX_EVIDENCE_CHARS);
}

function buildFinding(rule, filePath, line, column, evidence, extra = {}) {
  return {
    ruleId: rule.id,
    title: rule.title,
    message: rule.title,
    severity: rule.severity,
    category: 'security',
    type: 'security',
    cwe: rule.cwe || null,
    owasp: rule.owasp || null,
    file: filePath,
    filePath,
    line,
    column,
    evidence,
    impact: rule.impact,
    fix: rule.fix,
    remediation: rule.fix,
    confidence: rule.confidence,
    source: 'static',
    analyzer: 'static-security',
    channel: 'deterministic',
    ...extra,
  };
}

function pushMatch(findings, seen, rule, filePath, line, column, evidence) {
  const key = `${rule.id}|${line}|${column}|${evidence}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push(buildFinding(rule, filePath, line, column, evidence));
}

/**
 * Run deterministic static security scan on file content.
 * @param {string} content
 * @param {string} filePath
 */
function runStaticSecurityScan(content = '', filePath = '') {
  if (!content || typeof content !== 'string') return [];
  const findings = [];
  const seen = new Set();
  const lines = content.split('\n');

  // 1. Secret scanning from the centralized redaction patterns.
  const secrets = scanSecrets(content, filePath);
  for (const secret of secrets) {
    if (findings.length >= MAX_FINDINGS_PER_FILE) break;
    const { line, column } = lineAndColumnFromIndex(content, secret.index);
    const key = `secret|${secret.label}|${line}|${column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      ruleId: `${SECRET_RULE_PREFIX}${secret.label}`,
      title: `Exposed Secret: ${secret.type}`,
      message: `Exposed Secret: ${secret.type}`,
      severity: 'critical',
      category: 'secret',
      type: 'security',
      cwe: 'CWE-798',
      owasp: 'A07:Identification and Authentication Failures',
      file: filePath,
      filePath,
      line,
      column,
      evidence: `[REDACTED:${secret.label}]`,
      impact: 'Exposed credentials can grant unauthorized access to external services or data.',
      fix: 'Revoke the credential, move it to an environment variable or secret manager, and purge it from history.',
      remediation: 'Revoke the credential and load it from environment variables or a secrets manager.',
      confidence: 'high',
      source: 'static',
      analyzer: 'static-security',
      channel: 'deterministic',
      secretType: secret.type,
    });
  }

  // 2. Rule scanning per line with fresh regex instances (no shared lastIndex).
  for (let i = 0; i < lines.length; i += 1) {
    if (findings.length >= MAX_FINDINGS_PER_FILE) break;
    const rawLine = lines[i];
    if (!rawLine || rawLine.length > 4000) continue;
    const redactedLine = redactSecrets(rawLine);
    for (const rule of STATIC_SECURITY_RULES) {
      if (findings.length >= MAX_FINDINGS_PER_FILE) break;
      const baseFlags = rule.regex.flags.replace(/g/g, '');
      const matcher = new RegExp(rule.regex.source, `${baseFlags}g`);
      const matches = Array.from(rawLine.matchAll(matcher)).filter((match) => match[0].length > 0).slice(0, 10);
      for (const match of matches) {
        const preview = redactedLine.trim().slice(0, MAX_EVIDENCE_CHARS);
        pushMatch(findings, seen, rule, filePath, i + 1, (match.index || 0) + 1, preview);
      }
    }
  }

  return findings.sort((a, b) => (a.line - b.line) || String(a.ruleId).localeCompare(String(b.ruleId)) || (a.column - b.column));
}

module.exports = {
  runStaticSecurityScan,
  STATIC_SECURITY_RULES,
  MAX_FINDINGS_PER_FILE,
};
