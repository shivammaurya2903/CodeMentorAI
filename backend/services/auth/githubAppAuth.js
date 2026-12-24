const crypto = require('crypto');
const config = require('../../config');
const { getStore } = require('../../db/redis');
const { randomToken } = require('../../lib/crypto');
const { AppError } = require('../../lib/errors');

const OAUTH_STATE_PREFIX = 'oauth:github:';
const TRANSIENT_TOKEN_TTL_MS = 10 * 60 * 1000;
const transientUserTokens = new Map();

function githubConfigured() {
  return Boolean(config.github.clientId && config.github.clientSecret && config.github.callbackUrl);
}

function ensureConfigured() {
  if (!githubConfigured()) {
    throw new AppError('GitHub App user authorization is not configured', 503, 'GITHUB_NOT_CONFIGURED');
  }
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 15000);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new AppError('GitHub request timed out', 504, 'GITHUB_TIMEOUT');
    }
    throw new AppError('GitHub request failed', 502, 'GITHUB_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

async function createOAuthState(metadata = {}) {
  const store = getStore();
  const state = randomToken(24);
  const codeVerifier = metadata.codeChallenge ? null : randomToken(48);
  const entry = {
    state,
    codeVerifier: metadata.codeVerifier || codeVerifier,
    returnTo: sanitizeReturnTo(metadata.returnTo),
    createdAt: Date.now(),
  };
  await store.set(`${OAUTH_STATE_PREFIX}${state}`, JSON.stringify(entry), 600);
  return entry;
}

async function consumeOAuthState(state) {
  if (!state || typeof state !== 'string') return null;
  const store = getStore();
  const key = `${OAUTH_STATE_PREFIX}${state}`;
  const raw = await store.get(key);
  await store.del(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sanitizeReturnTo(value) {
  if (!value || typeof value !== 'string') return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value.slice(0, 500);
}

function buildAuthorizeUrl(oauthState) {
  ensureConfigured();
  const codeChallenge = crypto
    .createHash('sha256')
    .update(oauthState.codeVerifier)
    .digest('base64url');
  const params = new URLSearchParams({
    client_id: config.github.clientId,
    redirect_uri: config.github.callbackUrl,
    state: oauthState.state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

async function exchangeCodeForUserToken(code, codeVerifier) {
  ensureConfigured();
  if (!code || !codeVerifier) {
    throw new AppError('Invalid GitHub authorization callback', 400, 'GITHUB_AUTH_INVALID');
  }
  const response = await fetchWithTimeout('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': config.github.userAgent,
    },
    body: JSON.stringify({
      client_id: config.github.clientId,
      client_secret: config.github.clientSecret,
      code,
      redirect_uri: config.github.callbackUrl,
      code_verifier: codeVerifier,
    }),
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new AppError('Invalid GitHub token response', 502, 'GITHUB_TOKEN_EXCHANGE_FAILED');
  }
  if (!response.ok || data.error || !data.access_token) {
    throw new AppError('GitHub authorization could not be completed', 502, 'GITHUB_TOKEN_EXCHANGE_FAILED');
  }
  // Never store refresh_token; GitHub Apps do not request offline_access.
  return {
    accessToken: data.access_token,
    scope: data.scope || '',
    tokenType: data.token_type || 'bearer',
  };
}

async function fetchGitHubUser(accessToken) {
  if (!accessToken) throw new AppError('GitHub user token missing', 401, 'GITHUB_TOKEN_MISSING');
  const response = await fetchWithTimeout('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${accessToken}`,
      'X-GitHub-Api-Version': config.github.apiVersion,
      'User-Agent': config.github.userAgent,
    },
  });
  if (!response.ok) {
    throw new AppError('GitHub user profile could not be loaded', 502, 'GITHUB_USER_FAILED');
  }
  const user = await response.json();
  if (!user || user.id === undefined || !user.login) {
    throw new AppError('GitHub user profile is invalid', 502, 'GITHUB_USER_INVALID');
  }
  return user;
}

async function listUserInstallations(accessToken) {
  const items = [];
  for (let page = 1; page <= 10; page += 1) {
    const response = await fetchWithTimeout(
      `https://api.github.com/user/installations?per_page=100&page=${page}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken}`,
          'X-GitHub-Api-Version': config.github.apiVersion,
          'User-Agent': config.github.userAgent,
        },
      }
    );
    if (!response.ok) {
      throw new AppError('GitHub user installation access could not be verified', 502, 'GITHUB_ACCESS_CHECK_FAILED');
    }
    const data = await response.json();
    const batch = Array.isArray(data.installations) ? data.installations : [];
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

async function listUserInstallationRepositories(accessToken, installationId) {
  const repos = [];
  for (let page = 1; page <= 10; page += 1) {
    const response = await fetchWithTimeout(
      `https://api.github.com/user/installations/${encodeURIComponent(String(installationId))}/repositories?per_page=100&page=${page}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${accessToken}`,
          'X-GitHub-Api-Version': config.github.apiVersion,
          'User-Agent': config.github.userAgent,
        },
      }
    );
    if (response.status === 404) return [];
    if (!response.ok) {
      throw new AppError('GitHub repository access could not be verified', 502, 'GITHUB_ACCESS_CHECK_FAILED');
    }
    const data = await response.json();
    const batch = Array.isArray(data.repositories) ? data.repositories : [];
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return repos;
}

async function verifyIndividualRepositoryAccess(accessToken, installationId, githubRepoId) {
  if (!accessToken) return false;
  const installations = await listUserInstallations(accessToken);
  const ownsInstallation = installations.some(
    (item) => String(item.id) === String(installationId)
  );
  if (!ownsInstallation) return false;
  const repositories = await listUserInstallationRepositories(accessToken, installationId);
  return repositories.some((repo) => String(repo.id) === String(githubRepoId));
}

function storeTransientUserToken(userId, accessToken) {
  if (!userId || !accessToken) return;
  transientUserTokens.set(String(userId), {
    accessToken,
    expiresAt: Date.now() + TRANSIENT_TOKEN_TTL_MS,
  });
}

function getTransientUserToken(userId) {
  const entry = transientUserTokens.get(String(userId));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    transientUserTokens.delete(String(userId));
    return null;
  }
  return entry.accessToken;
}

function clearTransientUserToken(userId) {
  transientUserTokens.delete(String(userId));
}

function clearAllTransientTokensForTests() {
  transientUserTokens.clear();
}

module.exports = {
  githubConfigured,
  createOAuthState,
  consumeOAuthState,
  sanitizeReturnTo,
  buildAuthorizeUrl,
  exchangeCodeForUserToken,
  fetchGitHubUser,
  listUserInstallations,
  listUserInstallationRepositories,
  verifyIndividualRepositoryAccess,
  storeTransientUserToken,
  getTransientUserToken,
  clearTransientUserToken,
  clearAllTransientTokensForTests,
};
