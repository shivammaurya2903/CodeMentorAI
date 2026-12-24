const crypto = require('crypto');
const { getPrisma } = require('../db/prisma');
const { getAccessibleRepository } = require('../services/repository/access');
const { createSnapshot, getSnapshotIndex } = require('../services/intelligence/repositoryService');
const { runStaticSecurityScan } = require('../services/analysis/securityAnalyzer');
const { runStaticPerformanceScan } = require('../services/analysis/performanceAnalyzer');
const { analyzeArchitecture } = require('../services/analysis/architectureAnalyzer');
const { analyzeTestingMaturity } = require('../services/analysis/testingAnalyzer');
const { getToolStatuses, runScannerTool } = require('../services/security/scannerTools');
const { buildArchitectureGraph } = require('../services/intelligence/architectureGraph');
const { AppError, validationError } = require('../lib/errors');

const ANALYZER_VERSION = 'static-2';
const SCAN_TYPES = ['SECURITY', 'PERFORMANCE', 'DEPENDENCIES', 'TESTS', 'ARCHITECTURE'];
const MAX_FINDINGS = 200;

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') throw validationError('Job payload is invalid');
  const userId = String(payload.userId || '');
  const repositoryId = String(payload.repositoryId || '');
  if (!userId || !repositoryId) throw validationError('Job payload must include userId and repositoryId');
  return {
    userId,
    repositoryId,
    ref: payload.ref ? String(payload.ref) : null,
    snapshotId: payload.snapshotId ? String(payload.snapshotId) : null,
    dataVersion: payload.dataVersion === null || payload.dataVersion === undefined ? null : Number(payload.dataVersion),
    requestId: payload.requestId ? String(payload.requestId) : null,
    types: Array.isArray(payload.types)
      ? [...new Set(payload.types.map((type) => String(type).toUpperCase()).filter((type) => SCAN_TYPES.includes(type)))]
      : ['SECURITY', 'PERFORMANCE'],
  };
}

async function assertAuthorized(payload) {
  const { repository, grant } = await getAccessibleRepository(payload.userId, payload.repositoryId);
  if (!grant || !grant.userId || String(grant.userId) !== payload.userId) {
    throw new AppError('Job authorization is no longer valid', 403, 'JOB_AUTH_REVOKED');
  }
  if (payload.dataVersion !== null && Number(repository.dataVersion) !== payload.dataVersion) {
    throw new AppError('Repository data changed while job was queued', 409, 'JOB_STALE_DATA_VERSION');
  }
  return { repository, grant };
}

async function indexRepositoryJob(payload) {
  const input = validatePayload(payload);
  await assertAuthorized(input);
  const snapshot = await createSnapshot(input.repositoryId, input.userId, { ref: input.ref || undefined });
  return {
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    ref: snapshot.ref,
    status: snapshot.status,
    filesTotal: snapshot.filesTotal,
    filesProcessed: snapshot.filesProcessed,
    filesSkipped: snapshot.filesSkipped,
    truncated: snapshot.truncated,
  };
}

function findingKey(repositoryId, analyzer, finding, path) {
  return crypto.createHash('sha256').update([
    repositoryId,
    analyzer,
    finding.ruleId || finding.title,
    path,
    finding.line || 0,
  ].join(':')).digest('hex');
}

function normalizeFinding(finding) {
  return {
    ruleId: finding.ruleId || finding.id || null,
    title: String(finding.title || finding.message || 'Static analysis finding').slice(0, 240),
    severity: String(finding.severity || 'medium').toLowerCase(),
    category: String(finding.type || finding.category || 'quality').toLowerCase(),
    cwe: finding.cwe ? String(finding.cwe).slice(0, 60) : null,
    owasp: finding.owasp ? String(finding.owasp).slice(0, 120) : null,
    filePath: String(finding.file || finding.filePath || ''),
    line: Number(finding.line) || null,
    endLine: Number(finding.endLine) || null,
    evidence: String(finding.evidence || '').slice(0, 1000),
    impact: String(finding.impact || '').slice(0, 2000),
    recommendation: String(finding.fix || finding.recommendation || finding.remediation || '').slice(0, 2000),
    confidence: String(finding.confidence || 'medium').toLowerCase(),
    source: finding.source || null,
    metadata: finding.metadata || null,
  };
}

