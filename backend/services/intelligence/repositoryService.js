const crypto = require('crypto');
const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { AppError, notFound } = require('../../lib/errors');
const githubClient = require('../github/client');
const { redactSecrets, boundedExcerpt, isSensitiveFile, scanSecrets } = require('../../lib/redaction');
const {
  detectLanguage,
  extractSymbolsWithParser,
  extractDependenciesWithParser,
  analyzeConfigFiles,
  resolveRelative,
} = require('./codeAnalysis');

const IGNORE_DIRS = ['node_modules/', '.git/', 'dist/', 'build/', '.next/', 'coverage/', '.turbo/', 'vendor/'];
const TEXT_EXTENSIONS = new Set(['js','jsx','ts','tsx','mjs','cjs','json','md','yml','yaml','py','java','go','rb','php','cs','sql','html','css','scss','vue','svelte','sh','dockerfile','xml','gradle','toml','ini','txt','prisma','env']);
const SUPPORTED_SOURCE_LANGUAGES = new Set(['javascript', 'typescript', 'python', 'java', 'go', 'ruby', 'php', 'csharp']);
const MAX_EXCERPT_FOR_ANALYSIS_NOTE = 'Stored file content is a bounded redacted excerpt.';

function normalizeTreePath(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/');
  if (!normalized || normalized.length > 512) return null;
  if (normalized.startsWith('/') || normalized.includes('\0')) return null;
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  return normalized;
}

function shouldIgnorePath(path) {
  const normalized = String(path || '').replace(/\\/g, '/');
  if (IGNORE_DIRS.some((dir) => normalized.includes(dir))) return true;
  // Explicit safe policy: hidden repository configuration files are allowed,
  // but hidden credential material and VCS internals are not indexed.
  if (/(^|\/)\.git(\/|$)/.test(normalized)) return true;
  return false;
}

function isProbablyText(path, size) {
  const base = String(path || '').split('/').pop().toLowerCase();
  if (base === 'dockerfile' || base === 'makefile' || base.startsWith('.env')) return true;
  const ext = String(path || '').split('.').pop().toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return true;
  return (size || 0) <= 256 * 1024 && !/\.(png|jpg|jpeg|gif|pdf|zip|gz|tar|ico|woff2?|ttf|eot|mp4|mp3|mov|exe|dll|bin)$/i.test(path);
}

function isExplicitIndexableConfig(path) {
  const normalized = String(path || '').replace(/\\/g, '/');
  return /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(normalized)
    || /(^|\/)\.gitignore$/i.test(normalized)
    || /(^|\/)\.env\.(example|sample|template)$/i.test(normalized);
}

// Legacy-compatible helpers (bounded regex; used for non-JS or explicit callers).
function extractSymbols(path, content) {
  const result = extractSymbolsWithParser(String(content || ''), path);
  return result.symbols.slice(0, 200).map((symbol) => ({
    name: symbol.name,
    kind: symbol.kind,
    startLine: symbol.startLine,
    endLine: symbol.endLine,
    signature: symbol.signature,
    exported: symbol.exported,
    metadata: symbol.metadata,
  }));
}

function extractDependencies(path, content) {
  const result = extractDependenciesWithParser(String(content || ''), path);
  return result.edges.slice(0, 300);
}

