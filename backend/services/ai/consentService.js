const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { AppError, forbidden } = require('../../lib/errors');
const { getAccessibleRepository } = require('../repository/access');
const { currentPolicyVersion } = require('./policy');

async function getConsentState({ userId, repositoryId }) {
  const policyVersion = currentPolicyVersion();
  if (repositoryId) {
    await getAccessibleRepository(userId, repositoryId);
    const consent = await getPrisma().aiConsent.findUnique({
      where: { userId_scopeType_scopeId: { userId, scopeType: 'REPOSITORY', scopeId: repositoryId } },
    });
    return {
      scopeType: 'REPOSITORY',
      scopeId: repositoryId,
      policyVersion,
      status: consent && consent.status === 'GRANTED' && !consent.revokedAt && Number(consent.policyVersion) === policyVersion ? 'GRANTED' : 'REVOKED',
      grantedAt: consent?.grantedAt || null,
      revokedAt: consent?.revokedAt || null,
    };
  }
  const consent = await getPrisma().aiConsent.findUnique({
    where: { userId_scopeType_scopeId: { userId, scopeType: 'USER', scopeId: userId } },
  });
  return {
    scopeType: 'USER',
    scopeId: userId,
    policyVersion,
    status: consent && consent.status === 'GRANTED' && !consent.revokedAt && Number(consent.policyVersion) === policyVersion ? 'GRANTED' : 'REVOKED',
    grantedAt: consent?.grantedAt || null,
    revokedAt: consent?.revokedAt || null,
  };
}

async function setConsent({ userId, repositoryId, granted }) {
  const policyVersion = currentPolicyVersion();
  const scopeType = repositoryId ? 'REPOSITORY' : 'USER';
  const scopeId = repositoryId || userId;
  if (repositoryId) {
    await getAccessibleRepository(userId, repositoryId);
  }
  const now = new Date();
  const record = await getPrisma().aiConsent.upsert({
    where: { userId_scopeType_scopeId: { userId, scopeType, scopeId } },
    update: {
      policyVersion,
      status: granted ? 'GRANTED' : 'REVOKED',
      grantedAt: granted ? now : undefined,
      revokedAt: granted ? null : now,
    },
    create: {
      userId,
      scopeType,
      scopeId,
      policyVersion,
      status: granted ? 'GRANTED' : 'REVOKED',
      grantedAt: now,
      revokedAt: granted ? null : now,
    },
  });
  return {
    scopeType: record.scopeType,
    scopeId: record.scopeId,
    policyVersion: record.policyVersion,
    status: record.status,
    grantedAt: record.grantedAt,
    revokedAt: record.revokedAt,
  };
}

async function revokeAllForUser(userId) {
  const now = new Date();
  const result = await getPrisma().aiConsent.updateMany({
    where: { userId, status: 'GRANTED', revokedAt: null },
    data: { status: 'REVOKED', revokedAt: now },
  });
  return { revokedCount: result.count, revokedAt: now.toISOString() };
}

async function setInstallationPolicy({ userId, installationId, decision }) {
  if (!['ALLOW', 'DENY'].includes(decision)) throw new AppError('decision must be ALLOW or DENY', 400, 'VALIDATION_ERROR');
  const installation = await getPrisma().githubInstallation.findUnique({ where: { id: installationId } });
  if (!installation) throw new AppError('Installation not found', 404, 'NOT_FOUND');
  if (installation.status !== 'ACTIVE') throw new AppError('Installation is not active', 409, 'INSTALLATION_INACTIVE');
  if (installation.accountType === 'Organization') {
    throw forbidden('Organization installation AI policy changes are deferred');
  }
  if (String(installation.installedByUserId) !== String(userId)) {
    throw forbidden('Installation manager access required');
  }
  const record = await getPrisma().aiPolicy.upsert({
    where: { scopeType_scopeId: { scopeType: 'INSTALLATION', scopeId: installationId } },
    update: { decision, version: currentPolicyVersion(), updatedBy: userId },
    create: { scopeType: 'INSTALLATION', scopeId: installationId, decision, version: currentPolicyVersion(), updatedBy: userId },
  });
  return { scopeType: record.scopeType, scopeId: record.scopeId, decision: record.decision, version: record.version };
}

async function setRepositoryPolicy({ userId, repositoryId, decision }) {
  if (!['ALLOW', 'DENY'].includes(decision)) throw new AppError('decision must be ALLOW or DENY', 400, 'VALIDATION_ERROR');
  const { repository, installation } = await getAccessibleRepository(userId, repositoryId, { managerOnly: true });
  if (decision === 'ALLOW') {
    if (installation.accountType === 'Organization') throw forbidden('Repository ALLOW cannot override organization policy');
    const installationPolicy = await getPrisma().aiPolicy.findUnique({
      where: { scopeType_scopeId: { scopeType: 'INSTALLATION', scopeId: installation.id } },
    });
    if (!installationPolicy || installationPolicy.decision !== 'ALLOW' || Number(installationPolicy.version) !== currentPolicyVersion()) {
      throw forbidden('Repository ALLOW requires an active installation ALLOW policy');
    }
  }
  const record = await getPrisma().aiPolicy.upsert({
    where: { scopeType_scopeId: { scopeType: 'REPOSITORY', scopeId: repositoryId } },
    update: { decision, version: currentPolicyVersion(), updatedBy: userId },
    create: { scopeType: 'REPOSITORY', scopeId: repositoryId, decision, version: currentPolicyVersion(), updatedBy: userId },
  });
  return { scopeType: record.scopeType, scopeId: record.scopeId, decision: record.decision, version: record.version };
}

module.exports = { getConsentState, setConsent, revokeAllForUser, setInstallationPolicy, setRepositoryPolicy };