function validateFinding(finding, fileMap) {
  const file = fileMap.get(finding.filePath);
  if (!file) return false;
  if (finding.line !== null && (!Number.isInteger(finding.line) || finding.line < 1 || finding.line > Math.max(1, file.lines || 0))) {
    return false;
  }
  return true;
}

async function persistFinding(prisma, input, snapshot, scanRun, analyzerRun, analyzer, finding) {
  const key = findingKey(input.repositoryId, analyzer, finding, finding.filePath);
  const provenance = {
    analyzer,
    analyzerVersion: ANALYZER_VERSION,
    ruleId: finding.ruleId || finding.title,
    cwe: finding.cwe || null,
    owasp: finding.owasp || null,
    excerptOnly: true,
    source: finding.source || 'static_analysis',
    channel: 'deterministic',
  };
  const record = await prisma.finding.upsert({
    where: { repositoryId_findingKey: { repositoryId: input.repositoryId, findingKey: key } },
    update: {
      snapshotId: snapshot.id,
      scanRunId: scanRun.id,
      analyzerRunId: analyzerRun.id,
      severity: finding.severity,
      category: finding.category,
      cwe: finding.cwe || null,
      owasp: finding.owasp || null,
      title: finding.title,
      filePath: finding.filePath,
      startLine: finding.line,
      endLine: finding.endLine || finding.line,
      impact: finding.impact || null,
      recommendation: finding.recommendation || null,
      confidence: finding.confidence,
      verificationStatus: 'NOT_VALIDATED',
      provenance,
      updatedAt: new Date(),
    },
    create: {
      findingKey: key,
      repositoryId: input.repositoryId,
      snapshotId: snapshot.id,
      scanRunId: scanRun.id,
      analyzerRunId: analyzerRun.id,
      severity: finding.severity,
      category: finding.category,
      cwe: finding.cwe || null,
      owasp: finding.owasp || null,
      title: finding.title,
      filePath: finding.filePath,
      startLine: finding.line,
      endLine: finding.endLine || finding.line,
      evidence: finding.evidence || null,
      impact: finding.impact || null,
      recommendation: finding.recommendation || null,
      confidence: finding.confidence,
      verificationStatus: 'NOT_VALIDATED',
      status: 'OPEN',
      provenance,
    },
  });
  await prisma.findingEvidence.create({
    data: {
      findingId: record.id,
      kind: 'excerpt',
      filePath: finding.filePath,
      startLine: finding.line,
      endLine: finding.endLine || finding.line,
      excerpt: finding.evidence || null,
      metadata: { analyzer, analyzerVersion: ANALYZER_VERSION, source: finding.source || 'static_analysis', cwe: finding.cwe || null, owasp: finding.owasp || null },
    },
  });
  return record;
}

