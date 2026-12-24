const crypto = require('crypto');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function durationMs(valueMs, valueHours, fallback) {
  const ms = int(valueMs, NaN);
  if (Number.isFinite(ms)) return ms;
  const hours = int(valueHours, NaN);
  return Number.isFinite(hours) ? hours * 60 * 60 * 1000 : fallback;
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';
const isDevelopment = nodeEnv === 'development';

const sessionSecret =
  process.env.SESSION_SECRET ||
  process.env.SESSION_TOKEN_SECRET ||
  (isProduction ? null : crypto.randomBytes(32).toString('hex'));

const sessionPepper =
  process.env.SESSION_PEPPER ||
  process.env.SESSION_SECRET ||
  process.env.SESSION_TOKEN_SECRET ||
  (isProduction ? null : crypto.randomBytes(32).toString('hex'));

const csrfSecret =
  process.env.CSRF_SECRET ||
  process.env.SESSION_SECRET ||
  process.env.SESSION_TOKEN_SECRET ||
  (isProduction ? null : crypto.randomBytes(32).toString('hex'));

const configuredFrontendOrigins = [
  ...new Set([...list(process.env.FRONTEND_URL), ...list(process.env.CORS_ORIGINS)]),
];
const frontendOrigins = configuredFrontendOrigins.length
  ? configuredFrontendOrigins
  : ['http://localhost:5173'];
const jsonBodyLimit = process.env.JSON_BODY_LIMIT || process.env.REQUEST_BODY_LIMIT || '2mb';

const required = [];
if (isProduction) {
  if (!process.env.DATABASE_URL) required.push('DATABASE_URL');
  if (!process.env.REDIS_URL) required.push('REDIS_URL');
  if (!sessionSecret) required.push('SESSION_SECRET');
  if (!sessionPepper) required.push('SESSION_PEPPER');
  if (!csrfSecret) required.push('CSRF_SECRET');
}
const githubPrivateKey = process.env.GITHUB_APP_PRIVATE_KEY || process.env.GITHUB_PRIVATE_KEY || '';
const githubPrivateKeyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH || process.env.GITHUB_PRIVATE_KEY_PATH || '';
if (process.env.GITHUB_APP_ID && !githubPrivateKey && !githubPrivateKeyPath) {
  required.push('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_PATH');
}
if (githubPrivateKey && !process.env.GITHUB_APP_ID) {
  required.push('GITHUB_APP_ID');
}

if (required.length > 0) {
  throw new Error(`Fatal startup error: missing required configuration: ${required.join(', ')}`);
}

const config = {
  env: nodeEnv,
  isProduction,
  isTest,
  isDevelopment,
  port: int(process.env.PORT, 5000),
  databaseUrl: process.env.DATABASE_URL || '',
  redisUrl: process.env.REDIS_URL || '',
  frontendOrigins,
  apiBaseUrl: process.env.API_BASE_URL || '',
  chatSessionTtlMs: durationMs(process.env.CHAT_SESSION_TTL_MS, process.env.CHAT_SESSION_TTL_HOURS, 24 * 60 * 60 * 1000),
  session: {
    cookieName: process.env.SESSION_COOKIE_NAME || 'cm_session',
    secret: sessionSecret,
    pepper: sessionPepper,
    csrfSecret,
    keyVersion: process.env.SESSION_KEY_VERSION || 'v1',
    ttlMs: durationMs(process.env.SESSION_TTL_MS, process.env.SESSION_TTL_HOURS, 7 * 24 * 60 * 60 * 1000),
    cookieSecure: bool(process.env.COOKIE_SECURE, isProduction),
    cookieSameSite: process.env.COOKIE_SAME_SITE || 'lax',
  },
  github: {
    appId: process.env.GITHUB_APP_ID || '',
    appSlug: process.env.GITHUB_APP_SLUG || '',
    clientId: process.env.GITHUB_APP_CLIENT_ID || process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_APP_CLIENT_SECRET || process.env.GITHUB_CLIENT_SECRET || '',
    privateKey: githubPrivateKey.replace(/\\n/g, '\n'),
    privateKeyPath: githubPrivateKeyPath,
    callbackUrl: process.env.GITHUB_APP_CALLBACK_URL || process.env.GITHUB_CALLBACK_URL || 'http://localhost:5000/api/v1/auth/github/callback',
    setupUrl: process.env.GITHUB_APP_SETUP_URL || process.env.GITHUB_SETUP_URL || '/api/v1/auth/github/setup',
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET || '',
    apiVersion: process.env.GITHUB_API_VERSION || '2022-11-28',
    userAgent: process.env.GITHUB_USER_AGENT || 'CodeMentorAI-V2',
  },
  ai: {
    enabled: bool(process.env.AI_ENABLED, false),
    policyVersion: process.env.AI_POLICY_VERSION || 'v1',
    consentVersion: process.env.AI_CONSENT_VERSION || 'v1',
    provider: process.env.AI_PROVIDER || 'groq',
    model: process.env.AI_MODEL || process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    fallbackProvider: process.env.AI_FALLBACK_PROVIDER || '',
    openRouterModel: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    allowPrivateCode: bool(process.env.AI_ALLOW_PRIVATE_CODE, false),
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqBaseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openRouterBaseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiBaseUrl: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta',
    timeoutMs: int(process.env.AI_TIMEOUT_MS, 30000),
    maxRetries: int(process.env.AI_MAX_RETRIES, 2),
    maxInputTokens: int(process.env.AI_MAX_INPUT_TOKENS, 12000),
    maxOutputTokens: int(process.env.AI_MAX_OUTPUT_TOKENS, 2500),
    maxMessageChars: int(process.env.AI_MAX_MESSAGE_CHARS, 12000),
    maxContextChars: int(process.env.AI_MAX_CONTEXT_CHARS, 48000),
    maxFiles: int(process.env.AI_MAX_CONTEXT_FILES, 12),
    maxFileChars: int(process.env.AI_MAX_FILE_CHARS, 4000),
    inputPricePerMillion: process.env.AI_PRICE_INPUT_PER_MILLION !== undefined ? Number(process.env.AI_PRICE_INPUT_PER_MILLION) : NaN,
    outputPricePerMillion: process.env.AI_PRICE_OUTPUT_PER_MILLION !== undefined ? Number(process.env.AI_PRICE_OUTPUT_PER_MILLION) : NaN,
  },
  indexing: {
    maxFiles: int(process.env.INDEX_MAX_FILES, 2500),
    maxFileBytes: int(process.env.INDEX_MAX_FILE_BYTES, 512 * 1024),
    maxTotalBytes: int(process.env.INDEX_MAX_TOTAL_BYTES, 25 * 1024 * 1024),
    excerptChars: int(process.env.INDEX_EXCERPT_CHARS, 2400),
    concurrency: int(process.env.INDEX_CONCURRENCY, 4),
  },
  queue: {
    prefix: process.env.QUEUE_PREFIX || 'cm',
    attempts: int(process.env.QUEUE_ATTEMPTS, 3),
    backoffMs: int(process.env.QUEUE_BACKOFF_MS, 1000),
    removeOnComplete: int(process.env.QUEUE_REMOVE_ON_COMPLETE, 100),
    removeOnFail: int(process.env.QUEUE_REMOVE_ON_FAIL, 200),
    indexConcurrency: int(process.env.QUEUE_INDEX_CONCURRENCY, 2),
    scanConcurrency: int(process.env.QUEUE_SCAN_CONCURRENCY, 2),
    verifyConcurrency: int(process.env.QUEUE_VERIFY_CONCURRENCY, 2),
    aiConcurrency: int(process.env.QUEUE_AI_CONCURRENCY, 1),
  },
  retention: {
    inactiveSnapshotDays: int(process.env.RETENTION_INACTIVE_SNAPSHOT_DAYS, 30),
    chatDays: int(process.env.RETENTION_CHAT_DAYS, 180),
    usageDays: int(process.env.RETENTION_USAGE_DAYS, 365),
    logDays: int(process.env.RETENTION_LOG_DAYS, 90),
    maintenanceIntervalMs: int(process.env.RETENTION_INTERVAL_MS, 24 * 60 * 60 * 1000),
  },
  limits: {
    jsonBody: jsonBodyLimit,
    requestBodyLimit: jsonBodyLimit,
    webhookBody: process.env.WEBHOOK_BODY_LIMIT || '1mb',
    generalPer15Min: int(process.env.RATE_LIMIT_GENERAL, 300),
    aiPerMinute: int(process.env.RATE_LIMIT_AI, 30),
    authPer15Min: int(process.env.RATE_LIMIT_AUTH, 30),
  },
  security: {
    csrfHeader: 'x-csrf-token',
    sessionCookiePath: '/',
    trustProxy: bool(process.env.TRUST_PROXY, isProduction),
    enableHsts: bool(process.env.ENABLE_HSTS, isProduction),
  },
  sandbox: {
    enabled: bool(process.env.SANDBOX_ENABLED, true),
    timeoutMs: int(process.env.SANDBOX_TIMEOUT_MS, 5000),
  },
  scanners: {
    enabled: bool(process.env.SECURITY_SCANNERS_ENABLED, false),
    workspaceRoot: process.env.SECURITY_SCANNER_WORKSPACE || '',
    toolTimeoutMs: int(process.env.SECURITY_SCANNER_TIMEOUT_MS, 60000),
    semgrepPath: process.env.SEMGREP_PATH || 'semgrep',
    gitleaksPath: process.env.GITLEAKS_PATH || 'gitleaks',
    osvScannerPath: process.env.OSV_SCANNER_PATH || 'osv-scanner',
  },
  chat: {
    maxTurns: int(process.env.CHAT_MAX_TURNS, 20),
    maxHistoryMessages: int(process.env.CHAT_MAX_HISTORY_MESSAGES, 10),
  },
};

module.exports = config;
