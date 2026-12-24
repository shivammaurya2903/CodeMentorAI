const config = require('../../config');
const { AppError } = require('../../lib/errors');

function providerEnabled(provider = config.ai.provider) {
  if (!config.ai.enabled) return { ok: false, reason: 'AI_DISABLED' };
  if (provider === 'groq') return config.ai.groqApiKey ? { ok: true } : { ok: false, reason: 'AI_NOT_CONFIGURED' };
  if (provider === 'openrouter') {
    return config.ai.openRouterApiKey ? { ok: true } : { ok: false, reason: 'AI_NOT_CONFIGURED' };
  }
  if (provider === 'gemini') {
    return config.ai.geminiApiKey ? { ok: true } : { ok: false, reason: 'AI_NOT_CONFIGURED' };
  }
  return { ok: false, reason: 'AI_PROVIDER_UNSUPPORTED' };
}

function modelForProvider(provider = config.ai.provider) {
  if (provider === 'groq') return config.ai.model;
  if (provider === 'openrouter') return config.ai.openRouterModel;
  if (provider === 'gemini') return config.ai.geminiModel;
  return config.ai.model;
}

async function callOpenAiCompatible({ baseUrl, apiKey, model, messages, temperature = 0.2, maxTokens }) {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      max_tokens: maxTokens || config.ai.maxOutputTokens,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(config.ai.timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = response.status === 401 ? 'AI_AUTH_FAILED' : response.status === 429 ? 'AI_RATE_LIMITED' : 'AI_REQUEST_FAILED';
    const retryable = response.status === 429 || response.status >= 500;
    const err = new AppError(data?.error?.message || 'AI provider request failed', 502, code);
    err.retryable = retryable;
    throw err;
  }
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new AppError('AI provider returned empty response', 502, 'AI_EMPTY_RESPONSE');
  return {
    content,
    usage: data.usage || {},
    provider: 'openai-compatible',
    model,
  };
}

async function callGemini({ model, messages, maxTokens }) {
  const prompt = messages
    .map((m) => `${m.role.toUpperCase()}:\n${m.content}`)
    .join('\n\n');
  const url = `${config.ai.geminiBaseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: maxTokens || config.ai.maxOutputTokens,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(config.ai.timeoutMs),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = response.status === 401 || response.status === 403 ? 'AI_AUTH_FAILED' : response.status === 429 ? 'AI_RATE_LIMITED' : 'AI_REQUEST_FAILED';
    const err = new AppError('Gemini request failed', 502, code);
    err.retryable = response.status === 429 || response.status >= 500;
    throw err;
  }
  const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!content) throw new AppError('Gemini returned empty response', 502, 'AI_EMPTY_RESPONSE');
  return {
    content,
    usage: {
      prompt_tokens: data?.usageMetadata?.promptTokenCount || 0,
      completion_tokens: data?.usageMetadata?.candidatesTokenCount || 0,
      total_tokens: data?.usageMetadata?.totalTokenCount || 0,
    },
    provider: 'gemini',
    model,
  };
}

function safeParseJson(content) {
  if (!content || typeof content !== 'string') return null;
  const candidates = [];
  const trimmed = content.trim();
  candidates.push(trimmed);
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (timer.unref) timer.unref();
  });
}

async function generateJson({ system, user, taskType = 'general', provider = config.ai.provider, model = modelForProvider(provider) }) {
  const state = providerEnabled(provider);
  if (!state.ok) {
    return {
      ok: false,
      status: state.reason,
      provider,
      model,
      error: state.reason,
      taskType,
    };
  }
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  const started = Date.now();
  const maxAttempts = Math.max(1, Math.min(1 + Number(config.ai.maxRetries || 0), 4));
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      let result;
      if (provider === 'groq') {
        result = await callOpenAiCompatible({
          baseUrl: config.ai.groqBaseUrl,
          apiKey: config.ai.groqApiKey,
          model,
          messages,
        });
      } else if (provider === 'openrouter') {
        result = await callOpenAiCompatible({
          baseUrl: config.ai.openRouterBaseUrl,
          apiKey: config.ai.openRouterApiKey,
          model,
          messages,
        });
      } else if (provider === 'gemini') {
        result = await callGemini({ model, messages });
      } else {
        throw new AppError('Unsupported AI provider', 422, 'AI_PROVIDER_UNSUPPORTED');
      }
      const latencyMs = Date.now() - started;
      const parsed = safeParseJson(result.content);
      if (!parsed) {
        return {
          ok: false,
          status: 'AI_INVALID_RESPONSE',
          provider,
          model,
          latencyMs,
          usage: result.usage || {},
          error: 'AI provider returned content that was not a valid JSON object',
          taskType,
        };
      }
      return {
        ok: true,
        status: 'ok',
        provider,
        model,
        latencyMs,
        usage: result.usage || {},
        data: parsed,
        taskType,
      };
    } catch (error) {
      lastError = error;
      const retryable = error?.retryable === true || /timeout|aborted|network|fetch failed/i.test(error?.message || '');
      if (!retryable || attempt >= maxAttempts) break;
      await sleep(Math.min(250 * attempt, 1000));
    }
  }

  return {
    ok: false,
    status: lastError?.code || 'AI_REQUEST_FAILED',
    provider,
    model,
    latencyMs: Date.now() - started,
    error: lastError?.message || 'AI request failed',
    taskType,
  };
}

module.exports = { providerEnabled, generateJson, safeParseJson, modelForProvider };
