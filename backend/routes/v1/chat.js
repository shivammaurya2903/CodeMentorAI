const express = require('express');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const config = require('../../config');
const { getAccessibleRepository } = require('../../services/repository/access');
const { getSnapshotIndex } = require('../../services/intelligence/repositoryService');
const { searchRepository } = require('../../services/repository/repositorySearch');
const { redactSecrets } = require('../../lib/redaction');
const aiGateway = require('../../services/ai/gateway');

const router = express.Router();

const ALLOWED_SCOPES = ['general', 'repo', 'file'];
const ALLOWED_MODES = ['beginner', 'developer', 'senior', 'interview', 'debugging', 'security', 'performance', 'practical'];
const FORBIDDEN_FIELDS = ['context', 'repoContext', 'code', 'selectedFiles', 'system', 'assistant', 'history', 'messages', 'snapshotId'];

function dtoSession(session, messages = []) {
  return {
    id: session.id,
    repositoryId: session.repositoryId || null,
    snapshotId: session.snapshotId || null,
    title: session.title || 'Untitled chat',
    mode: session.mode,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: Array.isArray(messages) ? messages.length : undefined,
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      citations: message.citations || [],
      createdAt: message.createdAt,
    })),
  };
}

async function loadOwnedSession(userId, sessionId, options = {}) {
  const session = await getPrisma().chatSession.findFirst({
    where: { id: String(sessionId), userId, deletedAt: null },
    include: options.includeMessages ? { messages: { orderBy: { createdAt: 'asc' }, take: options.messageLimit || 200 } } : undefined,
  });
  if (!session) throw new AppError('Chat session not found', 404, 'NOT_FOUND');
  return session;
}

router.get('/sessions', asyncHandler(async (req, res) => {
  const repositoryId = req.query.repositoryId ? String(req.query.repositoryId) : null;
  if (repositoryId) await getAccessibleRepository(req.userId, repositoryId);
  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
  const sessions = await getPrisma().chatSession.findMany({
    where: { userId: req.userId, deletedAt: null, ...(repositoryId ? { repositoryId } : {}) },
    orderBy: { updatedAt: 'desc' },
    take: limit,
    include: { _count: { select: { messages: true } } },
  });
  res.json(success({
    sessions: sessions.map((session) => ({
      id: session.id,
      repositoryId: session.repositoryId || null,
      snapshotId: session.snapshotId || null,
      title: session.title || 'Untitled chat',
      mode: session.mode,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session._count?.messages ?? 0,
    })),
  }));
}));

router.post('/sessions', asyncHandler(async (req, res) => {
  const { repositoryId = null, title = null, mode = 'developer' } = req.body || {};
  const normalizedMode = ALLOWED_MODES.includes(mode) ? mode : 'developer';
  let resolvedRepositoryId = null;
  if (repositoryId) {
    const { repository } = await getAccessibleRepository(req.userId, String(repositoryId));
    resolvedRepositoryId = repository.id;
  }
  const session = await getPrisma().chatSession.create({
    data: {
      userId: req.userId,
      repositoryId: resolvedRepositoryId,
      title: title ? redactSecrets(String(title)).slice(0, 160) : null,
      mode: normalizedMode,
    },
  });
  res.status(201).json(success({ session: dtoSession(session, []), limits: { maxTurns: config.chat.maxTurns, maxHistoryMessages: config.chat.maxHistoryMessages } }));
}));

router.get('/sessions/:id', asyncHandler(async (req, res) => {
  const session = await loadOwnedSession(req.userId, req.params.id, { includeMessages: true });
  res.json(success({ session: dtoSession(session, session.messages || []) }));
}));

router.delete('/sessions/:id', asyncHandler(async (req, res) => {
  const session = await loadOwnedSession(req.userId, req.params.id);
  await getPrisma().chatSession.update({ where: { id: session.id }, data: { deletedAt: new Date() } });
  res.json(success({ id: session.id, deleted: true }));
}));

