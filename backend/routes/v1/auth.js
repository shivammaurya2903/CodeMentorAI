const express = require('express');
const config = require('../../config');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { toPublicUser, upsertGitHubUser, getUserById } = require('../../services/auth/userService');
const {
  createSession,
  attachSessionCookie,
  clearSessionCookie,
  revokeByToken,
  loadSession,
} = require('../../services/auth/sessionService');
const {
  githubConfigured,
  createOAuthState,
  consumeOAuthState,
  buildAuthorizeUrl,
  exchangeCodeForUserToken,
  fetchGitHubUser,
  storeTransientUserToken,
} = require('../../services/auth/githubAppAuth');
const { setupInstallation } = require('../../services/github/installationService');

const router = express.Router();

router.get('/csrf', asyncHandler(async (req, res) => {
  const auth = req.auth || (await loadSession(req).catch(() => null));
  res.json(success({ csrfToken: auth?.csrfToken || null, authenticated: Boolean(auth) }));
}));

router.get('/me', asyncHandler(async (req, res) => {
  if (!req.userId) return res.json(success({ user: null, authenticated: false }));
  const user = await getUserById(req.userId);
  res.json(success({ user: toPublicUser(user), authenticated: Boolean(user) }));
}));

router.get('/github/start', asyncHandler(async (req, res) => {
  if (!githubConfigured()) {
    throw new AppError('GitHub App user authentication is not configured', 503, 'GITHUB_NOT_CONFIGURED');
  }
  const state = await createOAuthState({
    returnTo: req.query.returnTo || '/',
    flow: 'login',
  });
  const url = buildAuthorizeUrl(state);
  if (String(req.query.redirect) === '1' || (req.headers.accept || '').includes('text/html')) {
    return res.redirect(url);
  }
  res.json(success({ url }));
}));

router.get('/github/callback', asyncHandler(async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  const frontendBase = config.frontendOrigins[0] || 'http://localhost:5173';
  if (error) {
    return res.redirect(`${frontendBase}/auth/github/error?reason=${encodeURIComponent(errorDescription || error)}`);
  }
  const oauthState = await consumeOAuthState(state);
  if (!oauthState) {
    return res.redirect(`${frontendBase}/auth/github/error?reason=${encodeURIComponent('Invalid or expired authorization state')}`);
  }
  const token = await exchangeCodeForUserToken(code, oauthState.codeVerifier);
  const profile = await fetchGitHubUser(token.accessToken);
  const user = await upsertGitHubUser(profile);
  storeTransientUserToken(user.id, token.accessToken);

  const existing = await loadSession(req).catch(() => null);
  if (existing) {
    const { revokeSession } = require('../../services/auth/sessionService');
    await revokeSession(existing.session, existing.keyId);
  }
  const created = await createSession(user.id, {
    ip: req.ip,
    userAgent: req.headers['user-agent'] || '',
  });
  attachSessionCookie(res, created);
  const returnTo = oauthState.returnTo && oauthState.returnTo.startsWith('/') ? oauthState.returnTo : '/';
  const separator = returnTo.includes('?') ? '&' : '?';
  res.redirect(`${frontendBase}${returnTo}${separator}auth=success`);
}));

router.post('/logout', asyncHandler(async (req, res) => {
  // CSRF is enforced globally when session exists; also require a session for logout action.
  if (!req.auth) {
    clearSessionCookie(res);
    return res.json(success({ loggedOut: true }));
  }
  await revokeByToken(req).catch(() => {});
  clearSessionCookie(res);
  res.json(success({ loggedOut: true }));
}));

router.get('/github/install/start', asyncHandler(async (req, res) => {
  if (!config.github.appSlug) {
    throw new AppError('GitHub App slug is not configured', 503, 'GITHUB_APP_NOT_CONFIGURED');
  }
  const state = await createOAuthState({ returnTo: req.query.returnTo || '/workspace', flow: 'install' });
  const url = `https://github.com/apps/${encodeURIComponent(config.github.appSlug)}/installations/new?state=${encodeURIComponent(state.state)}`;
  res.json(success({ url }));
}));

router.get('/github/setup', asyncHandler(async (req, res) => {
  const frontendBase = config.frontendOrigins[0] || 'http://localhost:5173';
  const { installation_id: installationId, setup_action: setupAction, state } = req.query;
  if (!req.userId) {
    return res.redirect(`${frontendBase}/auth/github/error?reason=${encodeURIComponent('Sign in before completing GitHub App installation')}`);
  }
  const oauthState = state ? await consumeOAuthState(state) : null;
  if (state && !oauthState) {
    return res.redirect(`${frontendBase}/auth/github/error?reason=${encodeURIComponent('Invalid or expired installation state')}`);
  }
  if (installationId) {
    await setupInstallation(installationId, req.userId);
  }
  const returnTo = oauthState?.returnTo || '/workspace';
  return res.redirect(`${frontendBase}${returnTo}${returnTo.includes('?') ? '&' : '?'}installation=${encodeURIComponent(String(installationId || ''))}&setup=${encodeURIComponent(String(setupAction || 'complete'))}`);
}));

module.exports = router;