async function createSnapshot(repositoryId, actorUserId, options = {}) {
  const startedAt = Date.now();
  const prisma = getPrisma();
  const repository = await prisma.repository.findUnique({
    where: { id: repositoryId },
    include: { installation: true },
  });
  if (!repository) throw notFound('Repository not found');
  if (repository.installation.status !== 'ACTIVE') {
    throw new AppError('Repository installation is not active', 409, 'INSTALLATION_INACTIVE');
  }
  const [owner, repo] = repository.fullName.split('/');
  const tree = await githubClient.getRepositoryTree(
    repository.installation.installationId,
    owner,
    repo,
    options.ref || repository.defaultBranch
  );

  const existingSnapshot = await prisma.repositorySnapshot.findUnique({
    where: {
      repositoryId_commitSha_ref: {
        repositoryId,
        commitSha: tree.commitSha,
        ref: tree.ref,
      },
    },
    include: { _count: { select: { files: true, symbols: true, edges: true } } },
  });
  if (existingSnapshot && (existingSnapshot.status === 'COMPLETED' || existingSnapshot.status === 'COMPLETED_TRUNCATED')) {
    return existingSnapshot;
  }

  let snapshot;
  if (existingSnapshot) {
    snapshot = await prisma.$transaction(async (tx) => {
      await tx.dependencyEdge.deleteMany({ where: { snapshotId: existingSnapshot.id } });
      await tx.codeSymbol.deleteMany({ where: { snapshotId: existingSnapshot.id } });
      await tx.indexedFile.deleteMany({ where: { snapshotId: existingSnapshot.id } });
      return tx.repositorySnapshot.update({
        where: { id: existingSnapshot.id },
        data: {
          treeSha: tree.treeSha,
          status: 'RUNNING',
          filesTotal: 0,
          filesProcessed: 0,
          filesSkipped: 0,
          filesFailed: 0,
          filesUnsupported: 0,
          durationMs: null,
          truncated: false,
          reason: null,
          coverage: null,
          createdByUserId: actorUserId || existingSnapshot.createdByUserId,
          indexedAt: null,
        },
      });
    });
  } else {
    snapshot = await prisma.repositorySnapshot.create({
      data: {
        repositoryId,
        commitSha: tree.commitSha,
        ref: tree.ref,
        treeSha: tree.treeSha,
        status: 'RUNNING',
        createdByUserId: actorUserId || null,
      },
    });
  }

  const allBlobs = tree.tree
    .filter((item) => item.type === 'blob' && item.path)
    .map((item) => ({ ...item, path: normalizeTreePath(item.path) }))
    .filter((item) => item.path)
    .filter((item) => !shouldIgnorePath(item.path));
  const skippedIgnored = tree.tree.filter((item) => item.type === 'blob' && item.path && shouldIgnorePath(item.path)).length;
  const blobs = allBlobs.slice(0, config.indexing.maxFiles);

  const filesTotal = tree.tree.filter((item) => item.type === 'blob').length;
  let filesProcessed = 0;
  let filesSkipped = 0;
  let filesFailed = 0;
  let filesUnsupported = 0;
  let totalBytes = 0;
  let truncated = Boolean(tree.truncated) || blobs.length < allBlobs.length;
  const reasons = [];
  if (tree.truncated) reasons.push('Git tree truncated by provider');
  if (blobs.length < allBlobs.length) reasons.push(`Indexer max file limit (${config.indexing.maxFiles}) reached`);
  if (skippedIgnored > 0) reasons.push(`${skippedIgnored} ignored path(s) excluded by indexing policy`);

  const fileRows = [];
  const symbolRows = [];
  const edgeRows = [];
  const parserCounts = { ast: 0, regex: 0, none: 0 };
  const languageCounts = {};

  for (const blob of blobs) {
    const path = blob.path;
    const size = blob.size || 0;
    const language = detectLanguage(path);
    languageCounts[language] = (languageCounts[language] || 0) + 1;
    if (size > config.indexing.maxFileBytes) {
      filesSkipped += 1;
      fileRows.push({
        snapshotId: snapshot.id,
        path,
        language,
        contentHash: blob.sha || crypto.randomUUID(),
        blobSha: blob.sha || null,
        size,
        lineCount: 0,
        isBinary: false,
        indexStatus: 'SKIPPED',
        skipReason: 'File exceeds max size limit',
      });
      continue;
    }
    if (totalBytes + size > config.indexing.maxTotalBytes) {
      truncated = true;
      if (!reasons.includes('Total byte budget reached')) reasons.push('Total byte budget reached');
      filesSkipped += 1;
      fileRows.push({
        snapshotId: snapshot.id,
        path,
        language,
        contentHash: blob.sha || crypto.randomUUID(),
        blobSha: blob.sha || null,
        size,
        lineCount: 0,
        isBinary: false,
        indexStatus: 'SKIPPED',
        skipReason: 'Total byte budget reached',
      });
      continue;
    }
    const sensitive = isSensitiveFile(path);
    const probablyText = isProbablyText(path, size) || isExplicitIndexableConfig(path);
    let content = '';
    let isBinary = !probablyText;
    let indexStatus = 'INDEXED';
    let skipReason = null;
    if (sensitive) {
      indexStatus = 'SENSITIVE';
      skipReason = 'Sensitive file excluded from content indexing';
      filesSkipped += 1;
    } else if (isBinary) {
      indexStatus = 'BINARY';
      skipReason = 'Binary or non-text file skipped';
      filesUnsupported += 1;
      filesSkipped += 1;
    } else {
      try {
        const buffer = await githubClient.getBlobBuffer(repository.installation.installationId, owner, repo, blob.sha);
        totalBytes += buffer.length;
        if (buffer.includes(0)) {
          isBinary = true;
          indexStatus = 'BINARY';
          skipReason = 'Binary content detected';
          filesUnsupported += 1;
          filesSkipped += 1;
        } else {
          content = buffer.toString('utf8');
          filesProcessed += 1;
        }
      } catch {
        indexStatus = 'ERROR';
        skipReason = 'Unable to fetch file content';
        filesFailed += 1;
      }
    }

    const redacted = content ? redactSecrets(content, path) : null;
    const excerpt = redacted ? boundedExcerpt(redacted, config.indexing.excerptChars) : null;
    const contentHash = crypto.createHash('sha256').update(content || `${path}:${blob.sha || ''}`).digest('hex');
    const lineCount = content ? content.split('\n').length : 0;

    const fileRow = {
      snapshotId: snapshot.id,
      path,
      language,
      contentHash,
      blobSha: blob.sha || null,
      size,
      lineCount,
      isBinary,
      isTest: /(^|\/)(__tests__|tests?|spec)\b|(\.test\.|\.spec\.)/i.test(path),
      indexStatus,
      skipReason,
      excerpt,
    };
    fileRows.push(fileRow);

    if (content && !isBinary && indexStatus === 'INDEXED') {
      const symbolResult = extractSymbolsWithParser(content, path);
      parserCounts[symbolResult.parser] = (parserCounts[symbolResult.parser] || 0) + 1;
      for (const symbol of symbolResult.symbols) {
        symbolRows.push({
          snapshotId: snapshot.id,
          path,
          ...symbol,
          signature: symbol.signature ? redactSecrets(symbol.signature) : null,
        });
      }
      const dependencyResult = extractDependenciesWithParser(content, path);
      edgeRows.push(...dependencyResult.edges.map((edge) => ({ snapshotId: snapshot.id, ...edge })));
    }
  }

  await prisma.$transaction(async (tx) => {
    for (const fileRow of fileRows) {
      await tx.indexedFile.create({ data: fileRow });
    }
    const files = await tx.indexedFile.findMany({ where: { snapshotId: snapshot.id }, select: { id: true, path: true } });
    const fileIdByPath = new Map(files.map((f) => [f.path, f.id]));
    for (const symbol of symbolRows) {
      await tx.codeSymbol.create({
        data: {
          snapshotId: snapshot.id,
          fileId: fileIdByPath.get(symbol.path) || null,
          name: symbol.name,
          kind: symbol.kind,
          startLine: symbol.startLine,
          endLine: symbol.endLine,
          signature: symbol.signature,
          exported: Boolean(symbol.exported),
          metadata: symbol.metadata && Object.keys(symbol.metadata).length ? symbol.metadata : undefined,
        },
      });
    }
    for (const edge of edgeRows.slice(0, 5000)) {
      await tx.dependencyEdge.create({
        data: {
          snapshotId: snapshot.id,
          fromPath: edge.fromPath,
          toPath: edge.toPath,
          toModule: edge.toModule,
          kind: edge.kind,
          symbol: edge.symbol || null,
        },
      });
    }
    await tx.repositorySnapshot.update({
      where: { id: snapshot.id },
      data: {
        status: truncated ? 'COMPLETED_TRUNCATED' : 'COMPLETED',
        filesTotal,
        filesProcessed,
        filesSkipped,
        filesFailed,
        filesUnsupported,
        durationMs: Date.now() - startedAt,
        truncated,
        reason: reasons.length ? reasons.join('; ') : null,
        coverage: {
          filesTotal,
          filesProcessed,
          filesSkipped,
          filesFailed,
          filesUnsupported,
          ignoredFiles: skippedIgnored,
          truncated,
          commitSha: tree.commitSha,
          ref: tree.ref,
          parserCounts,
          languages: languageCounts,
          excerptOnly: true,
          excerptChars: config.indexing.excerptChars,
          note: MAX_EXCERPT_FOR_ANALYSIS_NOTE,
        },
        indexedAt: new Date(),
      },
    });
  });

  const completed = await prisma.repositorySnapshot.findUnique({
    where: { id: snapshot.id },
    include: { _count: { select: { files: true, symbols: true, edges: true } } },
  });
  return completed;
}