async function runStaticAnalyzer(prisma, input, snapshot, index, type) {
  const analyzer = type === 'SECURITY' ? 'static-security' : 'static-performance';
  const scanRun = await prisma.scanRun.create({
    data: {
      repositoryId: input.repositoryId,
      snapshotId: snapshot.id,
      type,
      tool: analyzer,
      status: 'RUNNING',
      startedAt: new Date(),
      coverage: { filesAvailable: index.fileMap.size, filesScanned: 0, excerptOnly: true },
      summary: { analyzerVersion: ANALYZER_VERSION },
    },
  });
  const analyzerRun = await prisma.analyzerRun.create({
    data: {
      scanRunId: scanRun.id,
      snapshotId: snapshot.id,
      analyzer,
      status: 'RUNNING',
      startedAt: new Date(),
      coverage: { filesAvailable: index.fileMap.size, filesScanned: 0, excerptOnly: true },
    },
  });

  const rawFindings = [];
  let filesScanned = 0;
  let truncated = false;
  for (const file of index.fileMap.values()) {
    if (!file.content) continue;
    filesScanned += 1;
    const result = type === 'SECURITY'
      ? runStaticSecurityScan(file.content, file.path)
      : runStaticPerformanceScan(file.content, file.path);
    for (const item of result) rawFindings.push({ ...normalizeFinding(item), filePath: file.path });
    if (rawFindings.length >= MAX_FINDINGS) {
      truncated = true;
      break;
    }
  }

  // External security tools run only when explicitly enabled and available.
  let toolStatuses = null;
  if (type === 'SECURITY') {
    const statuses = await getToolStatuses();
    toolStatuses = statuses.tools;
    if (statuses.enabled) {
      for (const tool of Object.keys(statuses.tools)) {
        const status = statuses.tools[tool];
        if (status.status !== 'available') continue;
        const result = await runScannerTool(tool, input.repositoryId);
        toolStatuses[tool] = { ...status, status: result.status, reason: result.reason || null, durationMs: result.durationMs || 0, findings: (result.findings || []).length };
        for (const raw of result.findings || []) {
          rawFindings.push({ ...normalizeFinding(raw), source: tool });
          if (rawFindings.length >= MAX_FINDINGS) { truncated = true; break; }
        }
      }
    }
  }

  const accepted = [];
  const rejected = [];
  for (const finding of rawFindings.slice(0, MAX_FINDINGS)) {
    if (!validateFinding(finding, index.fileMap)) {
      rejected.push({ filePath: finding.filePath, line: finding.line, reason: 'Snapshot evidence validation failed' });
      continue;
    }
    const record = await persistFinding(prisma, input, snapshot, scanRun, analyzerRun, analyzer, finding);
    accepted.push({ id: record.id, severity: finding.severity, category: finding.category });
  }

  await assertAuthorized(input);
  const finishedAt = new Date();
  const coverage = {
    filesAvailable: index.fileMap.size,
    filesScanned,
    excerptOnly: true,
    truncated,
    toolStatuses,
  };
  const summary = {
    findings: accepted.length,
    rejected: rejected.length,
    analyzerVersion: ANALYZER_VERSION,
    analysisMethod: 'ast+deterministic',
    externalTools: toolStatuses ? Object.fromEntries(Object.entries(toolStatuses).map(([name, value]) => [name, { status: value.status, reason: value.reason || null }])) : { disabled: true },
  };
  await prisma.analyzerRun.update({
    where: { id: analyzerRun.id },
    data: { status: rejected.length ? 'PARTIAL' : 'COMPLETED', finishedAt, summary, coverage },
  });
  await prisma.scanRun.update({
    where: { id: scanRun.id },
    data: { status: rejected.length ? 'PARTIAL' : 'COMPLETED', finishedAt, coverage, summary },
  });
  return { scanRunId: scanRun.id, analyzerRunId: analyzerRun.id, type, findings: accepted.length, rejected: rejected.length, coverage, summary };
}

async function runDependencyAnalyzer(prisma, input, snapshot, index) {
  const scanRun = await prisma.scanRun.create({
    data: {
      repositoryId: input.repositoryId,
      snapshotId: snapshot.id,
      type: 'DEPENDENCIES',
      tool: 'dependency-inventory+osv',
      status: 'RUNNING',
      startedAt: new Date(),
      coverage: { excerptOnly: true },
    },
  });
  const analyzerRun = await prisma.analyzerRun.create({
    data: {
      scanRunId: scanRun.id,
      snapshotId: snapshot.id,
      analyzer: 'dependency',
      status: 'RUNNING',
      startedAt: new Date(),
      coverage: { excerptOnly: true },
    },
  });
  const manifests = [];
  let dependenciesDeclared = 0;
  let parseErrors = 0;
  for (const [path, file] of index.fileMap.entries()) {
    if (!/package\.json$/i.test(path) || !file.content) continue;
    try {
      const pkg = JSON.parse(file.content);
      const deps = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
      dependenciesDeclared += deps;
      manifests.push({ path, name: pkg.name || null, dependencies: deps });
    } catch {
      parseErrors += 1;
    }
  }

  let toolStatuses = null;
  const accepted = [];
  const rejected = [];
  const statuses = await getToolStatuses();
  toolStatuses = statuses.tools;
  if (statuses.enabled && statuses.tools['osv-scanner']?.status === 'available') {
    const result = await runScannerTool('osv-scanner', input.repositoryId);
    toolStatuses['osv-scanner'] = { ...statuses.tools['osv-scanner'], status: result.status, reason: result.reason || null, durationMs: result.durationMs || 0, findings: (result.findings || []).length };
    for (const raw of result.findings || []) {
      const finding = { ...normalizeFinding(raw), filePath: raw.filePath || manifests[0]?.path || 'package.json' };
      if (!validateFinding(finding, index.fileMap)) {
        rejected.push({ filePath: finding.filePath, line: finding.line, reason: 'Snapshot evidence validation failed' });
        continue;
      }
      const record = await persistFinding(prisma, input, snapshot, scanRun, analyzerRun, 'dependency', finding);
      accepted.push({ id: record.id, severity: finding.severity, category: finding.category });
    }
  }

  await assertAuthorized(input);
  const finishedAt = new Date();
  const coverage = { manifestsFound: manifests.length, excerptOnly: true, toolStatuses };
  const summary = {
    dependenciesDeclared,
    manifests,
    parseErrors,
    findings: accepted.length,
    rejected: rejected.length,
    analyzerVersion: ANALYZER_VERSION,
    note: manifests.length === 0
      ? 'No package.json manifests were found in the indexed excerpt window.'
      : 'Dependency inventory derived from indexed package.json excerpts. OSV findings are only reported when the OSV scanner actually runs.',
  };
  await prisma.analyzerRun.update({ where: { id: analyzerRun.id }, data: { status: 'COMPLETED', finishedAt, summary, coverage } });
  await prisma.scanRun.update({ where: { id: scanRun.id }, data: { status: 'COMPLETED', finishedAt, coverage, summary } });
  return { scanRunId: scanRun.id, analyzerRunId: analyzerRun.id, type: 'DEPENDENCIES', findings: accepted.length, rejected: rejected.length, coverage, summary };
}

