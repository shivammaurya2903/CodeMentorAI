const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');
const aiGateway = require('../ai/gateway');
const { redactSecrets } = require('../../lib/redaction');
const { AppError, notFound, validationError } = require('../../lib/errors');

const ALLOWED_LEVELS = ['beginner', 'developer', 'senior', 'interview', 'debugging', 'security'];
const MAX_HISTORY = 10;
const MAX_MESSAGE_CHARS = 12000;

function dto(session, messages = []) {
  return {
    id: session.id,
    repositoryId: session.repositoryId || null,
    topic: session.topic,
    title: session.title || session.topic,
    level: session.level,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    archivedAt: session.archivedAt || null,
    messages: messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      citations: message.citations || [],
      createdAt: message.createdAt,
    })),
  };
}

function cleanText(value, field, maxChars = MAX_MESSAGE_CHARS) {
  if (typeof value !== 'string' || !value.trim()) throw validationError(`${field} is required`);
  if (value.length > maxChars) throw validationError(`${field} exceeds ${maxChars} characters`);
  return redactSecrets(value.trim());
}

async function createSession(userId, input = {}) {
  const repositoryId = input.repositoryId ? String(input.repositoryId) : null;
  if (repositoryId) await getAccessibleRepository(userId, repositoryId);
  const level = ALLOWED_LEVELS.includes(input.level) ? input.level : 'beginner';
  const topic = cleanText(input.topic || 'general', 'topic', 240);
  const title = input.title ? cleanText(input.title, 'title', 240) : topic;
  const session = await getPrisma().mentorSession.create({
    data: { userId, repositoryId, topic, title, level, status: 'ACTIVE' },
  });
  return dto(session);
}

async function listSessions(userId, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 100);
  const status = options.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE';
  const sessions = await getPrisma().mentorSession.findMany({
    where: { userId, status },
    orderBy: { updatedAt: 'desc' },
    take: limit,
  });
  return sessions.map((session) => dto(session));
}

async function getSession(userId, sessionId, options = {}) {
  const session = await getPrisma().mentorSession.findFirst({
    where: { id: String(sessionId), userId, status: 'ACTIVE' },
    include: options.includeMessages
      ? { messages: { orderBy: { createdAt: 'asc' }, take: MAX_HISTORY } }
      : undefined,
  });
  if (!session) throw notFound('Mentor session not found');
  return dto(session, session.messages || []);
}

async function appendMessage(userId, sessionId, input = {}) {
  const message = cleanText(input.message, 'message');
  const session = await getSession(userId, sessionId, { includeMessages: true });
  const history = session.messages.slice(-MAX_HISTORY).map((item) => ({ role: item.role, content: item.content }));

  const answer = await aiGateway.chatWithAI({
    userId,
    repositoryId: session.repositoryId,
    privateCode: false,
    message,
    code: '',
    history,
    mode: session.level,
    scope: 'no_context',
  });
  const reply = cleanText(answer.message || answer.reply || '', 'AI response');
  const citations = Array.isArray(answer.citations || answer.cited_files) ? (answer.citations || answer.cited_files).slice(0, 20) : [];

  const prisma = getPrisma();
  const [, , updated] = await prisma.$transaction([
    prisma.mentorMessage.create({ data: { sessionId: session.id, role: 'user', content: message } }),
    prisma.mentorMessage.create({ data: { sessionId: session.id, role: 'assistant', content: reply, citations } }),
    prisma.mentorSession.update({ where: { id: session.id }, data: { updatedAt: new Date() } }),
  ]);

  return {
    sessionId: session.id,
    answer: reply,
    citations,
    topic: session.topic,
    level: session.level,
    updatedAt: updated.updatedAt,
    meta: answer.meta || null,
  };
}

async function archiveSession(userId, sessionId) {
  await getSession(userId, sessionId);
  const session = await getPrisma().mentorSession.update({
    where: { id: String(sessionId) },
    data: { status: 'ARCHIVED', archivedAt: new Date() },
  });
  return dto(session);
}

async function deleteSession(userId, sessionId) {
  await getSession(userId, sessionId);
  await getPrisma().mentorSession.delete({ where: { id: String(sessionId) } });
  return { id: String(sessionId), deleted: true };
}

async function explain(userId, input = {}) {
  if (typeof input.code !== 'string' || !input.code.trim()) throw validationError('code is required');
  const result = await aiGateway.explainCode({
    userId,
    code: input.code,
    language: input.language || 'javascript',
  });
  return { ...result, topic: input.topic || null, level: ALLOWED_LEVELS.includes(input.level) ? input.level : 'beginner' };
}

module.exports = {
  ALLOWED_LEVELS,
  createSession,
  listSessions,
  getSession,
  appendMessage,
  archiveSession,
  deleteSession,
  explain,
};