async function getSnapshotIndex(snapshotId) {
  const prisma = getPrisma();
  const snapshot = await prisma.repositorySnapshot.findUnique({
    where: { id: snapshotId },
    include: {
      repository: { include: { installation: true } },
      files: true,
      symbols: true,
      edges: true,
    },
  });
  if (!snapshot) throw notFound('Snapshot not found');
  const fileMap = new Map();
  const fileIdToPath = new Map(snapshot.files.map((file) => [file.id, file.path]));
  const routes = [];
  const services = [];
  const tests = [];
  const languages = {};
  const configs = analyzeConfigFiles(snapshot.files);

  for (const file of snapshot.files) {
    languages[file.language || 'unknown'] = (languages[file.language || 'unknown'] || 0) + 1;
    const value = {
      path: file.path,
      content: file.excerpt || '',
      language: file.language,
      lines: file.lineCount,
      size: file.size,
      contentHash: file.contentHash,
      indexStatus: file.indexStatus,
      isSensitive: file.indexStatus === 'SENSITIVE',
      isTest: file.isTest,
      isEntry: /(^|\/)(index|main|server|app)\.(js|ts|jsx|tsx|py|go|java)$/.test(file.path),
    };
    fileMap.set(file.path, value);
    if (/(^|\/)(routes?|controllers?)\//.test(file.path)) routes.push(file.path);
    if (/(^|\/)services?\//.test(file.path)) services.push(file.path);
    if (file.isTest) tests.push(file.path);
  }

  const symbols = snapshot.symbols.map((s) => ({
    name: s.name,
    type: s.kind,
    kind: s.kind,
    file: s.fileId ? fileIdToPath.get(s.fileId) || '' : '',
    line: s.startLine,
    startLine: s.startLine,
    endLine: s.endLine,
    signature: s.signature,
    exported: s.exported,
    metadata: s.metadata || {},
  }));

  const routeSymbols = symbols
    .filter((symbol) => symbol.kind === 'route')
    .map((symbol) => ({
      file: symbol.file,
      line: symbol.line,
      method: symbol.metadata?.method || 'GET',
      path: symbol.metadata?.path || symbol.name,
    }));
  const dbModels = symbols
    .filter((symbol) => symbol.kind === 'model')
    .map((symbol) => ({ name: symbol.name, file: symbol.file, line: symbol.line, orm: symbol.metadata?.orm || 'unknown' }));
  const components = symbols.filter((symbol) => symbol.kind === 'component');

  // Derive declared dependency stack from indexed package.json excerpts so
  // architecture/health analysis uses repository evidence, not hardcoded stacks.
  const declaredDependencies = {};
  const declaredDevDependencies = {};
  for (const [filePath, file] of fileMap.entries()) {
    if (!/package\.json$/i.test(filePath) || !file.content) continue;
    try {
      const pkg = JSON.parse(file.content);
      Object.assign(declaredDependencies, pkg.dependencies || {});
      Object.assign(declaredDevDependencies, pkg.devDependencies || {});
    } catch {
      // Truncated or invalid excerpt; do not guess dependencies.
    }
  }

  return {
    repoId: snapshot.repository.fullName,
    repositoryId: snapshot.repositoryId,
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    ref: snapshot.ref,
    totalFiles: snapshot.filesProcessed,
    filesTotal: snapshot.filesTotal,
    filesSkipped: snapshot.filesSkipped,
    filesFailed: snapshot.filesFailed,
    filesUnsupported: snapshot.filesUnsupported,
    truncated: snapshot.truncated,
    languages,
    routes: Array.from(new Set([...routes, ...routeSymbols.map((route) => route.file)])),
    routeDefinitions: routeSymbols,
    services,
    tests,
    symbols,
    dbModels,
    components,
    configs,
    entryPoints: Array.from(fileMap.keys()).filter((p) => /(^|\/)(index|main|server|app)\.(js|ts|jsx|tsx)$/.test(p)),
    dependencies: { dependencies: declaredDependencies, devDependencies: declaredDevDependencies },
    secretCount: snapshot.files.filter((f) => f.indexStatus === 'SENSITIVE' || Boolean(f.excerpt && scanSecrets(f.excerpt, f.path).length)).length,
    fileMap,
    edges: snapshot.edges,
    snapshot,
  };
}

async function compareSnapshots(repositoryId, fromSnapshotId, toSnapshotId) {
  const prisma = getPrisma();
  const [from, to] = await Promise.all([
    prisma.repositorySnapshot.findUnique({ where: { id: fromSnapshotId }, include: { files: true, symbols: true, edges: true } }),
    prisma.repositorySnapshot.findUnique({ where: { id: toSnapshotId }, include: { files: true, symbols: true, edges: true } }),
  ]);
  if (!from || !to || from.repositoryId !== repositoryId || to.repositoryId !== repositoryId) {
    throw notFound('Snapshots not found for repository');
  }
  const fromMap = new Map(from.files.map((f) => [f.path, f]));
  const toMap = new Map(to.files.map((f) => [f.path, f]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [path, file] of toMap.entries()) {
    const prev = fromMap.get(path);
    if (!prev) added.push(path);
    else if (prev.contentHash !== file.contentHash) changed.push(path);
  }
  for (const path of fromMap.keys()) {
    if (!toMap.has(path)) removed.push(path);
  }
  return {
    from: { id: from.id, commitSha: from.commitSha, ref: from.ref },
    to: { id: to.id, commitSha: to.commitSha, ref: to.ref },
    added,
    removed,
    changed,
    summary: { added: added.length, removed: removed.length, changed: changed.length },
  };
}

module.exports = {
  createSnapshot,
  getSnapshotIndex,
  compareSnapshots,
  extractSymbols,
  extractDependencies,
  shouldIgnorePath,
  normalizeTreePath,
  isProbablyText,
  isExplicitIndexableConfig,
  resolveRelative,
  SUPPORTED_SOURCE_LANGUAGES,
};
