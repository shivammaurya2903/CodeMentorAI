const test = require('node:test');
const assert = require('node:assert/strict');
const { CodeMentorClient, ApiError, formatReviewMarkdown, formatExplainMarkdown } = require('../src/client');

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('sends cookie and CSRF token on mutating requests', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/api/v1/auth/csrf')) return jsonResponse({ success: true, data: { csrfToken: 'csrf-123' } });
    return jsonResponse({ success: true, data: { state: 'completed', summary: 'ok', issues: [] } });
  };
  const client = new CodeMentorClient({ baseUrl: 'http://localhost:5000/', sessionCookie: 'cm_session=signed-value', fetchImpl });
  const result = await client.reviewSelection({ code: 'const a = 1;', language: 'javascript', filePath: 'src/a.js' });
  assert.equal(result.state, 'completed');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers.Cookie, 'cm_session=signed-value');
  assert.equal(calls[1].options.headers['X-CSRF-Token'], 'csrf-123');
  assert.equal(calls[1].options.headers.Cookie, 'cm_session=signed-value');
  assert.equal(JSON.parse(calls[1].options.body).filePath, 'src/a.js');
});

test('surfaces API error code and explicit state', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/csrf')) return jsonResponse({ data: { csrfToken: 'c' } });
    return jsonResponse({ success: false, code: 'AI_DISABLED', state: 'disabled', message: 'AI is disabled' }, 403);
  };
  const client = new CodeMentorClient({ fetchImpl });
  await assert.rejects(
    () => client.explainSelection({ code: 'const a = 1;' }),
    (error) => error instanceof ApiError && error.code === 'AI_DISABLED' && error.state === 'disabled' && error.status === 403
  );
});

test('fails clearly when no session cookie is configured', async () => {
  const fetchImpl = async () => jsonResponse({ data: { csrfToken: null, authenticated: false } });
  const client = new CodeMentorClient({ fetchImpl });
  await assert.rejects(
    () => client.reviewSelection({ code: 'x' }),
    (error) => error instanceof ApiError && error.code === 'NOT_AUTHENTICATED'
  );
});

test('review formatting never shows a fabricated score', () => {
  const markdown = formatReviewMarkdown({
    state: 'partial',
    validation: { valid: false, errors: ['unverified line removed'] },
    summary: 'Summary',
    issues: [{ severity: 'high', type: 'security', description: 'Bad', line: null, lineVerified: false, confidence: 'low' }],
  });
  assert.match(markdown, /Score:\*\* not returned/);
  assert.match(markdown, /state:\*\* partial/i);
  assert.match(markdown, /line not verified/);
  assert.doesNotMatch(markdown, /85/);
});

test('explain formatting exposes state and explanation', () => {
  const markdown = formatExplainMarkdown({ state: 'completed', explanation: 'It adds numbers.', key_concepts: ['addition'] });
  assert.match(markdown, /State:\*\* completed/);
  assert.match(markdown, /It adds numbers/);
});

test('mentor flow creates a durable session then sends a general message', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/csrf')) return jsonResponse({ data: { csrfToken: 'c' } });
    if (url.endsWith('/api/v1/chat/sessions')) return jsonResponse({ success: true, data: { session: { id: 'sess1' } } }, 201);
    return jsonResponse({ success: true, data: { answer: 'Use a Map', citations: [], provenance: { state: 'completed' } } });
  };
  const client = new CodeMentorClient({ fetchImpl, sessionCookie: 'cm_session=x' });
  const result = await client.askMentor({ message: 'How do I dedupe an array?' });
  assert.equal(result.answer, 'Use a Map');
  assert.equal(result.sessionId, 'sess1');
  const messageCall = calls.find((call) => call.url.includes('/messages'));
  assert.deepEqual(JSON.parse(messageCall.options.body), { message: 'How do I dedupe an array?', scope: 'general' });
});
