const config = require('../config');
const { getPrisma } = require('../db/prisma');
const { logger } = require('../lib/logger');

function cutoff(days) {
  return new Date(Date.now() - Math.max(1, Number(days) || 30) * 24 * 60 * 60 * 1000);
}

/**
 * Periodic retention job. Deletes only expired/ephemeral records and old
 * non-latest snapshots; never touches active grants, current snapshots or
 * user identities.
 */
async function runMaintenanceJob(payload = {}) {
  if (!config.databaseUrl) {
    return { skipped: true, reason: 'DATABASE_NOT_CONFIGURED' };
  }
  const prisma = getPrisma();
  const now = new Date();
  const result = {
    startedAt: now.toISOString(),
    pruned: {},
  };

  try {
    if (prisma.session?.deleteMany) {
      const sessions = await prisma.session.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: now } },
            { revokedAt: { not: null, lt: cutoff(7) } },
          ],
        },
      });
      result.pruned.sessions = sessions.count;
    }
  } catch (error) {
    result.pruned.sessionsError = error.message;
  }

  try {
    if (prisma.chatSession?.deleteMany) {
      const chats = await prisma.chatSession.deleteMany({
        where: { updatedAt: { lt: cutoff(config.retention.chatDays) } },
      });
      result.pruned.chatSessions = chats.count;
    }
  } catch (error) {
    result.pruned.chatSessionsError = error.message;
  }

  try {
    if (prisma.aIUsage?.deleteMany) {
      const usage = await prisma.aIUsage.deleteMany({
        where: { createdAt: { lt: cutoff(config.retention.usageDays) } },
      });
      result.pruned.aiUsage = usage.count;
    }
  } catch (error) {
    result.pruned.aiUsageError = error.message;
  }

  try {
    if (prisma.webhookDelivery?.deleteMany) {
      const deliveries = await prisma.webhookDelivery.deleteMany({
        where: { receivedAt: { lt: cutoff(30) }, status: { in: ['PROCESSED', 'IGNORED', 'FAILED'] } },
      });
      result.pruned.webhookDeliveries = deliveries.count;
    }
  } catch (error) {
    result.pruned.webhookDeliveriesError = error.message;
  }

  try {
    if (prisma.repositorySnapshot?.findMany && prisma.repositorySnapshot?.deleteMany) {
      const staleCutoff = cutoff(config.retention.inactiveSnapshotDays);
      const oldSnapshots = await prisma.repositorySnapshot.findMany({
        where: { createdAt: { lt: staleCutoff } },
        select: { id: true, repositoryId: true },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      const latestByRepo = new Map();
      for (const snapshot of oldSnapshots) {
        if (!latestByRepo.has(snapshot.repositoryId)) latestByRepo.set(snapshot.repositoryId, snapshot.id);
      }
      const toDelete = oldSnapshots.filter((snapshot) => latestByRepo.get(snapshot.repositoryId) !== snapshot.id).map((snapshot) => snapshot.id);
      if (toDelete.length > 0) {
        const deleted = await prisma.repositorySnapshot.deleteMany({ where: { id: { in: toDelete } } });
        result.pruned.oldSnapshots = deleted.count;
      } else {
        result.pruned.oldSnapshots = 0;
      }
    }
  } catch (error) {
    result.pruned.oldSnapshotsError = error.message;
  }

  result.finishedAt = new Date().toISOString();
  if (payload.requestId) result.requestId = payload.requestId;
  logger.info({ pruned: result.pruned }, 'Maintenance job completed');
  return result;
}

module.exports = { runMaintenanceJob };
