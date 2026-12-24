const express = require('express');
const { asyncHandler, success } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../../services/repository/access');
const learningService = require('../../services/learning/learningService');

const router = express.Router();

router.get('/preferences', asyncHandler(async (req, res) => {
  res.json(success(await learningService.getPreference(req.userId)));
}));

router.put('/preferences', asyncHandler(async (req, res) => {
  const result = await learningService.setPreference(req.userId, req.body?.learningOptIn);
  res.json(success(result));
}));

router.get('/challenges', asyncHandler(async (req, res) => {
  const { repositoryId } = req.query || {};
  let context = { language: 'javascript', filePath: 'example.js' };
  if (repositoryId) {
    await getAccessibleRepository(req.userId, String(repositoryId));
    const snapshot = await getPrisma().repositorySnapshot.findFirst({
      where: { repositoryId: String(repositoryId) },
      orderBy: { createdAt: 'desc' },
      include: { files: { take: 1, orderBy: { lineCount: 'desc' } } },
    });
    if (snapshot?.files?.[0]) context = { language: snapshot.files[0].language || 'javascript', filePath: snapshot.files[0].path };
  }
  res.json(success({ challenges: [
    { id: 'ch-1', title: `Refactor ${context.filePath}`, difficulty: 'beginner', goal: 'Improve readability without changing behavior.', language: context.language },
    { id: 'ch-2', title: 'Add input validation', difficulty: 'intermediate', goal: 'Add boundary checks and clear error handling.', language: context.language },
    { id: 'ch-3', title: 'Write tests for a bug fix', difficulty: 'intermediate', goal: 'Create a regression test before changing code.', language: context.language },
  ] }));
}));

router.post('/challenges/:id/submit', asyncHandler(async (req, res) => {
  const result = await learningService.submitChallenge(req.userId, req.params.id, req.body?.code);
  res.json(success(result));
}));

router.post('/patterns/derive', asyncHandler(async (req, res) => {
  const result = await learningService.derivePatterns(req.userId, req.body || {});
  res.json(success(result));
}));

router.get('/patterns', asyncHandler(async (req, res) => {
  const patterns = await learningService.listPatterns(req.userId, req.query.status);
  res.json(success({ patterns }));
}));

router.patch('/patterns/:id', asyncHandler(async (req, res) => {
  const pattern = await learningService.dismissPattern(req.userId, req.params.id);
  res.json(success({ pattern }));
}));

router.delete('/patterns/:id', asyncHandler(async (req, res) => {
  const result = await learningService.deletePattern(req.userId, req.params.id);
  res.json(success(result));
}));

router.get('/tasks', asyncHandler(async (req, res) => {
  const tasks = await learningService.listTasks(req.userId, req.query.status);
  res.json(success({ tasks }));
}));

router.patch('/tasks/:id', asyncHandler(async (req, res) => {
  const task = await learningService.updateTask(req.userId, req.params.id, req.body?.status);
  res.json(success({ task }));
}));

router.delete('/tasks/:id', asyncHandler(async (req, res) => {
  const result = await learningService.deleteTask(req.userId, req.params.id);
  res.json(success(result));
}));

router.get('/profile', asyncHandler(async (req, res) => {
  res.json(success(await learningService.getProfile(req.userId)));
}));

router.get('/exercises', asyncHandler(async (req, res) => {
  res.json(success(await learningService.listExercises(req.userId)));
}));

router.get('/exercises/:id', asyncHandler(async (req, res) => {
  res.json(success(await learningService.getExercise(req.userId, req.params.id)));
}));

router.post('/exercises/:id/submit', asyncHandler(async (req, res) => {
  const result = await learningService.submitChallenge(req.userId, req.params.id, req.body?.code);
  res.json(success(result));
}));

router.delete('/data', asyncHandler(async (req, res) => {
  const { recordAudit } = require('../../services/audit/auditService');
  const result = await learningService.deleteLearningData(req.userId);
  await recordAudit({ actorUserId: req.userId, action: 'LEARNING_DATA_DELETED', resourceType: 'UserLearning', resourceId: req.userId, requestId: req.id, metadata: { deletedTasks: result.deletedTasks, deletedPatterns: result.deletedPatterns } });
  res.json(success(result));
}));

router.get('/progress', asyncHandler(async (req, res) => {
  const progress = await learningService.getProgress(req.userId);
  res.json(success({ progress }));
}));

module.exports = router;
