import { api } from './api';

export function normalizeReviewResponse(data = {}) {
  const state = data.state || data.meta?.state || (data.status === 'ok' ? 'completed' : data.status === 'unavailable' ? 'unavailable' : 'unknown');
  return {
    score: typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : null,
    scores: data.scores || {},
    summary: data.summary || (state === 'completed' ? 'Review completed.' : 'Review summary is unavailable.'),
    issues: Array.isArray(data.issues) ? data.issues : [],
    improvements: Array.isArray(data.improvements) ? data.improvements : [],
    reviewed_code: data.reviewed_code || '',
    refactored_code: data.refactored_code || data.optimized_code || data.fixed_code || '',
    state,
    status: data.status || null,
    validation: data.validation || null,
    meta: data.meta || null,
  };
}

export function normalizeAnalysisResponse(data = {}) {
  const issues = Array.isArray(data.issues)
    ? data.issues
    : data.analysis
    ? [{ type: 'analysis', severity: 'medium', description: data.analysis, fix: data.fixes || '' }]
    : [];
  const state = data.state || data.meta?.state || null;

  return {
    analysis: data.analysis || (state === 'failed' || state === 'unavailable' ? 'Analysis is unavailable.' : 'Analysis completed.'),
    fixes: data.fixes || '',
    fixed_code: data.fixed_code || data.refactored_code || '',
    refactored_code: data.fixed_code || data.refactored_code || '',
    issues,
    score: typeof data.score === 'number' && Number.isFinite(data.score) ? data.score : null,
    summary: data.summary || data.analysis || 'Code analysis complete.',
    state,
    validation: data.validation || null,
    meta: data.meta || null,
  };
}

export function normalizeExplainResponse(data = {}) {
  return {
    explanation: data.explanation || 'No explanation provided.',
    key_concepts: Array.isArray(data.key_concepts) ? data.key_concepts : [],
    improvements: data.improvements || '',
  };
}

export function normalizeChatResponse(data = {}) {
  let parsed = data;
  if (typeof data === 'string') {
    try {
      parsed = JSON.parse(data);
    } catch {
      parsed = { reply: data };
    }
  }

  let replyText = parsed?.reply;
  if (typeof replyText === 'object' && replyText !== null) {
    replyText = replyText.reply || replyText.content || JSON.stringify(replyText, null, 2);
  } else if (typeof replyText === 'string' && replyText.trim().startsWith('{') && replyText.trim().endsWith('}')) {
    try {
      const nested = JSON.parse(replyText);
      if (nested?.reply) {
        replyText = nested.reply;
        if (!parsed.improved_code && nested.improved_code) {
          parsed.improved_code = nested.improved_code;
        }
      }
    } catch {
      // Ignore invalid nested JSON in AI reply text
    }
  }

  return {
    reply: replyText || (typeof parsed === 'string' ? parsed : 'AI response unavailable.'),
    fix: parsed?.fix || '',
    improved_code: parsed?.improved_code || parsed?.refactored_code || '',
    cited_files: Array.isArray(parsed?.cited_files)
      ? parsed.cited_files
      : Array.isArray(parsed?.sources)
      ? parsed.sources
      : [],
    mode: parsed?.mode || '',
    scope: parsed?.scope || parsed?.context_scope || '',
  };
}

export const aiService = {
  async reviewCode(code, language = 'javascript') {
    const raw = await api.post('/api/review', { code, language });
    return normalizeReviewResponse(raw);
  },

  async analyseCode(code, language = 'javascript', issue = '') {
    const raw = await api.post('/api/analysis', { code, language, issue });
    return normalizeAnalysisResponse(raw);
  },

  async explainCode(code, language = 'javascript') {
    const raw = await api.post('/api/explain', { code, language });
    return normalizeExplainResponse(raw);
  },

  async chatWithAI(message, code = '', language = 'javascript', options = {}) {
    const payload = typeof message === 'object' && message !== null
      ? message
      : { message, code, language, ...options };
    const raw = await api.post('/api/chat', payload);
    return normalizeChatResponse(raw);
  },

  async getStatus() {
    return api.get('/api/v1/ai/status');
  },

  async getPolicy(repositoryId = null) {
    const query = repositoryId ? `?repositoryId=${encodeURIComponent(repositoryId)}` : '';
    return api.get(`/api/v1/ai/policy${query}`);
  },

  async getConsent(repositoryId = null) {
    const query = repositoryId ? `?repositoryId=${encodeURIComponent(repositoryId)}` : '';
    return api.get(`/api/v1/ai/consent${query}`);
  },

  async setConsent(repositoryId, granted) {
    return api.put('/api/v1/ai/consent', { repositoryId: repositoryId || null, granted: Boolean(granted) });
  },
};