router.post('/sessions/:id/messages', asyncHandler(async (req, res) => {
  const body = req.body || {};
  for (const field of FORBIDDEN_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      throw new AppError(`Field '${field}' is not allowed. The server retrieves repository context.`, 400, 'CHAT_CONTEXT_FORBIDDEN');
    }
  }
  const { message, scope = 'general', selectedFile, topK = 5 } = body;
  if (!message || typeof message !== 'string' || !message.trim()) {
    throw new AppError('message is required', 400, 'VALIDATION_ERROR');
  }
  if (message.length > config.ai.maxMessageChars) {
    throw new AppError(`message exceeds ${config.ai.maxMessageChars} characters`, 413, 'PAYLOAD_TOO_LARGE');
  }
  if (!ALLOWED_SCOPES.includes(scope)) {
    throw new AppError('scope must be general, repo, or file', 400, 'VALIDATION_ERROR');
  }

  const prisma = getPrisma();
  const session = await loadOwnedSession(req.userId, req.params.id, { includeMessages: true });
  const isExpired = Date.now() - new Date(session.updatedAt).getTime() > config.chatSessionTtlMs;
  if (isExpired) throw new AppError('Chat session expired', 410, 'CHAT_SESSION_EXPIRED');

  const historyMessages = (session.messages || []).slice(-config.chat.maxHistoryMessages);
  const userTurns = (session.messages || []).filter((item) => item.role === 'user').length;
  if (userTurns >= config.chat.maxTurns) {
    throw new AppError(`Chat session reached the ${config.chat.maxTurns}-turn limit. Start a new session.`, 409, 'CHAT_TURN_LIMIT');
  }

  const safeMessage = redactSecrets(message.trim());
  let citations = [];
  let repoContext = null;
  let index = null;
  let usedSnapshotId = session.snapshotId || null;
  let commitSha = null;
  let code = '';
  let contextLabel = 'General knowledge mode — no repository context attached.';

  if (scope !== 'general') {
    if (!session.repositoryId) {
      throw new AppError('repositoryId is required for repo/file scope; create a session with a repository', 400, 'VALIDATION_ERROR');
    }
    await getAccessibleRepository(req.userId, session.repositoryId);
    const snapshot = session.snapshotId
      ? await prisma.repositorySnapshot.findFirst({ where: { id: session.snapshotId, repositoryId: session.repositoryId } })
      : await prisma.repositorySnapshot.findFirst({
        where: { repositoryId: session.repositoryId, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
        orderBy: { createdAt: 'desc' },
      });
    if (!snapshot) throw new AppError('Repository must be indexed before repo-aware chat', 409, 'REPOSITORY_NOT_INDEXED');
    usedSnapshotId = snapshot.id;
    commitSha = snapshot.commitSha;
    index = await getSnapshotIndex(snapshot.id);
    const search = searchRepository(index, safeMessage, { maxResults: Math.min(Math.max(Number(topK) || 5, 1), 10) });
    citations = (search.results || []).slice(0, 10).map((result) => ({
      filePath: result.filePath,
      lineStart: result.line || null,
      lineEnd: result.line || null,
      snippet: result.snippet,
      source: result.type,
      commitSha: snapshot.commitSha,
    }));
    if (scope === 'file') {
      if (!selectedFile || typeof selectedFile !== 'string') {
        throw new AppError('selectedFile is required for file scope', 400, 'VALIDATION_ERROR');
      }
      const file = index.fileMap.get(selectedFile);
      if (!file) throw new AppError('selectedFile was not found in the indexed snapshot', 404, 'FILE_NOT_FOUND');
      code = file.content || '';
      contextLabel = `Using server-retrieved indexed excerpt from ${selectedFile} (${snapshot.commitSha.slice(0, 7)}).`;
      citations.unshift({ filePath: selectedFile, lineStart: 1, lineEnd: null, snippet: code.slice(0, 200), source: 'selected_file', commitSha: snapshot.commitSha });
    } else {
      repoContext = {
        totalFiles: index.totalFiles,
        languages: index.languages,
        entryPoints: index.entryPoints.slice(0, 20),
        routes: index.routeDefinitions.slice(0, 30),
        services: index.services.slice(0, 30),
        tests: index.tests.slice(0, 30),
        truncated: Boolean(index.truncated),
      };
      code = citations.map((citation) => `// ${citation.filePath}\n${citation.snippet}`).join('\n\n').slice(0, config.ai.maxContextChars);
      contextLabel = `Using ${citations.length} server-retrieved indexed snippet(s) from ${snapshot.commitSha.slice(0, 7)}.`;
    }
  }

  const answer = await aiGateway.chatWithAI({
    userId: req.userId,
    repositoryId: session.repositoryId,
    privateCode: scope !== 'general',
    message: safeMessage,
    code,
    history: historyMessages.map((item) => ({ role: item.role, content: item.content })),
    mode: ALLOWED_MODES.includes(session.mode) ? session.mode : 'developer',
    scope: scope === 'general' ? 'no_context' : (scope === 'file' ? 'file' : 'indexed_repo'),
    repoContext,
    currentFilePath: selectedFile || '',
    selectedFiles: selectedFile ? [selectedFile] : [],
  });

  const replyText = String(answer.message || answer.reply || '').trim();
  if (!replyText) throw new AppError('AI provider returned an empty response', 502, 'AI_EMPTY_RESPONSE', { state: 'failed' });

  const newTitle = session.title || safeMessage.slice(0, 80);
  const [, , , updated] = await prisma.$transaction([
    prisma.chatMessage.create({ data: { chatSessionId: session.id, role: 'user', content: safeMessage } }),
    prisma.chatMessage.create({
      data: {
        chatSessionId: session.id,
        role: 'assistant',
        content: replyText,
        citations,
        tokenCount: Number(answer.meta?.budget?.estimatedInputTokens || 0) || null,
      },
    }),
    prisma.chatSession.update({ where: { id: session.id }, data: { updatedAt: new Date(), title: newTitle, snapshotId: usedSnapshotId } }),
    prisma.chatMessage.findMany({ where: { chatSessionId: session.id }, orderBy: { createdAt: 'asc' }, take: 200 }),
  ]);

  res.json(success({
    sessionId: session.id,
    answer: replyText,
    citations,
    snapshotId: usedSnapshotId,
    commitSha,
    contextUsed: {
      scope,
      snapshotId: usedSnapshotId,
      commitSha,
      citationCount: citations.length,
      label: contextLabel,
      truncated: Boolean(index?.truncated),
    },
    provenance: {
      provider: answer.meta?.provider || null,
      model: answer.meta?.model || null,
      taskType: 'chat',
      state: answer.state || 'completed',
      policyVersion: answer.meta?.policyVersion || null,
      budget: answer.meta?.budget || null,
    },
    limits: {
      maxTurns: config.chat.maxTurns,
      usedTurns: userTurns + 1,
      remainingTurns: Math.max(0, config.chat.maxTurns - (userTurns + 1)),
    },
    messages: (updated || []).map((item) => ({
      id: item.id,
      role: item.role,
      content: item.content,
      citations: item.citations || [],
      createdAt: item.createdAt,
    })),
  }));
}));

module.exports = router;