async function runSummaryAnalyzer(prisma, input, snapshot, index, type) {
  const tool = type === 'TESTS' ? 'testing-maturity' : 'architecture';
  const scanRun = await prisma.scanRun.create({
    data: {
      repositoryId: input.repositoryId,
      snapshotId: snapshot.id,
      type,
      tool,
      status: 'RUNNING',
      startedAt: new Date(),
      coverage: { filesAvailable: index.fileMap.size, excerptOnly: true },
    },
  });
  let summary;
  if (type === 'TESTS') {
    summary = analyzeTestingMaturity(index);
  } else {
    const architecture = analyzeArchitecture(index);
    const graph = buildArchitectureGraph({ files: Array.from(index.fileMap.values()), symbols: index.symbols, edges: index.edges });
    summary = {
      stack: architecture.stack,
      graphSummary: graph.summary,
      circularDependencyGroups: graph.circularDependencies.length,
      highCouplingFiles: graph.coupling.slice(0, 10),
    };
  }
  await assertAuthorized(input);
  const finishedAt = new Date();
  const coverage = { filesAvailable: index.fileMap.size, filesScanned: index.fileMap.size, excerptOnly: true, toolStatuses: null };
  await prisma.scanRun.update({
    where: { id: scanRun.id },
    data: { status: 'COMPLETED', finishedAt, coverage, summary: { ...summary, analyzerVersion: ANALYZER_VERSION } },
  });
  return { scanRunId: scanRun.id, type, findings: 0, rejected: 0, coverage, summary };
}

async function runAnalyzer(prisma, input, snapshot, index, type) {
  if (type === 'SECURITY' || type === 'PERFORMANCE') return runStaticAnalyzer(prisma, input, snapshot, index, type);
  if (type === 'DEPENDENCIES') return runDependencyAnalyzer(prisma, input, snapshot, index);
  if (type === 'TESTS' || type === 'ARCHITECTURE') return runSummaryAnalyzer(prisma, input, snapshot, index, type);
  throw validationError(`Unsupported scan type: ${type}`);
}

async function scanRepositoryJob(payload) {
  const input = validatePayload(payload);
  await assertAuthorized(input);
  const prisma = getPrisma();
  const snapshot = await prisma.repositorySnapshot.findFirst({
    where: {
      id: input.snapshotId,
      repositoryId: input.repositoryId,
      status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] },
    },
  });
  if (!snapshot) throw new AppError('Indexed snapshot not found for repository', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const types = input.types.length ? input.types : ['SECURITY'];
  const results = [];
  for (const type of types) {
    results.push(await runAnalyzer(prisma, input, snapshot, index, type));
  }
  return { snapshotId: snapshot.id, commitSha: snapshot.commitSha, results };
}

module.exports = { indexRepositoryJob, scanRepositoryJob, findingKey, validateFinding, normalizeFinding, SCAN_TYPES };
