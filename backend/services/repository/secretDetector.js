const {
  redactSecrets: redactSecretsLib,
  scanSecrets,
  isSensitiveFile,
  SECRET_PATTERNS: REDACTION_PATTERNS,
} = require('../../lib/redaction');

/**
 * Legacy secret detector facade.
 *
 * New code should import from ../../lib/redaction. This module keeps the older
 * { type, label, match, index, filePath } shape consumed by legacy code while
 * using the centralized patterns (which avoid broad false-positive heuristics).
 */

const SENSITIVE_FILENAME_PATTERNS = [
  /(^|\/)\.env(?:\.(?!example$|sample$).*)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)id_(?:rsa|ed25519|ecdsa)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)(?:credentials|service-account|service_account)[^/]*\.json$/i,
  /(^|\/)secrets?\.ya?ml$/i,
];

const SECRET_PATTERNS = REDACTION_PATTERNS.map((pattern) => ({
  name: pattern.name,
  label: pattern.label,
  regex: pattern.regex,
}));

function scanForSecrets(content = '', filePath = '') {
  if (!content || typeof content !== 'string') return [];
  return scanSecrets(content, filePath).map((finding) => ({
    type: finding.type,
    label: finding.label,
    match: content.slice(finding.index, finding.index + (finding.length || 0)),
    index: finding.index,
    length: finding.length,
    filePath,
  }));
}

function redactSecrets(content = '', filePath = '') {
  return redactSecretsLib(content, filePath);
}

module.exports = {
  isSensitiveFile,
  redactSecrets,
  scanForSecrets,
  SECRET_PATTERNS,
  SENSITIVE_FILENAME_PATTERNS,
};
