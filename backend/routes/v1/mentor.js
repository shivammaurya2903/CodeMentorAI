const express = require('express');
const { asyncHandler, success } = require('../../lib/errors');
const mentorService = require('../../services/mentor/mentorService');

const router = express.Router();

router.get('/sessions', asyncHandler(async (req, res) => {
  const sessions = await mentorService.listSessions(req.userId, {
    status: req.query.status,
    limit: req.query.limit,
  });
  res.json(success({ sessions }));
}));

router.post('/sessions', asyncHandler(async (req, res) => {
  const session = await mentorService.createSession(req.userId, req.body || {});
  res.status(201).json(success({ session }));
}));

router.get('/sessions/:id', asyncHandler(async (req, res) => {
  const session = await mentorService.getSession(req.userId, req.params.id, { includeMessages: true });
  res.json(success({ session }));
}));

router.post('/sessions/:id/messages', asyncHandler(async (req, res) => {
  const result = await mentorService.appendMessage(req.userId, req.params.id, req.body || {});
  res.json(success(result));
}));

router.post('/sessions/:id/archive', asyncHandler(async (req, res) => {
  const session = await mentorService.archiveSession(req.userId, req.params.id);
  res.json(success({ session }));
}));

router.delete('/sessions/:id', asyncHandler(async (req, res) => {
  const result = await mentorService.deleteSession(req.userId, req.params.id);
  res.json(success(result));
}));

router.post('/explain', asyncHandler(async (req, res) => {
  const result = await mentorService.explain(req.userId, req.body || {});
  res.json(success(result));
}));

module.exports = router;
