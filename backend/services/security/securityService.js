const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');
const { getToolStatuses } = require('./scannerTools');
const { recordAudit } = require('../audit/auditService');
const { AppError, notFound, validationError } = require('../../lib/errors');

const LIFECYCLE_TO_STATUS = {
  new: 'OPEN',
  confirmed: 'ACKNOWLEDGED',
  false_positive: 'FALSE_POSITIVE',
  accepted_risk: 'DEFERRED',
  fixed: 'RESOLVED',
  reopened: 'OPEN',
  open: 'OPEN',
  acknowledged: 'ACKNOWLEDGED',
  deferred: 'DEFERRED',
  resolved: 'RESOLVED',
};

const STATUS_TO_LIFECYCLE = {
  OPEN: 'new',
  ACKNOWLEDGED: 'confirmed',
  FALSE_POSITIVE: 'false_positive',
  DEFERRED: 'accepted_risk',
  RESOLVED: 'fixed',
};

const GROUP_FIELDS = new Set(['severity', 'cwe', 'owasp', 'file', 'module', 'snapshot', 'scanDate', 'category', 'status']);

function mapFinding(finding) {
  return {
    id: finding.id,
    findingKey: finding.findingKey,
    repositoryId: finding.repositoryId,
    repository: finding.repository ? { id: finding.repository.id, fullName: finding.repository.fullName } : undefined,
    snapshotId: finding.snapshotId,
    scanRunId: finding.scanRunId,
    analyzerRunId: finding.analyzerRunId,
    severity: String(finding.severity || 'medium').toLowerCase(),
    category: finding.category,
    cwe: finding.cwe || null,
    owasp: finding.owasp || null,
    title: finding.title,
    filePath: finding.filePath,
    startLine: finding.startLine,
    endLine: finding.endLine,
    evidence: finding.evidence,
    rootCause: finding.rootCause,
    impact: finding.impact,
    recommendation: finding.recommendation,
    confidence: finding.confidence,
    verificationStatus: finding.verificationStatus,
    status: finding.status,
    lifecycleStatus: STATUS_TO_LIFECYCLE[finding.status] || 'new',
    provenance: finding.provenance || null,
    createdAt: finding.createdAt,
    updatedAt: finding.updatedAt,
  };
}

async function accessibleRepositoryIds(userId) {
  const grants = await getPrisma().repositoryGrant.findMany({
    where: { userId, revokedAt: null, repository: { installation: { status: 'ACTIVE' } } },
    select: { repositoryId: true },
  });
  return grants.map((grant) => grant.repositoryId);
}

function buildWhere(query, repositoryIds) {
  const where = {};
  if (repositoryIds.length === 1) where.repositoryId = repositoryIds[0];
  else where.repositoryId = { in: repositoryIds };
  if (query.repositoryId) where.repositoryId = String(query.repositoryId);
  if (query.snapshotId) where.snapshotId = String(query.snapshotId);
  if (query.scanRunId) where.scanRunId = String(query.scanRunId);
  if (query.severity) {
    const values = String(query.severity).toLowerCase().split(',').map((s) => s.trim()).filter((s) => ['critical', 'high', 'medium', 'low', 'info'].includes(s));
    if (values.length) where.severity = { in: values };
  }
  if (query.category) where.category = String(query.category).toLowerCase();
  if (query.cwe) where.cwe = String(query.cwe);
  if (query.owasp) where.owasp = String(query.owasp);
  if (query.filePath) where.filePath = { contains: String(query.filePath).slice(0, 200) };
  if (query.status) {
    const mapped = LIFECYCLE_TO_STATUS[String(query.status).toLowerCase()];
    if (mapped) where.status = mapped;
  }
  if (query.q) where.title = { contains: String(query.q).slice(0, 200) };
  if (query.from || query.to) {
    where.createdAt = {};
    if (query.from && !Number.isNaN(new Date(query.from).getTime())) where.createdAt.gte = new Date(query.from);
    if (query.to && !Number.isNaN(new Date(query.to).getTime())) where.createdAt.lte = new Date(query.to);
  }
  return where;
}

