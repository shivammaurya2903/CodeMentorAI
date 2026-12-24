const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { AppError, forbidden, notFound } = require('../../lib/errors');
const githubClient = require('./client');
const { invalidateInstallationToken } = require('./tokenService');
const { verifyIndividualRepositoryAccess, getTransientUserToken, clearTransientUserToken } = require('../auth/githubAppAuth');

function repoKey(fullName) {
  return String(fullName || '').toLowerCase();
}

async function upsertInstallation(installationPayload, installedByUserId = null) {
  const prisma = getPrisma();
  const installationId = BigInt(installationPayload.id);
  const data = {
    installationId,
    accountLogin: installationPayload.account?.login || 'unknown',
    accountType: installationPayload.account?.type || 'User',
    accountId: installationPayload.account?.id ? BigInt(installationPayload.account.id) : null,
    installedByUserId: installedByUserId || undefined,
    status: mapInstallationStatus(installationPayload),
    permissions: installationPayload.permissions || undefined,
    repositorySelection: installationPayload.repository_selection || undefined,
    suspendedAt: installationPayload.suspended_at ? new Date(installationPayload.suspended_at) : null,
    disconnectedAt: null,
  };
  const existing = await prisma.githubInstallation.findUnique({ where: { installationId } });
  if (existing) {
    return prisma.githubInstallation.update({
      where: { installationId },
      data: {
        ...data,
        installedByUserId: existing.installedByUserId || installedByUserId || null,
      },
    });
  }
  return prisma.githubInstallation.create({ data: { ...data, installedByUserId: installedByUserId || null } });
}

function mapInstallationStatus(payload) {
  if (payload?.suspended_at) return 'SUSPENDED';
  if (payload?.deleted) return 'UNINSTALLED';
  return 'ACTIVE';
}

async function syncInstallationRepositories(installation, actorUserId) {
  const prisma = getPrisma();
  const repos = await githubClient.listInstallationRepos(installation.installationId);
  const synced = [];
  for (const repo of repos) {
    const record = await prisma.repository.upsert({
      where: {
        installationId_githubRepoId: {
          installationId: installation.id,
          githubRepoId: BigInt(repo.id),
        },
      },
      create: {
        installationId: installation.id,
        githubRepoId: BigInt(repo.id),
        owner: repo.owner?.login || repo.full_name.split('/')[0],
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description || null,
        private: Boolean(repo.private),
        defaultBranch: repo.default_branch || 'main',
        language: repo.language || null,
        htmlUrl: repo.html_url || null,
        archived: Boolean(repo.archived),
        disabled: Boolean(repo.disabled),
      },
      update: {
        owner: repo.owner?.login || repo.full_name.split('/')[0],
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description || null,
        private: Boolean(repo.private),
        defaultBranch: repo.default_branch || 'main',
        language: repo.language || null,
        htmlUrl: repo.html_url || null,
        archived: Boolean(repo.archived),
        disabled: Boolean(repo.disabled),
      },
    });
    synced.push({ repo, record });
  }
  return synced;
}

async function provisionInstallerGrants(installation, actorUserId) {
  const prisma = getPrisma();
  if (!actorUserId) return [];
  if (String(installation.installedByUserId || '') !== String(actorUserId)) {
    return [];
  }
  const transientToken = getTransientUserToken(actorUserId);
  const results = [];
  const repositories = await prisma.repository.findMany({
    where: { installationId: installation.id },
    orderBy: { fullName: 'asc' },
  });
  for (const repository of repositories) {
    const allowed = transientToken
      ? await verifyIndividualRepositoryAccess(transientToken, installation.installationId, repository.githubRepoId)
      : false;
    if (!allowed) continue;
    const grant = await prisma.repositoryGrant.upsert({
      where: { repositoryId_userId: { repositoryId: repository.id, userId: actorUserId } },
      create: {
        repositoryId: repository.id,
        userId: actorUserId,
        role: 'MANAGER',
        grantedBy: actorUserId,
      },
      update: {
        role: 'MANAGER',
        revokedAt: null,
        grantedBy: actorUserId,
      },
    });
    results.push(grant);
  }
  if (transientToken) clearTransientUserToken(actorUserId);
  return results;
}

