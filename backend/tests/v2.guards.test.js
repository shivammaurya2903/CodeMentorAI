const request = require('supertest');

describe('V2 API guards', () => {
  let app;
  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.SESSION_TOKEN_SECRET = 'test-secret-test-secret-test-secret-123';
    process.env.DISABLE_CSRF_FOR_TESTS = 'false';
    app = require('../index');
  });

  test('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test('GET /api/v1/auth/me is public and returns unauthenticated shape', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.authenticated).toBe(false);
  });

  test('v1 private route requires auth', async () => {
    const res = await request(app).get('/api/v1/repositories');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  test('webhook rejects invalid signature when secret configured', async () => {
    process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
    jest.resetModules();
    const freshApp = require('../index');
    const res = await request(freshApp)
      .post('/api/v1/webhooks/github')
      .set('x-github-event', 'ping')
      .set('x-github-delivery', 'd1')
      .set('x-hub-signature-256', 'sha256=bad')
      .send({ zen: 'hi' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_WEBHOOK_SIGNATURE');
  });
});

