const express = require('express');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../../services/repository/access');
const { getSnapshotIndex } = require('../../services/intelligence/repositoryService');
const { analyzeImpact } = require('../../services/intelligence/architectureGraph');
const { analyzeArchitecture } = require('../../services/analysis/architectureAnalyzer');
const { analyzeTestingMaturity } = require('../../services/analysis/testingAnalyzer');
const { runStaticSecurityScan } = require('../../services/analysis/securityAnalyzer');
const { runStaticPerformanceScan } = require('../../services/analysis/performanceAnalyzer');
const { generateProjectHealthScorecard } = require('../../services/reporting/healthDashboardService');
const aiGateway = require('../../services/ai/gateway');

const router = express.Router();

async function latestSnapshotForRepo(repositoryId) {
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  return snapshot;
}

function normalizeConfidence(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.min(1, value));
  const text = String(value || '').toLowerCase();
  if (text === 'high') return 0.9;
  if (text === 'medium') return 0.65;
  if (text === 'low') return 0.35;
  return 0.5;
}

function findingsToResponse(findings) {
  return findings.map((f, i) => ({
    ruleId: f.ruleId || f.id || `rule-${i + 1}`,
    severity: String(f.severity || 'medium').toLowerCase(),
    category: f.type || f.category || 'security',
    cwe: f.cwe || null,
    owasp: f.owasp || null,
    filePath: f.filePath || f.file || '',
    line: f.line || null,
    endLine: f.endLine || f.line || null,
    message: f.message || f.title || '',
    title: f.title || f.message || '',
    evidence: f.evidence || '',
    impact: f.impact || '',
    remediation: f.fix || f.remediation || f.recommendation || '',
    confidence: normalizeConfidence(f.confidence),
    confidenceLabel: ['low', 'medium', 'high'].includes(String(f.confidence || '').toLowerCase()) ? String(f.confidence).toLowerCase() : 'medium',
    source: f.source || (f.channel === 'deterministic' ? 'static' : 'ai'),
    validationStatus: f.validationStatus || 'NOT_VALIDATED',
    lineVerified: f.lineVerified !== undefined ? f.lineVerified : null,
  }));
}

function aiStateFromError(error) {
  if (error?.code === 'AI_DISABLED') return 'disabled';
  if (['AI_NOT_CONFIGURED', 'AI_PROVIDER_UNSUPPORTED', 'POLICY_DENIED', 'CONSENT_REQUIRED', 'AI_BUDGET_EXCEEDED'].includes(error?.code)) return 'unavailable';
  return 'failed';
}

