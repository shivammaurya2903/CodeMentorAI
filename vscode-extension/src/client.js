/**
 * Dependency-free API client for the CodeMentorAI V2 API.
 * Kept free of the `vscode` module so it can be unit-tested with node:test.
 */

class ApiError extends Error {
  constructor(message, status, code, state) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || null;
    this.state = state || null;
  }
}

class CodeMentorClient {
  constructor({ baseUrl = 'http://localhost:5000', sessionCookie = '', fetchImpl = globalThis.fetch } = {}) {
    this.baseUrl = String(baseUrl || '').replace(/\/$/, '');
    this.sessionCookie = String(sessionCookie || '').trim();
    this.fetchImpl = fetchImpl;
    this.csrfToken = null;
  }

  setSessionCookie(cookie) {
    this.sessionCookie = String(cookie || '').trim();
    this.csrfToken = null;
  }

  requestHeaders(mutating = false) {
    const headers = { Accept: 'application/json' };
    if (this.sessionCookie) headers.Cookie = this.sessionCookie;
    if (mutating) headers['Content-Type'] = 'application/json';
    if (mutating && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
      headers['csrf-token'] = this.csrfToken;
    }
    return headers;
  }

  async parse(response) {
    const contentType = response.headers?.get?.('content-type') || '';
    if (contentType.includes('application/json')) return response.json();
    const text = await response.text();
    if (!text) return {};
    try { return JSON.parse(text); } catch { return { message: text }; }
  }

  async ensureCsrf() {
    if (this.csrfToken) return this.csrfToken;
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/csrf`, {
      method: 'GET',
      headers: this.requestHeaders(false),
    });
    const data = await this.parse(response);
    const token = data?.data?.csrfToken || data?.csrfToken || null;
    if (!token) {
      throw new ApiError('Not signed in: no CSRF token or session cookie was provided.', response.status, 'NOT_AUTHENTICATED');
    }
    this.csrfToken = token;
    return token;
  }

  async request(path, { method = 'GET', body } = {}) {
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
    if (mutating) await this.ensureCsrf();
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: this.requestHeaders(mutating),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new ApiError(`Network error: ${error.message}`, 0, 'NETWORK_ERROR', 'unavailable');
    }
    const data = await this.parse(response);
    if (!response.ok) {
      const message = data?.message || data?.error?.message || data?.error || `HTTP ${response.status}`;
      const code = data?.code || data?.error?.code || null;
      const state = data?.state || data?.error?.state || null;
      throw new ApiError(message, response.status, code, state);
    }
    return data?.success === true && Object.prototype.hasOwnProperty.call(data, 'data') ? data.data : data;
  }

  reviewSelection({ code, language = 'javascript', filePath = '' }) {
    return this.request('/api/v1/analysis/review', { method: 'POST', body: { code, language, filePath } });
  }

  explainSelection({ code, language = 'javascript' }) {
    return this.request('/api/v1/analysis/explain', { method: 'POST', body: { code, language } });
  }

  async askMentor({ repositoryId = null, message }) {
    const session = await this.request('/api/v1/chat/sessions', {
      method: 'POST',
      body: { repositoryId: repositoryId || null, mode: 'developer' },
    });
    const sessionId = session?.session?.id;
    if (!sessionId) throw new ApiError('Chat session was not created', 500, 'CHAT_SESSION_FAILED');
    const response = await this.request(`/api/v1/chat/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      body: { message, scope: repositoryId ? 'repo' : 'general' },
    });
    return { ...response, sessionId };
  }
}

function formatReviewMarkdown(result = {}) {
  const lines = [];
  const state = result.state || 'unknown';
  lines.push(`**AI review state:** ${state}`);
  if (result.meta?.provider) lines.push(`**Provider:** ${result.meta.provider} / ${result.meta.model || 'unknown'}`);
  if (result.validation && result.validation.valid === false) {
    lines.push(`**Validation:** ${Array.isArray(result.validation.errors) ? result.validation.errors.join('; ') : 'partial result'}`);
  }
  lines.push('');
  lines.push(`**Score:** ${typeof result.score === 'number' ? result.score : 'not returned'}`);
  lines.push('');
  lines.push(result.summary || 'No summary returned.');
  lines.push('');
  const issues = Array.isArray(result.issues) ? result.issues : [];
  if (issues.length === 0) {
    lines.push('_No structured issues were returned. This is not a guarantee that the code is defect-free._');
  } else {
    for (const issue of issues) {
      const location = issue.line ? `line ${issue.line}${issue.lineVerified ? ' (verified)' : ''}` : 'line not verified';
      lines.push(`- **${String(issue.severity || 'medium').toUpperCase()}** [${issue.type || 'quality'}] (${location}, confidence ${issue.confidence || 'low'}): ${issue.description}`);
      if (issue.fix) lines.push(`  - Fix: ${issue.fix}`);
    }
  }
  return lines.join('\n');
}

function formatExplainMarkdown(result = {}) {
  const lines = [];
  lines.push(`**State:** ${result.state || 'unknown'}`);
  lines.push('');
  lines.push(result.explanation || 'No explanation returned.');
  if (Array.isArray(result.key_concepts) && result.key_concepts.length) {
    lines.push('');
    lines.push('**Key concepts:** ' + result.key_concepts.join(', '));
  }
  return lines.join('\n');
}

module.exports = { ApiError, CodeMentorClient, formatReviewMarkdown, formatExplainMarkdown };
