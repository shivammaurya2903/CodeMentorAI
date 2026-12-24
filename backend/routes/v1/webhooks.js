const express = require('express');
const crypto = require('crypto');
const config = require('../../config');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { handleWebhookEvent } = require('../../services/github/installationService');

const router = express.Router();

function verifySignature(req) {
  const secret = config.github.webhookSecret;
  if (!secret) {
    if (config.isProduction) throw new AppError('Webhook secret not configured', 503, 'WEBHOOK_NOT_CONFIGURED');
    return true;
  }
  const signature = String(req.headers['x-hub-signature-256'] || '');
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  if (!signature || signature.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

router.post('/github', asyncHandler(async (req, res) => {
  if (!verifySignature(req)) {
    throw new AppError('Invalid webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
  }
  const deliveryId = String(req.headers['x-github-delivery'] || '');
  const event = String(req.headers['x-github-event'] || '');
  const body = Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8') || '{}') : (req.body || {});
  const result = await handleWebhookEvent({ deliveryId, event, payload: body });
  res.status(result.duplicate ? 200 : 202).json(success(result));
}));

module.exports = router;
