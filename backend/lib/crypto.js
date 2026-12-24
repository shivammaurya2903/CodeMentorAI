const crypto = require('crypto');

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function hmac(value, secret) {
  return crypto.createHmac('sha256', String(secret)).update(String(value)).digest('hex');
}

function hmacBase64Url(value, secret) {
  return crypto.createHmac('sha256', String(secret)).update(String(value)).digest('base64url');
}

function timingSafeEqualString(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function signCookieToken(token, secret) {
  const signature = hmacBase64Url(token, secret);
  return `${token}.${signature}`;
}

function verifySignedCookieToken(value, secret) {
  if (!value || typeof value !== 'string') return null;
  const separator = value.lastIndexOf('.');
  if (separator <= 0) return null;
  const token = value.slice(0, separator);
  const signature = value.slice(separator + 1);
  const expected = hmacBase64Url(token, secret);
  if (!timingSafeEqualString(signature, expected)) return null;
  return token;
}

function deriveSessionKeyHash(token, pepper) {
  return crypto.createHmac('sha256', String(pepper)).update(String(token)).digest('hex');
}

function hashWithPepper(value, pepper) {
  return crypto.createHmac('sha256', String(pepper)).update(String(value)).digest('hex');
}

function encodeKeyId(value, keyVersion = 'v1') {
  return `${keyVersion}:${value}`;
}

module.exports = {
  randomToken,
  sha256,
  hmac,
  hmacBase64Url,
  timingSafeEqualString,
  signCookieToken,
  verifySignedCookieToken,
  deriveSessionKeyHash,
  hashWithPepper,
  encodeKeyId,
};