function countBy(items, selector) {
  const out = {};
  for (const item of items) {
    const key = String(selector(item) || 'unknown');
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

async function listFindings(userId, query = {}) {
  const prisma = getPrisma();
  let repositoryIds;
  if (query.repositoryId) {
    await getAccessibleRepository(userId, String(query.repositoryId));
    repositoryIds = [String(query.repositoryId)];
  } else {
    repositoryIds = await accessibleRepositoryIds(userId);
    if (repositoryIds.length === 0) {
      return { findings: [], total: 0, limit: 25, offset: 0, counts: { bySeverity: {}, byStatus: {}, byLifecycle: {}, byCategory: {} }, groups: null, note: 'No accessible repositories.' };
    }
  }
  const where = buildWhere(query, repositoryIds);
  const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const rows = await prisma.finding.findMany({
    where,
    include: { repository: { select: { id: true, fullName: true } } },
    orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }],
    take: 5000,
  });
  const filtered = query.module
    ? rows.filter((row) => {
        const moduleName = String(row.filePath || '').split('/')[0] || '(root)';
        return moduleName === String(query.module);
      })
    : rows;
  const mapped = filtered.map(mapFinding);
  const groups = query.groupBy && GROUP_FIELDS.has(String(query.groupBy))
    ? countBy(mapped, (finding) => {
        const field = String(query.groupBy);
        if (field === 'file') return finding.filePath || '(unknown)';
        if (field === 'module') return String(finding.filePath || '').split('/')[0] || '(root)';
        if (field === 'snapshot') return finding.snapshotId || '(none)';
        if (field === 'scanDate') return finding.createdAt ? new Date(finding.createdAt).toISOString().slice(0, 10) : 'unknown';
        if (field === 'status') return finding.lifecycleStatus;
        return finding[field] || '(none)';
      })
    : null;

  return {
    findings: mapped.slice(offset, offset + limit),
    total: mapped.length,
    limit,
    offset,
    counts: {
      bySeverity: countBy(mapped, (f) => f.severity),
      byStatus: countBy(mapped, (f) => f.status),
      byLifecycle: countBy(mapped, (f) => f.lifecycleStatus),
      byCategory: countBy(mapped, (f) => f.category),
      byCwe: countBy(mapped, (f) => f.cwe || 'unmapped'),
    },
    groups,
    groupBy: groups ? String(query.groupBy) : null,
    deduplication: 'Findings are deduplicated per repository by a stable findingKey (analyzer + rule + file + line).',
  };
}

async function getFindingDetail(userId, findingId) {
  const prisma = getPrisma();
  const finding = await prisma.finding.findUnique({
    where: { id: String(findingId) },
    include: {
      repository: { select: { id: true, fullName: true } },
      evidenceRows: true,
      events: { orderBy: { createdAt: 'desc' }, take: 100 },
      patches: { select: { id: true, status: true, filePath: true, risk: true, createdAt: true } },
    },
  });
  if (!finding) throw notFound('Finding not found');
  await getAccessibleRepository(userId, finding.repositoryId);
  return {
    finding: mapFinding(finding),
    evidence: finding.evidenceRows,
    history: finding.events,
    patches: finding.patches,
  };
}

async function updateFindingStatus({ userId, findingId, status, note = null, requestId = null }) {
  const normalized = String(status || '').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LIFECYCLE_TO_STATUS, normalized)) {
    throw validationError('status must be one of new, confirmed, false_positive, accepted_risk, fixed, reopened');
  }
  const prisma = getPrisma();
  const finding = await prisma.finding.findUnique({ where: { id: String(findingId) } });
  if (!finding) throw notFound('Finding not found');
  await getAccessibleRepository(userId, finding.repositoryId);
  const targetStatus = LIFECYCLE_TO_STATUS[normalized];
  const fromLifecycle = STATUS_TO_LIFECYCLE[finding.status] || 'new';
  const metadata = { repositoryId: finding.repositoryId, findingKey: finding.findingKey, note: note ? String(note).slice(0, 1000) : null };
  const [updated, event] = await prisma.$transaction([
    prisma.finding.update({ where: { id: finding.id }, data: { status: targetStatus, updatedAt: new Date() } }),
    prisma.findingEvent.create({
      data: {
        findingId: finding.id,
        fromStatus: fromLifecycle,
        toStatus: normalized,
        note: note ? String(note).slice(0, 2000) : null,
        actorUserId: userId,
        metadata,
      },
    }),
  ]);
  await recordAudit({
    actorUserId: userId,
    action: 'FINDING_STATUS_CHANGED',
    resourceType: 'Finding',
    resourceId: finding.id,
    requestId,
    metadata: { from: fromLifecycle, to: normalized, repositoryId: finding.repositoryId },
  });
  return {
    finding: mapFinding(updated),
    event,
    lifecycleStatus: normalized,
  };
}

