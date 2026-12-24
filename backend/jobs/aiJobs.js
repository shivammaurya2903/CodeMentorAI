const { getPrisma } = require('../db/prisma');
const { getAccessibleRepository } = require('../services/repository/access');
const { getSnapshotIndex } = require('../services/intelligence/repositoryService');
const aiGateway = require('../services/ai/gateway');
const { AppError, validationError } = require('../lib/errors');

function validateBase(payload) {
  if (!payload || typeof payload !== 'object') throw validationError('Job payload is invalid');
  const userId = String(payload.userId || '');
  const repositoryId = String(payload.repositoryId || '');
  if (!userId || !repositoryId) throw validationError('Job payload must include userId and repositoryId');
  return { userId, repositoryId };
}

async function assertAuthorized(input) {
  const { repository, grant } = await getAccessibleRepository(input.userId, input.repositoryId);
  if (!grant || String(grant.userId) !== input.userId) {
    throw new AppError('Job authorization is no longer valid', 403, 'JOB_AUTH_REVOKED');
  }
  return repository;
}

/**
 * Generate documentation drafts in a background worker. Drafts are returned as
 * job output and never written to GitHub automatically.
 */
async function documentationJob(payload = {}) {
  const input = validateBase(payload);
  const repository = await assertAuthorized(input);
  const prisma = getPrisma();
  const snapshot = payload.snapshotId
    ? await prisma.repositorySnapshot.findFirst({ where: { id: String(payload.snapshotId), repositoryId: repository.id } })
    : await prisma.repositorySnapshot.findFirst({
      where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
      orderBy: { createdAt: 'desc' },
    });
  if (!snapshot) throw new AppError('Repository must be indexed before generating documentation', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const docType = String(payload.docType || 'readme').slice(0, 40);
  const filePath = payload.filePath ? String(payload.filePath).slice(0, 512) : '';

  let code = '';
  if (filePath) {
    const file = index.fileMap.get(filePath);
    if (!file) throw new AppError('File not found in indexed snapshot', 404, 'FILE_NOT_FOUND');
    code = file.content || '';
  } else {
    code = [
      `Repository: ${repository.fullName}`,
      `Description: ${repository.description || '(none)'}`,
      `Default branch: ${repository.defaultBranch}`,
      `Indexed files: ${snapshot.filesProcessed} of ${snapshot.filesTotal} (truncated: ${snapshot.truncated})`,
      `Languages: ${JSON.stringify(index.languages)}`,
      `Entry points: ${JSON.stringify(index.entryPoints.slice(0, 20))}`,
      `Routes: ${JSON.stringify(index.routeDefinitions.slice(0, 50))}`,
      `Components: ${index.components.slice(0, 40).map((c) => `${c.name} (${c.file})`).join(', ')}`,
      `Database models: ${index.dbModels.map((m) => m.name).join(', ')}`,
      `Config files: ${index.configs.map((c) => c.path).join(', ')}`,
      `Selected file excerpts:\n${Array.from(index.fileMap.values()).filter((f) => f.content && f.isEntry).slice(0, 5).map((f) => `--- ${f.path} ---\n${f.content.slice(0, 1200)}`).join('\n')}`,
    ].join('\n');
  }

  const result = await aiGateway.generateDocumentation({
    userId: input.userId,
    repositoryId: repository.id,
    code,
    filePath,
    docType,
    repositorySummary: {
      fullName: repository.fullName,
      description: repository.description,
      languages: index.languages,
      snapshot: { commitSha: snapshot.commitSha, truncated: snapshot.truncated },
    },
  });

  return {
    repositoryId: repository.id,
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    docType,
    filePath: filePath || null,
    draft: {
      content: result.content,
      files: result.files,
      explanation: result.explanation,
    },
    state: result.state,
    approvalRequired: true,
    writtenToGitHub: false,
    meta: result.meta,
  };
}

module.exports = { documentationJob };
