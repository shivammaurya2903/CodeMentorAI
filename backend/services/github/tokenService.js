const fs = require('fs');
const config = require('../../config');
const { AppError } = require('../../lib/errors');

let _createAppAuth = null;
async function getCreateAppAuth() {
  if (_createAppAuth) return _createAppAuth;
  const mod = await import('@octokit/auth-app');
  _createAppAuth = mod.createAppAuth;
  return _createAppAuth;
}

const installationTokenCache = new Map(); // installationId -> { token, expiresAt }

function getPrivateKey() {
  if (config.github.privateKey) return config.github.privateKey;
  if (config.github.privateKeyPath && fs.existsSync(config.github.privateKeyPath)) {
    return fs.readFileSync(config.github.privateKeyPath, 'utf8');
  }
  return null;
}

function ensureAppConfigured() {
  if (!config.github.appId || !getPrivateKey()) {
    throw new AppError('GitHub App is not configured', 503, 'GITHUB_APP_NOT_CONFIGURED');
  }
}

async function mintAppJwt() {
  ensureAppConfigured();
  const createAppAuth = await getCreateAppAuth();
  const auth = createAppAuth({
    appId: config.github.appId,
    privateKey: getPrivateKey(),
  });
  const result = await auth({ type: 'app' });
  return result.token;
}

async function getInstallationToken(installationId, { forceRefresh = false } = {}) {
  ensureAppConfigured();
  const id = String(installationId);
  const cached = installationTokenCache.get(id);
  if (!forceRefresh && cached && cached.expiresAt - Date.now() > 60_000) {
    return cached.token;
  }
  const createAppAuth = await getCreateAppAuth();
  const auth = createAppAuth({
    appId: config.github.appId,
    privateKey: getPrivateKey(),
    installationId: Number(installationId),
  });
  const result = await auth({ type: 'installation' });
  installationTokenCache.set(id, {
    token: result.token,
    expiresAt: new Date(result.expiresAt).getTime(),
  });
  return result.token;
}

function clearInstallationToken(installationId) {
  installationTokenCache.delete(String(installationId));
}

module.exports = {
  mintAppJwt,
  getInstallationToken,
  clearInstallationToken,
  invalidateInstallationToken: clearInstallationToken,
  ensureAppConfigured,
};
