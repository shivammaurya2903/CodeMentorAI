const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');

function currentPolicyVersion() {
  const parsed = Number.parseInt(config.ai.policyVersion, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function denial(status, reasons, extra = {}) {
  return {
    allowed: false,
    status,
    reasons: Array.isArray(reasons) ? reasons : [reasons],
    policyVersion: currentPolicyVersion(),
    ...extra,
  };
}

async function getPolicy(scopeType, scopeId) {
  return getPrisma().aiPolicy.findUnique({
    where: { scopeType_scopeId: { scopeType, scopeId } },
  });
}

function isAllow(policy, version) {
  return Boolean(policy && policy.decision === 'ALLOW' && Number(policy.version) === Number(version));
}

function isDeny(policy) {
  return Boolean(policy && policy.decision === 'DENY');
}

async function hasActiveConsent({ userId, scopeType, scopeId, policyVersion }) {
  const consent = await getPrisma().aiConsent.findUnique({
    where: { userId_scopeType_scopeId: { userId, scopeType, scopeId } },
  });
  return Boolean(
    consent &&
    consent.status === 'GRANTED' &&
    !consent.revokedAt &&
    Number(consent.policyVersion) === Number(policyVersion)
  );
}

async function evaluateAiPolicy({ userId, repositoryId = null, privateCode = true }) {
  const policyVersion = currentPolicyVersion();
  const scope = repositoryId ? { scopeType: 'REPOSITORY', scopeId: repositoryId } : { scopeType: 'USER', scopeId: userId };

  if (!config.ai.enabled) {
    return denial('AI_DISABLED', 'AI is disabled by deployment configuration', { scope });
  }
  if (privateCode && !config.ai.allowPrivateCode) {
    return denial('AI_DISABLED', 'Private code AI processing is disabled by deployment configuration', { scope });
  }

  let repository = null;
  let installation = null;
  if (repositoryId) {
    const access = await getAccessibleRepository(userId, repositoryId);
    repository = access.repository;
    installation = access.installation;
    const installationPolicy = await getPolicy('INSTALLATION', installation.id);
    const repositoryPolicy = await getPolicy('REPOSITORY', repositoryId);

    if (installation.accountType === 'Organization') {
      if (!isAllow(installationPolicy, policyVersion)) {
        return denial('POLICY_DENIED', 'Organization installation policy does not allow AI', { scope, installationId: installation.id });
      }
      if (isDeny(repositoryPolicy)) {
        return denial('POLICY_DENIED', 'Repository policy denies AI', { scope, installationId: installation.id });
      }
    } else {
      if (isDeny(installationPolicy)) {
        return denial('POLICY_DENIED', 'Installation policy denies AI', { scope, installationId: installation.id });
      }
      if (isDeny(repositoryPolicy)) {
        return denial('POLICY_DENIED', 'Repository policy denies AI', { scope, installationId: installation.id });
      }
    }

    if (privateCode) {
      const consentOk = await hasActiveConsent({
        userId,
        scopeType: 'REPOSITORY',
        scopeId: repositoryId,
        policyVersion,
      });
      if (!consentOk) {
        return denial('CONSENT_REQUIRED', 'Active repository AI consent is required', { scope, installationId: installation.id });
      }
    }

    return {
      allowed: true,
      status: 'ok',
      reasons: [],
      policyVersion,
      scope,
      installationId: installation.id,
      repositoryId,
    };
  }

  if (privateCode) {
    const consentOk = await hasActiveConsent({
      userId,
      scopeType: 'USER',
      scopeId: userId,
      policyVersion,
    });
    if (!consentOk) {
      return denial('CONSENT_REQUIRED', 'Active user AI consent is required', { scope });
    }
  }

  return {
    allowed: true,
    status: 'ok',
    reasons: [],
    policyVersion,
    scope,
  };
}

module.exports = { evaluateAiPolicy, currentPolicyVersion };