router.post('/review', asyncHandler(async (req, res) => {
  const { code, language = 'javascript', filePath = '' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  if (code.length > 50000) throw new AppError('Code too large. Maximum 50000 characters allowed.', 413, 'PAYLOAD_TOO_LARGE');
  const result = await aiGateway.reviewCode({ userId: req.userId, code, language: String(language).slice(0, 40), filePath: String(filePath).slice(0, 512) });
  res.json(success(result));
}));

router.post('/explain', asyncHandler(async (req, res) => {
  const { code, language = 'javascript' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  if (code.length > 50000) throw new AppError('Code too large. Maximum 50000 characters allowed.', 413, 'PAYLOAD_TOO_LARGE');
  const result = await aiGateway.explainCode({ userId: req.userId, code, language: String(language).slice(0, 40) });
  res.json(success(result));
}));

router.post('/security', asyncHandler(async (req, res) => {
  const { repositoryId, snapshotId, filePath, code } = req.body || {};
  if (repositoryId) {
    await getAccessibleRepository(req.userId, repositoryId);
    const snapshot = snapshotId
      ? await getPrisma().repositorySnapshot.findUnique({ where: { id: String(snapshotId) } })
      : await latestSnapshotForRepo(repositoryId);
    if (!snapshot || snapshot.repositoryId !== repositoryId) throw new AppError('Snapshot not found for repository', 404, 'NOT_FOUND');
    const index = await getSnapshotIndex(snapshot.id);
    const all = [];
    let filesScanned = 0;
    let truncated = false;
    for (const [path, file] of index.fileMap.entries()) {
      if (!file.content) continue;
      if (filePath && path !== filePath) continue;
      filesScanned += 1;
      all.push(...runStaticSecurityScan(file.content, path));
      if (all.length >= 200) { truncated = true; break; }
    }
    return res.json(success({
      snapshotId: snapshot.id,
      commitSha: snapshot.commitSha,
      findings: findingsToResponse(all.slice(0, 200)),
      summary: { total: all.length },
      coverage: {
        filesAvailable: index.fileMap.size,
        filesScanned,
        truncated: truncated || Boolean(snapshot.truncated),
        excerptOnly: true,
        note: 'Quick scan endpoint inspects bounded redacted excerpts only; use queued scans for persisted findings and coverage records.',
      },
    }));
  }
  if (!code) throw new AppError('code or repositoryId is required', 400, 'VALIDATION_ERROR');
  const staticFindings = runStaticSecurityScan(code, filePath || 'file.js');
  let ai = { findings: [], state: 'not_run', summary: 'AI audit not run.' };
  try {
    const result = await aiGateway.generateSecurityAudit({ userId: req.userId, repositoryId: null, code, filePath: filePath || 'file.js' });
    ai = { findings: result.findings || [], state: result.state || 'completed', summary: result.summary || 'AI audit complete.', metadata: result.meta || null };
  } catch (error) {
    ai = { findings: [], state: aiStateFromError(error), summary: `AI audit was not completed (${error.code || 'AI_REQUEST_FAILED'}).`, error: error.code || 'AI_REQUEST_FAILED' };
  }
  res.json(success({
    findings: [...findingsToResponse(staticFindings), ...(ai.findings || [])],
    summary: ai.summary || 'Static scan complete',
    aiReview: { state: ai.state, summary: ai.summary, error: ai.error || null, meta: ai.metadata || null },
    coverage: { excerptOnly: false, note: 'Scanned the provided code only.' },
  }));
}));

router.post('/performance', asyncHandler(async (req, res) => {
  const { repositoryId, snapshotId, filePath, code } = req.body || {};
  if (repositoryId) {
    await getAccessibleRepository(req.userId, repositoryId);
    const snapshot = snapshotId
      ? await getPrisma().repositorySnapshot.findUnique({ where: { id: String(snapshotId) } })
      : await latestSnapshotForRepo(repositoryId);
    if (!snapshot || snapshot.repositoryId !== repositoryId) throw new AppError('Snapshot not found for repository', 404, 'NOT_FOUND');
    const index = await getSnapshotIndex(snapshot.id);
    const all = [];
    let filesScanned = 0;
    let truncated = false;
    for (const [path, file] of index.fileMap.entries()) {
      if (!file.content || (filePath && path !== filePath)) continue;
      filesScanned += 1;
      all.push(...runStaticPerformanceScan(file.content, path));
      if (all.length >= 200) { truncated = true; break; }
    }
    return res.json(success({
      snapshotId: snapshot.id,
      commitSha: snapshot.commitSha,
      findings: findingsToResponse(all.slice(0, 200)),
      coverage: {
        filesAvailable: index.fileMap.size,
        filesScanned,
        truncated: truncated || Boolean(snapshot.truncated),
        excerptOnly: true,
        measured: false,
        note: 'Static performance estimates only; no benchmark was executed.',
      },
    }));
  }
  if (!code) throw new AppError('code or repositoryId is required', 400, 'VALIDATION_ERROR');
  res.json(success({
    findings: findingsToResponse(runStaticPerformanceScan(code, filePath || 'file.js')),
    coverage: { measured: false, note: 'Static performance estimates only; no benchmark was executed.' },
  }));
}));

router.post('/architecture', asyncHandler(async (req, res) => {
  const { repositoryId, snapshotId } = req.body || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  await getAccessibleRepository(req.userId, repositoryId);
  const snapshot = snapshotId
    ? await getPrisma().repositorySnapshot.findUnique({ where: { id: String(snapshotId) } })
    : await latestSnapshotForRepo(repositoryId);
  if (!snapshot || snapshot.repositoryId !== repositoryId) throw new AppError('Snapshot not found', 404, 'NOT_FOUND');
  const index = await getSnapshotIndex(snapshot.id);
  const report = analyzeArchitecture(index);
  res.json(success({ snapshotId: snapshot.id, commitSha: snapshot.commitSha, ...report }));
}));

router.get('/debt/:repositoryId', asyncHandler(async (req, res) => {
  await getAccessibleRepository(req.userId, req.params.repositoryId);
  const snapshot = await latestSnapshotForRepo(req.params.repositoryId);
  const index = await getSnapshotIndex(snapshot.id);
  const scorecard = generateProjectHealthScorecard(index);
  res.json(success({ snapshotId: snapshot.id, commitSha: snapshot.commitSha, debt: { score: 100 - scorecard.scores.codeQuality, items: scorecard.topRecommendations, categories: scorecard.scores }, provenance: { method: 'static-heuristic', excerptOnly: true, note: 'Debt score is a static estimate from indexed excerpts, not a measured metric.' } }));
}));

router.get('/health/:repositoryId', asyncHandler(async (req, res) => {
  await getAccessibleRepository(req.userId, req.params.repositoryId);
  const snapshot = await latestSnapshotForRepo(req.params.repositoryId);
  const index = await getSnapshotIndex(snapshot.id);
  const scorecard = generateProjectHealthScorecard(index);
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    ...scorecard,
    provenance: {
      method: 'static-heuristic',
      excerptOnly: true,
      truncated: snapshot.truncated,
      filesProcessed: snapshot.filesProcessed,
      filesTotal: snapshot.filesTotal,
      note: 'Scores are deterministic heuristics over indexed bounded excerpts; they are not measured coverage or benchmark results.',
    },
  }));
}));

