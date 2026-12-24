const express = require('express');
const { asyncHandler, success } = require('../../lib/errors');
const analyticsService = require('../../services/analytics/analyticsService');
const budgetService = require('../../services/analytics/budgetService');
const { getAccessibleRepository } = require('../../services/repository/access');
const { recordAudit } = require('../../services/audit/auditService');

const router = express.Router();

router.get('/overview', asyncHandler(async (req, res) => {
  res.json(success(await analyticsService.overview(req.userId, req.query || {})));
}));

router.get('/usage', asyncHandler(async (req, res) => {
  res.json(success(await analyticsService.usage(req.userId, req.query || {})));
}));

router.get('/repositories/:id', asyncHandler(async (req, res) => {
  res.json(success(await analyticsService.repositoryAnalytics(req.userId, req.params.id)));
}));

router.get('/budgets', asyncHandler(async (req, res) => {
  const repositoryId = req.query.repositoryId ? String(req.query.repositoryId) : null;
  if (repositoryId) await getAccessibleRepository(req.userId, repositoryId);
  const periods = ['DAILY', 'MONTHLY'];
  const budgets = [];
  for (const period of periods) {
    budgets.push(await budgetService.getBudget({ scopeType: 'USER', scopeId: String(req.userId), period }));
    if (repositoryId) {
      budgets.push(await budgetService.getBudget({ scopeType: 'REPOSITORY', scopeId: repositoryId, period }));
    }
  }
  res.json(success({ budgets, enforced: true, note: 'Budgets are enforced before AI provider requests. Token counts come from actual recorded provider usage.' }));
}));

router.put('/budgets', asyncHandler(async (req, res) => {
  const { repositoryId = null, period = 'MONTHLY', maxRequests = null, maxTokens = null, enabled = true } = req.body || {};
  const result = await budgetService.setBudget({
    userId: req.userId,
    repositoryId: repositoryId ? String(repositoryId) : null,
    period,
    maxRequests,
    maxTokens,
    enabled,
  });
  await recordAudit({
    actorUserId: req.userId,
    action: 'USAGE_BUDGET_UPDATED',
    resourceType: 'UsageBudget',
    resourceId: `${result.scopeType}:${result.scopeId}:${result.period}`,
    requestId: req.id,
    metadata: { scopeType: result.scopeType, period: result.period, maxRequests: result.budget.maxRequests, maxTokens: result.budget.maxTokens, enabled: result.budget.enabled },
  });
  res.json(success(result));
}));

module.exports = router;
