const { getPrisma } = require('../../db/prisma');
const { forbidden, notFound } = require('../../lib/errors');

async function getAccessibleRepository(userId, repositoryId, options = {}) {
  const prisma = getPrisma();
  const repository = await prisma.repository.findUnique({
    where: { id: repositoryId },
    include: {
      installation: true,
      grants: {
        where: { userId, revokedAt: null },
      },
    },
  });
  if (!repository) throw notFound('Repository not found');
  const grant = repository.grants[0] || null;
  const activeInstallation = repository.installation && repository.installation.status === 'ACTIVE';
  if (!grant || !activeInstallation) {
    throw notFound('Repository not found');
  }
  if (options.managerOnly) {
    const isManager =
      grant.role === 'MANAGER' || String(repository.installation.installedByUserId) === String(userId);
    if (!isManager) throw forbidden('Installation manager access required');
  }
  return { repository, grant, installation: repository.installation };
}

async function listAccessibleRepositories(userId) {
  const prisma = getPrisma();
  const grants = await prisma.repositoryGrant.findMany({
    where: {
      userId,
      revokedAt: null,
      repository: {
        installation: { status: 'ACTIVE' },
      },
    },
    include: {
      repository: {
        include: {
          installation: true,
          snapshots: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
      },
    },
    orderBy: { grantedAt: 'desc' },
  });
  return grants.map((grant) => ({
    id: grant.repository.id,
    githubRepoId: String(grant.repository.githubRepoId),
    owner: grant.repository.owner,
    name: grant.repository.name,
    fullName: grant.repository.fullName,
    description: grant.repository.description,
    private: grant.repository.private,
    defaultBranch: grant.repository.defaultBranch,
    language: grant.repository.language,
    htmlUrl: grant.repository.htmlUrl,
    dataVersion: grant.repository.dataVersion,
    role: grant.role,
    installationId: grant.repository.installationId,
    installationStatus: grant.repository.installation.status,
    latestSnapshot: grant.repository.snapshots[0]
      ? {
          id: grant.repository.snapshots[0].id,
          commitSha: grant.repository.snapshots[0].commitSha,
          status: grant.repository.snapshots[0].status,
          indexedAt: grant.repository.snapshots[0].indexedAt,
        }
      : null,
  }));
}

async function assertManager(repository, userId) {
  const prisma = getPrisma();
  const installation = await prisma.githubInstallation.findUnique({ where: { id: repository.installationId } });
  const grant = await prisma.repositoryGrant.findFirst({
    where: { repositoryId: repository.id, userId, revokedAt: null },
  });
  const isManager =
    (grant && grant.role === 'MANAGER') ||
    (installation && String(installation.installedByUserId) === String(userId));
  if (!isManager) throw forbidden('Installation manager access required');
  return true;
}

module.exports = { getAccessibleRepository, listAccessibleRepositories, assertManager };
