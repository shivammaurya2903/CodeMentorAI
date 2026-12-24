const request = require('supertest');

function loadApp() {
  jest.resetModules();
  process.env.NODE_ENV = 'test';
  process.env.SESSION_TOKEN_SECRET = 'test-secret-test-secret-test-secret-123';
  process.env.DISABLE_CSRF_FOR_TESTS = 'true';
  return require('../index');
}

describe('AI policy/consent guards', () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
    jest.restoreAllMocks();
    jest.resetModules();
  });

  test('response validator does not fabricate review score', () => {
    const { sanitizeReviewResponse } = require('../services/ai/responseValidator');
    const out = sanitizeReviewResponse({ summary: 'ok', issues: [] }, 'const x = 1;');
    expect(out.score).toBeNull();
    expect(out.scores.correctness).toBeNull();
  });

  test('response validator does not fabricate a patch from unchanged code', () => {
    const { sanitizePatchResponse } = require('../services/ai/responseValidator');
    const unchanged = sanitizePatchResponse({ proposedCode: 'const x = 1;' }, 'const x = 1;', 'a.js');
    const missing = sanitizePatchResponse({ reason: 'fix' }, 'const x = 1;', 'a.js');
    expect(unchanged.status).toBe('unavailable');
    expect(unchanged.proposedCode).toBe('');
    expect(missing.status).toBe('unavailable');
    expect(missing.proposedCode).toBe('');
  });

  test('gateway returns AI_DISABLED without calling provider when disabled', async () => {
    process.env.AI_ENABLED = 'false';
    process.env.AI_ALLOW_PRIVATE_CODE = 'true';
    jest.resetModules();
    const provider = require('../services/ai/provider');
    const spy = jest.spyOn(provider, 'generateJson').mockResolvedValue({ ok: true, data: {} });
    const gateway = require('../services/ai/gateway');

    await expect(gateway.explainCode({ userId: 'u1', code: 'const x=1;', language: 'javascript' }))
      .rejects.toMatchObject({ code: 'AI_DISABLED', statusCode: 403 });
    expect(spy).not.toHaveBeenCalled();
  });

  test('gateway returns POLICY_DENIED without calling provider when policy denies', async () => {
    process.env.AI_ENABLED = 'true';
    process.env.AI_ALLOW_PRIVATE_CODE = 'true';
    process.env.GROQ_API_KEY = 'test-key';
    jest.resetModules();
    jest.doMock('../services/ai/policy', () => ({
      evaluateAiPolicy: jest.fn().mockResolvedValue({
        allowed: false,
        status: 'POLICY_DENIED',
        reasons: ['denied'],
        policyVersion: 1,
        scope: { scopeType: 'REPOSITORY', scopeId: 'r1' },
      }),
      currentPolicyVersion: jest.fn().mockReturnValue(1),
    }));
    const provider = require('../services/ai/provider');
    const spy = jest.spyOn(provider, 'generateJson').mockResolvedValue({ ok: true, data: {} });
    const gateway = require('../services/ai/gateway');

    await expect(gateway.generateSecurityAudit({ userId: 'u1', repositoryId: 'r1', code: 'const a=1;', filePath: 'a.js' }))
      .rejects.toMatchObject({ code: 'POLICY_DENIED', statusCode: 403 });
    expect(spy).not.toHaveBeenCalled();
  });

  test('gateway returns CONSENT_REQUIRED without calling provider when consent missing', async () => {
    process.env.AI_ENABLED = 'true';
    process.env.AI_ALLOW_PRIVATE_CODE = 'true';
    process.env.GROQ_API_KEY = 'test-key';
    jest.resetModules();
    jest.doMock('../services/ai/policy', () => ({
      evaluateAiPolicy: jest.fn().mockResolvedValue({
        allowed: false,
        status: 'CONSENT_REQUIRED',
        reasons: ['consent'],
        policyVersion: 1,
        scope: { scopeType: 'USER', scopeId: 'u1' },
      }),
      currentPolicyVersion: jest.fn().mockReturnValue(1),
    }));
    const provider = require('../services/ai/provider');
    const spy = jest.spyOn(provider, 'generateJson').mockResolvedValue({ ok: true, data: {} });
    const gateway = require('../services/ai/gateway');

    await expect(gateway.chatWithAI({ userId: 'u1', repositoryId: null, privateCode: true, message: 'hi', code: 'x' }))
      .rejects.toMatchObject({ code: 'CONSENT_REQUIRED', statusCode: 403 });
    expect(spy).not.toHaveBeenCalled();
  });

  test('v1 AI status route is mounted', async () => {
    process.env.AI_ENABLED = 'false';
    const app = loadApp();
    const res = await request(app).get('/api/v1/ai/status');
    expect([200, 401]).toContain(res.status);
  });
});
