const express = require('express');
const { asyncHandler, success } = require('../../lib/errors');
const config = require('../../config');
const { evaluateAiPolicy } = require('../../services/ai/policy');
const { getConsentState, setConsent, setInstallationPolicy, setRepositoryPolicy } = require('../../services/ai/consentService');
const { providerStatus } = require('../../services/ai/gateway');
const { getPrisma } = require('../../db/prisma');

const router = express.Router();

router.get('/status', asyncHandler(async (_req, res) => {
  res.json(success(providerStatus()));
}));

router.get('/policy', asyncHandler(async (req, res) => {
  const repositoryId = req.query.repositoryId ? String(req.query.repositoryId) : null;
  if (repositoryId) {
    const policy = await evaluateAiPolicy({ userId: req.userId, repositoryId, privateCode: true });
    return res.json(success(policy));
  }
  const provider = providerStatus();
  return res.json(success({
    allowed: Boolean(config.ai.enabled && config.ai.allowPrivateCode && provider.providerConfigured),
    status: !config.ai.enabled || !config.ai.allowPrivateCode ? 'AI_DISABLED' : (provider.providerConfigured ? 'ok' : provider.providerState),
    reasons: [],
    policyVersion: provider.policyVersion,
    scope: { scopeType: 'DEPLOYMENT', scopeId: 'default' },
  }));
}));

router.get('/consent', asyncHandler(async (req, res) => {
  const repositoryId = req.query.repositoryId ? String(req.query.repositoryId) : null;
  const consent = await getConsentState({ userId: req.userId, repositoryId });
  res.json(success(consent));
}));

router.put('/consent', asyncHandler(async (req, res) => {
  const { repositoryId = null, granted } = req.body || {};
  const consent = await setConsent({
    userId: req.userId,
    repositoryId: repositoryId ? String(repositoryId) : null,
    granted: Boolean(granted),
  });
  res.json(success(consent));
}));

router.put('/policy/installation', asyncHandler(async (req, res) => {
  const { installationId, decision } = req.body || {};
  const policy = await setInstallationPolicy({
    userId: req.userId,
    installationId: String(installationId || ''),
    decision: String(decision || ''),
  });
  res.json(success(policy));
}));

router.put('/policy/repository', asyncHandler(async (req, res) => {
  const { repositoryId, decision } = req.body || {};
  const policy = await setRepositoryPolicy({
    userId: req.userId,
    repositoryId: String(repositoryId || ''),
    decision: String(decision || ''),
  });
  res.json(success(policy));
}));

router.get('/usage', asyncHandler(async (req, res) => {
  const rows = await getPrisma().aIUsage.findMany({
    where: { userId: req.userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      repositoryId: true,
      provider: true,
      model: true,
      taskType: true,
      inputTokens: true,
      outputTokens: true,
      latencyMs: true,
      status: true,
      createdAt: true,
    },
  });
  res.json(success({ usage: rows }));
}));

module.exports = router;
