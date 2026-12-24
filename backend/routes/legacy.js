const express = require('express');
const config = require('../config');
const { asyncHandler, AppError, success } = require('../lib/errors');
const { redactSecrets } = require('../lib/redaction');
const { scanForSecrets } = require('../services/repository/secretDetector');
const { repositoryIndexer } = require('../services/repository/repositoryIndexer');
const { searchRepository } = require('../services/repository/repositorySearch');
const { validatePatchSyntax } = require('../services/fixes/patchValidator');
const { createChangeRequest } = require('../services/fixes/patchGenerator');
const { runStaticSecurityScan } = require('../services/analysis/securityAnalyzer');
const { runStaticPerformanceScan } = require('../services/analysis/performanceAnalyzer');
const { analyzeArchitecture } = require('../services/analysis/architectureAnalyzer');
const { generateProjectHealthScorecard } = require('../services/reporting/healthDashboardService');
const aiService = require('../services/aiService');
const aiGateway = require('../services/ai/gateway');
const { getRepoFiles, getFileContent, getUserToken, removeUserToken, getUserRepos, getAuthenticatedUser } = require('../services/githubService');

function ensureLegacyAiAccess(req) {
  if (!req.userId && config.isProduction) {
    throw new AppError('Authentication required for AI features', 401, 'UNAUTHENTICATED');
  }
}

const router = express.Router();

// Production safety: the legacy surface is dev/test compatibility only. It
// relies on name-keyed in-memory state and legacy OAuth sessions, so private
// legacy endpoints are retired in production in favour of /api/v1.
const LEGACY_PRODUCTION_ALLOWLIST = new Set(['/health', '/csrf-token', '/github/logout']);
router.use((req, _res, next) => {
  if (config.isProduction && !LEGACY_PRODUCTION_ALLOWLIST.has(req.path)) {
    const error = new AppError('Legacy endpoint retired in production. Use the /api/v1 API.', 410, 'LEGACY_ENDPOINT_RETIRED');
    return next(error);
  }
  return next();
});

// Legacy health remains at top-level too.
router.get('/health', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));
router.get('/csrf-token', (req, res) => {
  res.json({ csrfToken: req.auth?.csrfToken || null, authenticated: Boolean(req.auth) });
});

router.get('/github/status', asyncHandler(async (req, res) => {
  if (req.userId) {
    return res.json({ connected: true, hasToken: false });
  }
  const hasToken = Boolean(await getUserToken(req.sessionID));
  res.json({ connected: hasToken && Boolean(req.session?.githubConnected), hasToken });
}));

router.get('/github/user', asyncHandler(async (req, res) => {
  if (req.user) return res.json({ login: req.user.login, name: req.user.name || req.user.login, avatar_url: req.user.avatarUrl, avatarUrl: req.user.avatarUrl, html_url: req.user.htmlUrl });
  if (!(await getUserToken(req.sessionID))) throw new AppError('Session expired, reconnect GitHub', 401, 'UNAUTHENTICATED');
  res.json(await getAuthenticatedUser(req.sessionID));
}));

router.get('/github/repos', asyncHandler(async (req, res) => {
  if (req.userId) {
    const { listAccessibleRepositories } = require('../services/repository/access');
    const repositories = await listAccessibleRepositories(req.userId);
    return res.json({ repos: repositories.map((r) => ({ name: r.name, full_name: r.fullName, description: r.description, language: r.language, private: r.private, html_url: r.htmlUrl, stargazers_count: 0 })) });
  }
  if (!(await getUserToken(req.sessionID))) throw new AppError('Session expired, reconnect GitHub', 401, 'UNAUTHENTICATED');
  res.json({ repos: await getUserRepos(req.sessionID) });
}));

router.post('/github/logout', asyncHandler(async (req, res) => {
  if (req.sessionID) await removeUserToken(req.sessionID);
  if (req.session) await new Promise((resolve) => req.session.destroy(() => resolve()));
  res.clearCookie('gh_connected', { path: '/' });
  res.clearCookie('connect.sid', { path: '/' });
  res.json({ success: true });
}));