async function getSecuritySummary(userId, repositoryId) {
  await getAccessibleRepository(userId, String(repositoryId));
  const prisma = getPrisma();
  const [latestScan, scans, findings, toolStatuses] = await Promise.all([
    prisma.scanRun.findFirst({
      where: { repositoryId: String(repositoryId), type: 'SECURITY' },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.scanRun.findMany({
      where: { repositoryId: String(repositoryId) },
      orderBy: { createdAt: 'desc' },
      take: 15,
    }),
    prisma.finding.findMany({
      where: { repositoryId: String(repositoryId) },
      select: { severity: true, status: true, category: true, cwe: true, owasp: true, snapshotId: true },
      take: 5000,
    }),
    getToolStatuses().catch(() => ({ enabled: false, tools: {} })),
  ]);

  const counts = {
    total: findings.length,
    bySeverity: countBy(findings, (f) => String(f.severity || 'medium').toLowerCase()),
    byStatus: countBy(findings, (f) => f.status),
    byLifecycle: countBy(findings, (f) => STATUS_TO_LIFECYCLE[f.status] || 'new'),
    byCategory: countBy(findings, (f) => f.category),
  };

  let classification = 'not_run';
  let reason = 'No security scan has been run for this repository.';
  if (latestScan) {
    const coverage = latestScan.coverage || {};
    const tools = coverage.toolStatuses || {};
    const toolProblems = Object.values(tools).filter((tool) => ['failed', 'unavailable'].includes(tool?.status)).map((tool) => tool.tool);
    const toolsDisabled = Object.values(tools).filter((tool) => tool?.status === 'disabled').map((tool) => tool.tool);
    if (latestScan.status === 'FAILED') {
      classification = 'scan_failed';
      reason = 'The latest security scan failed; results are incomplete.';
    } else if (latestScan.status === 'PARTIAL' || coverage.truncated || coverage.excerptOnly || (coverage.filesScanned || 0) < (coverage.filesAvailable || 0) || toolProblems.length > 0 || toolsDisabled.length > 0) {
      classification = 'partial_scan';
      const reasons = [];
      if (latestScan.status === 'PARTIAL') reasons.push('analyzer reported partial results');
      if (coverage.truncated) reasons.push('scan truncated');
      if (coverage.excerptOnly) reasons.push('scan used bounded redacted excerpts instead of full files');
      if ((coverage.filesScanned || 0) < (coverage.filesAvailable || 0)) reasons.push(`${coverage.filesAvailable - coverage.filesScanned} file(s) were not scanned`);
      if (toolProblems.length) reasons.push(`external tool problem: ${toolProblems.join(', ')}`);
      if (toolsDisabled.length) reasons.push(`external tools disabled: ${toolsDisabled.join(', ')}`);
      reason = `Coverage is partial: ${reasons.join('; ')}.`;
    } else if (findings.length === 0) {
      classification = 'no_findings';
      reason = 'The scan completed over full coverage and reported no findings. This is not a guarantee that the repository is secure.';
    } else {
      classification = 'complete';
      reason = 'The latest security scan completed over full coverage.';
    }
  }

  return {
    repositoryId: String(repositoryId),
    classification,
    reason,
    secureClaim: false,
    assurance: 'No scan result should be interpreted as proof that the repository is secure.',
    latestScan: latestScan ? {
      id: latestScan.id,
      status: latestScan.status,
      tool: latestScan.tool,
      snapshotId: latestScan.snapshotId,
      createdAt: latestScan.createdAt,
      startedAt: latestScan.startedAt,
      finishedAt: latestScan.finishedAt,
      coverage: latestScan.coverage,
      summary: latestScan.summary,
      error: latestScan.error,
    } : null,
    scans: scans.map((scan) => ({
      id: scan.id,
      type: scan.type,
      tool: scan.tool,
      status: scan.status,
      snapshotId: scan.snapshotId,
      createdAt: scan.createdAt,
      coverage: scan.coverage,
      summary: scan.summary,
    })),
    counts,
    externalTools: { configured: toolStatuses.enabled, tools: toolStatuses.tools },
  };
}

module.exports = {
  LIFECYCLE_TO_STATUS,
  STATUS_TO_LIFECYCLE,
  GROUP_FIELDS,
  mapFinding,
  listFindings,
  getFindingDetail,
  updateFindingStatus,
  getSecuritySummary,
};