router.get('/dependencies/:repositoryId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.repositoryId);
  const snapshot = await latestSnapshotForRepo(repository.id);
  const index = await getSnapshotIndex(snapshot.id);
  const manifests = [];
  for (const [path, file] of index.fileMap.entries()) {
    if (!/package\.json$/i.test(path) || !file.content) continue;
    try {
      const pkg = JSON.parse(file.content);
      manifests.push({
        path,
        name: pkg.name || null,
        version: pkg.version || null,
        dependencies: pkg.dependencies || {},
        devDependencies: pkg.devDependencies || {},
        scripts: pkg.scripts || {},
        parseStatus: 'parsed',
      });
    } catch {
      manifests.push({ path, parseStatus: 'truncated_or_invalid_excerpt' });
    }
  }
  const latestScan = await getPrisma().scanRun.findFirst({
    where: { repositoryId: repository.id, type: 'DEPENDENCIES' },
    orderBy: { createdAt: 'desc' },
  });
  res.json(success({
    repositoryId: repository.id,
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    manifests,
    latestScan: latestScan ? { id: latestScan.id, status: latestScan.status, createdAt: latestScan.createdAt, coverage: latestScan.coverage, summary: latestScan.summary } : null,
    coverage: { excerptOnly: true, note: 'Manifest contents come from bounded redacted excerpts; large manifests may be truncated.' },
  }));
}));

router.get('/testing/:repositoryId', asyncHandler(async (req, res) => {
  await getAccessibleRepository(req.userId, req.params.repositoryId);
  const snapshot = await latestSnapshotForRepo(req.params.repositoryId);
  const index = await getSnapshotIndex(snapshot.id);
  const testing = analyzeTestingMaturity(index);
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    ...testing,
    provenance: { estimatedCoverage: true, note: 'Coverage is an estimated proxy derived from test file discovery, not measured line/branch coverage.' },
  }));
}));

router.post('/impact', asyncHandler(async (req, res) => {
  const { repositoryId, snapshotId, filePath, symbol } = req.body || {};
  if (!repositoryId || !filePath) throw new AppError('repositoryId and filePath are required', 400, 'VALIDATION_ERROR');
  await getAccessibleRepository(req.userId, repositoryId);
  const snapshot = snapshotId
    ? await getPrisma().repositorySnapshot.findUnique({ where: { id: String(snapshotId) } })
    : await latestSnapshotForRepo(repositoryId);
  if (!snapshot || snapshot.repositoryId !== repositoryId) throw new AppError('Snapshot not found', 404, 'NOT_FOUND');
  const index = await getSnapshotIndex(snapshot.id);
  const impact = analyzeImpact({
    filePath: String(filePath),
    edges: index.edges,
    files: Array.from(index.fileMap.values()),
    symbols: index.symbols,
    tests: index.tests,
  });
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    ...impact,
    symbol: symbol || null,
    coverage: { excerptOnly: true, truncated: snapshot.truncated },
  }));
}));

module.exports = router;
