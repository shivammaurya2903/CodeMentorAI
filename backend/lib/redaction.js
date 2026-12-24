const SECRET_PATTERNS = [
  { name: 'Groq API Key', regex: /\bgsk_[A-Za-z0-9]{32,}\b/g, label: 'GROQ_API_KEY' },
  { name: 'OpenAI API Key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/g, label: 'OPENAI_API_KEY' },
  { name: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g, label: 'GITHUB_TOKEN' },
  { name: 'GitHub Fine-Grained Token', regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g, label: 'GITHUB_PAT' },
  { name: 'Anthropic API Key', regex: /\bsk-ant-[A-Za-z0-9_-]{24,}\b/g, label: 'ANTHROPIC_API_KEY' },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g, label: 'GOOGLE_API_KEY' },
  { name: 'AWS Access Key ID', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, label: 'AWS_ACCESS_KEY' },
  { name: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, label: 'SLACK_TOKEN' },
  { name: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, label: 'PRIVATE_KEY' },
  { name: 'JWT', regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, label: 'JWT_TOKEN' },
  { name: 'Database URL with Credentials', regex: /\b(?:mysql|mariadb|postgres|postgresql|mongodb(?:\+srv)?|redis|rediss):\/\/[^:\s/@]+:[^@\s/]+@[^\s"']+/gi, label: 'DATABASE_URL' },
  { name: 'Bearer Header Value', regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g, label: 'BEARER_TOKEN' },
];

const SECRET_ASSIGNMENT =
  /\b(api[_-]?key|apikey|client[_-]?secret|client[_-]?id|secret|password|passwd|auth[_-]?token|access[_-]?token|refresh[_-]?token|private[_-]?key)\s*[:=]\s*(["'])([^"'\n]{8,})\2/gi;

const SENSITIVE_FILE_PATTERNS = [
  /(^|\/)\.env(?:\.(?!example$|sample$).*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)id_(?:rsa|ed25519|ecdsa)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)(?:credentials|service-account|service_account)[^/]*\.json$/i,
  /(^|\/)secrets?\.ya?ml$/i,
];

function isSensitiveFile(filePath = '') {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  return SENSITIVE_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function scanSecrets(content = '', filePath = '') {
  if (!content || typeof content !== 'string') return [];
  const findings = [];
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match;
    while ((match = pattern.regex.exec(content)) !== null) {
      findings.push({
        type: pattern.name,
        label: pattern.label,
        index: match.index,
        length: match[0].length,
        filePath,
      });
      if (match[0].length === 0) pattern.regex.lastIndex += 1;
    }
  }
  SECRET_ASSIGNMENT.lastIndex = 0;
  let assignment;
  while ((assignment = SECRET_ASSIGNMENT.exec(content)) !== null) {
    const value = assignment[3] || '';
    if (/^\[REDACTED/.test(value)) continue;
    findings.push({
      type: 'Secret Assignment',
      label: 'CONFIDENTIAL_SECRET',
      index: assignment.index,
      length: assignment[0].length,
      filePath,
    });
  }
  return findings.sort((a, b) => a.index - b.index);
}

function redactSecrets(content = '', filePath = '') {
  if (content === null || content === undefined) return '';
  let text = String(content);
  if (filePath && isSensitiveFile(filePath)) {
    return `[REDACTED: SENSITIVE FILE (${pathBasename(filePath)})]`;
  }
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    text = text.replace(pattern.regex, `[REDACTED:${pattern.label}]`);
  }
  SECRET_ASSIGNMENT.lastIndex = 0;
  text = text.replace(SECRET_ASSIGNMENT, (_match, key, quote) => `${key}=${quote}[REDACTED:CONFIDENTIAL_SECRET]${quote}`);
  return text;
}

function redactObject(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSecrets(value);
  if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1));
  if (typeof value === 'object' && !(value instanceof Date)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (/token|secret|password|authorization|cookie|apikey|api_key|privatekey/i.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactObject(item, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function pathBasename(filePath) {
  return String(filePath || '').replace(/\\/g, '/').split('/').pop();
}

function boundedExcerpt(content = '', maxChars = 2400) {
  const text = String(content || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n[TRUNCATED: excerpt limit ${maxChars} characters]`;
}

module.exports = {
  SECRET_PATTERNS,
  isSensitiveFile,
  scanSecrets,
  redactSecrets,
  redactObject,
  boundedExcerpt,
};