router.post('/chat', asyncHandler(async (req, res) => {
  const { message, scope = 'file', repo } = req.body || {};
  if (!message || typeof message !== 'string') throw new AppError('Valid message is required', 400, 'VALIDATION_ERROR');
  const index = repo ? repositoryIndexer.getRepositoryIndex(repo) : null;
  if (scope === 'indexed_repo' && !index) throw new AppError('Repository must be indexed before using repository context', 400, 'REPOSITORY_NOT_INDEXED');
  if (req.userId) {
    const selectedFile = req.body.currentFilePath || (Array.isArray(req.body.selectedFiles) ? req.body.selectedFiles[0] : '') || '';
    const code = scope === 'no_context' ? '' : (req.body.code || req.body.context || '');
    const response = await aiGateway.chatWithAI({
      userId: req.userId,
      repositoryId: null,
      privateCode: Boolean(code) || scope !== 'no_context',
      message,
      code,
      history: Array.isArray(req.body.history) ? req.body.history.slice(-6) : [],
      mode: req.body.mode || 'developer',
      scope: scope === 'indexed_repo' ? 'repo' : (scope === 'file' ? 'file' : 'no_context'),
      repoContext: scope === 'no_context' ? null : req.body.repoContext,
      currentFilePath: selectedFile,
      selectedFiles: selectedFile ? [selectedFile] : [],
    });
    return res.json({ ...response, reply: response.reply || response.message || '' });
  }
  ensureLegacyAiAccess(req);
  const response = await aiService.chatWithAI({
    message,
    code: scope === 'no_context' ? '' : (req.body.code || req.body.context || ''),
    language: req.body.language || 'javascript',
    history: req.body.history || [],
    mode: req.body.mode || 'general',
    scope,
    repoContext: scope === 'no_context' ? null : req.body.repoContext,
    currentFilePath: req.body.currentFilePath || '',
    selectedFiles: req.body.selectedFiles || [],
    index: scope === 'indexed_repo' ? index : null,
  });
  res.json(response);
}));

router.post('/explain', asyncHandler(async (req, res) => {
  if (!req.body?.code) throw new AppError('code is required', 400, 'VALIDATION_ERROR');
  if (req.userId) return res.json(await aiGateway.explainCode({ userId: req.userId, code: req.body.code, language: req.body.language }));
  ensureLegacyAiAccess(req);
  res.json(await aiService.explainCode(req.body.code, req.body.language));
}));

router.post('/review', asyncHandler(async (req, res) => {
  if (!req.body?.code) throw new AppError('code is required', 400, 'VALIDATION_ERROR');
  if (req.userId) return res.json(await aiGateway.reviewCode({ userId: req.userId, code: req.body.code, language: req.body.language, filePath: req.body.filePath || '' }));
  ensureLegacyAiAccess(req);
  res.json(await aiService.reviewCode(req.body.code, req.body.language, req.body.filePath || ''));
}));

router.post('/repository/index', asyncHandler(async (req, res) => {
  const { repo } = req.body || {};
  if (!repo || typeof repo !== 'string') throw new AppError('repo fullName required', 400, 'VALIDATION_ERROR');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new AppError('Invalid repository name format', 400, 'VALIDATION_ERROR');
  const fileTree = await getRepoFiles(req.sessionID, repo);
  const MAX_LEGACY_FILES = 200;
  const blobFiles = fileTree.filter((f) => f && typeof f.path === 'string' && !/(^|\/)(node_modules|\.git|dist|build)\//.test(f.path));
  const targets = blobFiles.slice(0, MAX_LEGACY_FILES);
  const hydratedFiles = new Array(targets.length);
  let failed = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const index = cursor;
      cursor += 1;
      const file = targets[index];
      try {
        const content = await getFileContent(req.sessionID, repo, file.path);
        hydratedFiles[index] = { path: file.path, content };
      } catch {
        failed += 1;
        hydratedFiles[index] = { path: file.path, content: '' };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, targets.length) }, () => worker()));
  const index = repositoryIndexer.indexRepository(repo, hydratedFiles);
  res.json({
    success: true,
    repoId: index.repoId,
    indexedAt: index.indexedAt,
    totalFiles: index.totalFiles,
    languages: index.languages,
    routesCount: index.routes.length,
    componentsCount: index.components.length,
    servicesCount: index.services.length,
    symbolsCount: index.symbols.length,
    secretCount: index.secretCount,
    durationMs: index.durationMs,
    coverage: {
      filesDiscovered: blobFiles.length,
      filesRequested: targets.length,
      filesHydrated: targets.length - failed,
      filesFailed: failed,
      truncated: blobFiles.length > targets.length,
      reason: blobFiles.length > targets.length ? `Legacy index covers the first ${MAX_LEGACY_FILES} files only; use /api/v1 repositories for full indexing.` : null,
    },
  });
}));