async function setupInstallation(installationId, actorUserId) {
  const payload = await githubClient.getInstallation(installationId);
  const installation = await upsertInstallation(payload, actorUserId);
  await syncInstallationRepositories(installation, actorUserId);
  const grants = await provisionInstallerGrants(installation, actorUserId);
  return { installation, grantsCreated: grants.length };
}

async function recordDeletion(operation, actorUserId, options = {}) {
  return getPrisma().dataDeletionRecord.create({
    data: {
      operation,
      actorUserId,
      repositoryId: options.repositoryId || null,
      installationId: options.installationId || null,
      idempotencyKey: options.idempotencyKey || null,
      status: options.status || 'COMPLETED',
      counts: options.counts || undefined,
      requestId: options.requestId || null,
      completedAt: options.status === 'PENDING' ? null : new Date(),
    },
  });
}

async function revokeGrant({ repositoryId, targetUserId, actorUserId, requestId }) {
  const prisma = getPrisma();
  const repo = await prisma.repository.findUnique({
    where: { id: repositoryId },
    include: { installation: true, grants: true },
  });
  if (!repo) throw notFound('Repository not found');
  const actorGrant = repo.grants.find((g) => g.userId === actorUserId && !g.revokedAt);
  const targetGrant = repo.grants.find((g) => g.userId === targetUserId && !g.revokedAt);
  if (!targetGrant) {
    return { changed: false, reason: 'NOT_ACTIVE' };
  }
  const isSelf = actorUserId === targetUserId;
  const isManager = actorGrant?.role === 'MANAGER' || String(repo.installation.installedByUserId) === String(actorUserId);
  if (!isSelf && !isManager) throw forbidden('Only the installation manager or the grantee can revoke this access');
  if (isManager && !actorGrant && String(repo.installation.installedByUserId) !== String(actorUserId)) {
    throw forbidden('Manager role required');
  }
  await prisma.repositoryGrant.update({
    where: { id: targetGrant.id },
    data: { revokedAt: new Date() },
  });
  await recordDeletion('GRANT_REVOKE', actorUserId, {
    repositoryId,
    requestId,
    counts: { revokedGrants: 1, targetUserId },
  });
  return { changed: true };
}

async function disconnectInstallation({ installationId, actorUserId, requestId, reason = 'DISCONNECTED' }) {
  const prisma = getPrisma();
  const installation = await prisma.githubInstallation.findUnique({
    where: { id: installationId },
    include: { repositories: true },
  });
  if (!installation) throw notFound('Installation not found');
  const isManager = String(installation.installedByUserId) === String(actorUserId);
  if (!isManager) throw forbidden('Only the installation manager can disconnect this installation');
  if (installation.status === 'DISCONNECTED' || installation.status === 'UNINSTALLED') {
    return { changed: false, status: installation.status };
  }
  await prisma.githubInstallation.update({
    where: { id: installation.id },
    data: {
      status: reason === 'UNINSTALLED' ? 'UNINSTALLED' : 'DISCONNECTED',
      disconnectedAt: new Date(),
    },
  });
  invalidateInstallationToken(installation.installationId);
  await recordDeletion('INSTALLATION_DISCONNECT', actorUserId, {
    installationId: installation.id,
    requestId,
    counts: { repositoriesAffected: installation.repositories.length },
  });
  return { changed: true, status: reason === 'UNINSTALLED' ? 'UNINSTALLED' : 'DISCONNECTED' };
}

