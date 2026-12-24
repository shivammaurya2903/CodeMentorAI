const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { logger } = require('../../lib/logger');
const { redactObject } = require('../../lib/redaction');

/**
 * Best-effort audit trail. Audit failures are logged in redacted form and never
 * break the business operation, but are never silently reported as written.
 */
async function recordAudit({ actorUserId = null, action, resourceType, resourceId = null, requestId = null, metadata = null, ip = null }) {
  try {
    if (!config.databaseUrl) return { recorded: false, reason: 'DATABASE_NOT_CONFIGURED' };
    const prisma = getPrisma();
    if (!prisma.auditLog) return { recorded: false, reason: 'AUDIT_STORE_UNAVAILABLE' };
    await prisma.auditLog.create({
      data: {
        actorUserId,
        action: String(action || 'UNKNOWN').slice(0, 120),
        resourceType: String(resourceType || 'unknown').slice(0, 80),
        resourceId: resourceId ? String(resourceId).slice(0, 191) : null,
        requestId: requestId ? String(requestId).slice(0, 191) : null,
        metadata: metadata ? redactObject(metadata) : undefined,
      },
    });
    return { recorded: true };
  } catch (error) {
    logger.warn({ action, resourceType, err: { message: error?.message } }, 'Audit log write failed');
    return { recorded: false, reason: 'AUDIT_WRITE_FAILED' };
  }
}

async function listAuditForResource(resourceType, resourceId, limit = 50) {
  const prisma = getPrisma();
  return prisma.auditLog.findMany({
    where: { resourceType: String(resourceType), resourceId: String(resourceId) },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(Number(limit) || 50, 1), 200),
  });
}

module.exports = { recordAudit, listAuditForResource };