router.get('/repository/status', asyncHandler(async (req, res) => {
  const { repo } = req.query;
  if (!repo) throw new AppError('repo parameter required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) return res.json({ indexed: false, message: 'Repository not yet indexed' });
  res.json({ indexed: true, repoId: index.repoId, indexedAt: index.indexedAt, totalFiles: index.totalFiles, languages: index.languages, entryPoints: index.entryPoints, routes: index.routes, services: index.services, tests: index.tests, symbolsCount: index.symbols.length, secretCount: index.secretCount });
}));

router.post('/repository/search', asyncHandler(async (req, res) => {
  const { repo, query, searchTypes, maxResults } = req.body || {};
  if (!repo || !query) throw new AppError('repo and query required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) throw new AppError('Repository must be indexed before searching', 400, 'REPOSITORY_NOT_INDEXED');
  res.json(searchRepository(index, query, { searchTypes, maxResults }));
}));

router.post('/analysis', asyncHandler(async (req, res) => {
  const { code, language = 'javascript', issue = '', filePath = '' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  if (code.length > 50000) throw new AppError('Code too large. Maximum 50000 characters allowed.', 413, 'PAYLOAD_TOO_LARGE');
  if (req.userId) {
    const review = await aiGateway.reviewCode({ userId: req.userId, code, language, filePath });
    return res.json({ analysis: review.summary || 'AI review unavailable', fixes: Array.isArray(review.improvements) ? review.improvements.join('\n') : '', fixed_code: review.refactored_code || '' });
  }
  ensureLegacyAiAccess(req);
  res.json(await aiService.analyseCode(code, language, issue));
}));

router.post('/analyse', asyncHandler(async (req, res) => {
  const { code, language = 'javascript', issue = '', filePath = '' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  if (req.userId) {
    const review = await aiGateway.reviewCode({ userId: req.userId, code, language, filePath });
    return res.json({ analysis: review.summary || 'AI review unavailable', fixes: Array.isArray(review.improvements) ? review.improvements.join('\n') : '', fixed_code: review.refactored_code || '' });
  }
  ensureLegacyAiAccess(req);
  res.json(await aiService.analyseCode(code, language, issue));
}));

// POST /api/analysis/security/batch — deterministic multi-file static scan (no AI calls).
router.post('/analysis/security/batch', asyncHandler(async (req, res) => {
  const { files } = req.body || {};
  if (!Array.isArray(files) || files.length === 0) {
    throw new AppError('A non-empty files array is required', 400, 'VALIDATION_ERROR');
  }
  const MAX_BATCH_FILES = 100;
  const MAX_FILE_LENGTH = 200000;
  if (files.length > MAX_BATCH_FILES) {
    throw new AppError(`Too many files. Maximum ${MAX_BATCH_FILES} per batch scan.`, 413, 'PAYLOAD_TOO_LARGE');
  }
  const findings = [];
  let scanned = 0;
  let skipped = 0;
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string' || file.content.length > MAX_FILE_LENGTH) {
      skipped += 1;
      continue;
    }
    findings.push(...runStaticSecurityScan(file.content, file.path));
    scanned += 1;
  }
  res.json({ scanned, skipped, findings });
}));

router.post('/analysis/security', asyncHandler(async (req, res) => {
  const { code, filePath = 'file.js' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  const staticFindings = runStaticSecurityScan(code, filePath);
  let aiFindings = { summary: req.userId ? 'AI audit unavailable' : 'Static audit complete', findings: [], state: 'not_run' };
  let aiState = 'not_run';
  try {
    aiFindings = req.userId
      ? await aiGateway.generateSecurityAudit({ userId: req.userId, repositoryId: null, code, filePath })
      : (ensureLegacyAiAccess(req), await aiService.generateSecurityAudit(code, filePath));
    aiState = aiFindings.state || 'completed';
  } catch (error) {
    if (error?.status === 401) throw error;
    aiState = error?.code === 'AI_DISABLED' ? 'disabled' : (error?.code === 'AI_NOT_CONFIGURED' || error?.code === 'POLICY_DENIED' || error?.code === 'CONSENT_REQUIRED' ? 'unavailable' : 'failed');
    aiFindings = { summary: 'AI security audit was not completed.', findings: [] };
  }
  res.json({ filePath, staticFindings, aiSummary: aiFindings.summary, aiFindings: aiFindings.findings || [], combinedFindings: [...staticFindings, ...(aiFindings.findings || [])], aiState });
}));

router.post('/analysis/performance', asyncHandler(async (req, res) => {
  const { code, filePath = 'file.js' } = req.body || {};
  if (!code || typeof code !== 'string') throw new AppError('Valid code is required', 400, 'VALIDATION_ERROR');
  const staticFindings = runStaticPerformanceScan(code, filePath);
  let aiFindings = { summary: 'Performance audit unavailable', findings: [] };
  let aiState = 'not_run';
  try {
    if (req.userId) {
      aiFindings = { summary: 'AI performance audit unavailable', findings: [] };
      aiState = 'not_run';
    } else {
      ensureLegacyAiAccess(req);
      aiFindings = await aiService.generatePerformanceAudit(code, filePath);
      aiState = aiFindings.state || 'completed';
    }
  } catch (error) {
    if (error?.status === 401) throw error;
    aiState = error?.code === 'AI_DISABLED' ? 'disabled' : (error?.code === 'AI_NOT_CONFIGURED' || error?.code === 'POLICY_DENIED' || error?.code === 'CONSENT_REQUIRED' ? 'unavailable' : 'failed');
  }
  res.json({ filePath, staticFindings, aiSummary: aiFindings.summary, aiFindings: aiFindings.findings || [], combinedFindings: [...staticFindings, ...(aiFindings.findings || [])], aiState });
}));

router.post('/analysis/architecture', asyncHandler(async (req, res) => {
  const { repo } = req.body || {};
  if (!repo) throw new AppError('Repository is required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) throw new AppError('Repository not indexed. Please index first.', 400, 'REPOSITORY_NOT_INDEXED');
  res.json(analyzeArchitecture(index));
}));

router.post('/analysis/health', asyncHandler(async (req, res) => {
  const { repo } = req.body || {};
  if (!repo) throw new AppError('Repository is required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) throw new AppError('Repository not indexed. Please index first.', 400, 'REPOSITORY_NOT_INDEXED');
  res.json(generateProjectHealthScorecard(index));
}));

router.post('/analysis/improve-plan', asyncHandler(async (req, res) => {
  const { repo } = req.body || {};
  if (!repo) throw new AppError('Repository is required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) throw new AppError('Repository not indexed. Please index first.', 400, 'REPOSITORY_NOT_INDEXED');
  const scorecard = generateProjectHealthScorecard(index);
  res.json({ repoId: repo, overallScore: scorecard.overallScore, productionReadiness: scorecard.scores.productionReadiness, topRecommendations: scorecard.topRecommendations, roadmap: { immediate: scorecard.topRecommendations.filter((r) => r.priority.includes('P0')), shortTerm: scorecard.topRecommendations.filter((r) => r.priority.includes('P1')), mediumTerm: scorecard.topRecommendations.filter((r) => r.priority.includes('P2')), longTerm: scorecard.topRecommendations.filter((r) => r.priority.includes('P3')) } });
}));

router.post('/fixes/generate', asyncHandler(async (req, res) => {
  const { filePath, originalCode, issueDescription, requestedFix, risk } = req.body || {};
  if (!filePath || typeof originalCode !== 'string') throw new AppError('filePath and originalCode are required', 400, 'VALIDATION_ERROR');
  const ai = req.userId
    ? await aiGateway.generateFixPatch({ userId: req.userId, repositoryId: null, filePath, originalCode, issueDescription: issueDescription || 'Improve code', requestedFix: requestedFix || issueDescription || '' })
    : (ensureLegacyAiAccess(req), await aiService.generateFixPatch({ filePath, originalCode, issueDescription: issueDescription || 'Improve code', requestedFix: requestedFix || issueDescription || '' }));
  if (!ai || ai.status === 'unavailable' || !ai.proposedCode) throw new AppError('AI patch unavailable', 502, 'AI_INVALID_PATCH');
  const validation = validatePatchSyntax(ai.proposedCode, filePath);
  const verificationStatus = validation.status === 'PASSED'
    ? 'Static syntax check passed; lint/tests not run'
    : validation.status === 'UNSUPPORTED'
      ? 'Unsupported language: no syntax check was run'
      : `Validation failed: ${validation.message}`;
  const changeRequest = createChangeRequest({ filePath, originalCode, proposedCode: ai.proposedCode, reason: ai.reason || issueDescription, risk: ai.risk || risk || 'Low', verificationStatus });
  res.json({ ...changeRequest, explanation: ai.explanation, validation: { ...validation, status: validation.status || (validation.valid ? 'PASSED' : 'FAILED') } });
}));

router.post('/fixes/validate', asyncHandler(async (req, res) => {
  const { code, filePath = 'file.js' } = req.body || {};
  if (typeof code !== 'string') throw new AppError('code is required', 400, 'VALIDATION_ERROR');
  res.json(validatePatchSyntax(code, filePath));
}));

router.get('/reporting/export', asyncHandler(async (req, res) => {
  const { repo, format = 'markdown' } = req.query || {};
  if (!repo) throw new AppError('repo required', 400, 'VALIDATION_ERROR');
  const index = repositoryIndexer.getRepositoryIndex(repo);
  if (!index) throw new AppError('Repository must be indexed before export', 400, 'REPOSITORY_NOT_INDEXED');
  const { generateMarkdownReport } = require('../services/reporting/reportGenerator');
  const scorecard = generateProjectHealthScorecard(index);
  const markdown = generateMarkdownReport(repo, scorecard, { stack: {} });
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(JSON.stringify({ repo, scorecard, markdown }, null, 2));
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="codementor-report.md"`);
  res.send(markdown);
}));

router.use('/github', require('../routes/github'));

module.exports = router;