async function handleWebhookEvent({ event, deliveryId, payload }) {
  const prisma = getPrisma();
  if (!deliveryId) {
    throw new AppError('Webhook delivery ID missing', 400, 'WEBHOOK_INVALID');
  }
  const existing = await prisma.webhookDelivery.findUnique({ where: { deliveryId } });
  if (existing) return { duplicate: true };
  const record = await prisma.webhookDelivery.create({
    data: {
      deliveryId,
      event,
      action: payload?.action || null,
      payloadHash: require('crypto').createHash('sha256').update(JSON.stringify(payload || {})).digest('hex'),
      status: 'RECEIVED',
    },
  });
  try {
    if (event === 'installation') {
      await handleInstallationEvent(payload);
    } else if (event === 'installation_repositories') {
      await handleInstallationRepositoriesEvent(payload);
    } else if (event === 'repository') {
      await handleRepositoryEvent(payload);
    }
    await prisma.webhookDelivery.update({
      where: { id: record.id },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
    return { duplicate: false, processed: true };
  } catch (error) {
    await prisma.webhookDelivery.update({
      where: { id: record.id },
      data: { status: 'FAILED', error: error.code || 'WEBHOOK_FAILED' },
    });
    throw error;
  }
}

async function handleInstallationEvent(payload) {
  const installation = payload?.installation;
  if (!installation?.id) return;
  const status =
    payload.action === 'deleted'
      ? 'UNINSTALLED'
      : payload.action === 'suspend'
        ? 'SUSPENDED'
        : 'ACTIVE';
  await getPrisma().githubInstallation.upsert({
    where: { installationId: BigInt(installation.id) },
    create: {
      installationId: BigInt(installation.id),
      accountLogin: installation.account?.login || 'unknown',
      accountType: installation.account?.type || 'User',
      accountId: installation.account?.id ? BigInt(installation.account.id) : null,
      status,
      permissions: installation.permissions || undefined,
      repositorySelection: installation.repository_selection || undefined,
      suspendedAt: installation.suspended_at ? new Date(installation.suspended_at) : status === 'SUSPENDED' ? new Date() : null,
      disconnectedAt: status === 'UNINSTALLED' ? new Date() : null,
    },
    update: {
      accountLogin: installation.account?.login || 'unknown',
      accountType: installation.account?.type || 'User',
      status,
      permissions: installation.permissions || undefined,
      repositorySelection: installation.repository_selection || undefined,
      suspendedAt: installation.suspended_at ? new Date(installation.suspended_at) : status === 'SUSPENDED' ? new Date() : null,
      disconnectedAt: status === 'UNINSTALLED' ? new Date() : null,
    },
  });
  if (status !== 'ACTIVE') invalidateInstallationToken(installation.id);
}

async function handleInstallationRepositoriesEvent(payload) {
  const installation = await getPrisma().githubInstallation.findUnique({
    where: { installationId: BigInt(payload.installation.id) },
  });
  if (!installation) return;
  const removed = Array.isArray(payload.repositories_removed) ? payload.repositories_removed : [];
  const added = Array.isArray(payload.repositories_added) ? payload.repositories_added : [];
  for (const repo of removed) {
    await getPrisma().repository.updateMany({
      where: { installationId: installation.id, githubRepoId: BigInt(repo.id) },
      data: { disabled: true },
    });
  }
  for (const repo of added) {
    await getPrisma().repository.upsert({
      where: { installationId_githubRepoId: { installationId: installation.id, githubRepoId: BigInt(repo.id) } },
      create: {
        installationId: installation.id,
        githubRepoId: BigInt(repo.id),
        owner: repo.full_name.split('/')[0],
        name: repo.name,
        fullName: repo.full_name,
        private: Boolean(repo.private),
        defaultBranch: 'main',
      },
      update: {
        owner: repo.full_name.split('/')[0],
        name: repo.name,
        fullName: repo.full_name,
        private: Boolean(repo.private),
        disabled: false,
      },
    });
  }
}

async function handleRepositoryEvent(payload) {
  if (!payload?.repository?.id || !payload?.installation?.id) return;
  const installation = await getPrisma().githubInstallation.findUnique({
    where: { installationId: BigInt(payload.installation.id) },
  });
  if (!installation) return;
  await getPrisma().repository.updateMany({
    where: { installationId: installation.id, githubRepoId: BigInt(payload.repository.id) },
    data: {
      name: payload.repository.name,
      fullName: payload.repository.full_name,
      owner: payload.repository.owner?.login || payload.repository.full_name.split('/')[0],
      private: Boolean(payload.repository.private),
      archived: Boolean(payload.repository.archived),
      disabled: payload.action === 'deleted',
      defaultBranch: payload.repository.default_branch || 'main',
    },
  });
}

module.exports = {
  upsertInstallation,
  syncInstallationRepositories,
  provisionInstallerGrants,
  setupInstallation,
  revokeGrant,
  disconnectInstallation,
  recordDeletion,
  handleWebhookEvent,
  handleWebhook: handleWebhookEvent,
};
