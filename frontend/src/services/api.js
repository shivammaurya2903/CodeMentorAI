import { API_BASE_URL } from '../utils/apiConfig';

export class ApiError extends Error {
  constructor(message, status = 500, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

let csrfToken = null;
let csrfTokenPromise = null;

function getCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) {
    return null;
  }
  const match = document.cookie.match(new RegExp('(?:^|;\\s*)' + name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

function readCookieToken() {
  return getCookie('XSRF-TOKEN') || getCookie('csrfToken') || getCookie('_csrf') || null;
}

export async function fetchCsrfToken(forceFresh = false) {
  if (!forceFresh) {
    const cookieToken = readCookieToken();
    if (cookieToken) {
      csrfToken = cookieToken;
      return csrfToken;
    }
    if (csrfToken) {
      return csrfToken;
    }
    if (csrfTokenPromise) {
      return csrfTokenPromise;
    }
  }

  csrfTokenPromise = (async () => {
    const endpoints = [`${API_BASE_URL}/api/v1/auth/csrf`, `${API_BASE_URL}/api/csrf-token`];
    let lastError = null;
    try {
      for (const url of endpoints) {
        try {
          const res = await fetch(url, {
            method: 'GET',
            credentials: 'include',
            headers: { Accept: 'application/json' },
          });
          if (!res.ok) {
            lastError = new Error(`CSRF token fetch failed with status: ${res.status}`);
            continue;
          }
          const data = await res.json();
          const token = data?.csrfToken || data?.data?.csrfToken || null;
          if (token) {
            csrfToken = token;
            return csrfToken;
          }
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError || new Error('CSRF token not available');
    } finally {
      csrfTokenPromise = null;
    }
  })();

  return csrfTokenPromise;
}

function buildConfig(options = {}, token = null) {
  const { headers: customHeaders, ...restOptions } = options;
  const isMutating = ['POST', 'PUT', 'DELETE', 'PATCH'].includes((options.method || 'GET').toUpperCase());

  // Explicitly ensure 'Content-Type': 'application/json' for JSON payloads with bodies
  const headers = {
    ...(isMutating && !(options.body instanceof FormData) && options.body !== undefined
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(customHeaders || {}),
  };

  const activeToken = token || csrfToken || readCookieToken();
  if (isMutating && activeToken) {
    headers['X-CSRF-Token'] = activeToken;
    headers['csrf-token'] = activeToken;
  }

  return {
    ...restOptions,
    credentials: 'include',
    headers,
  };
}

async function parseResponse(response) {
  if (response.status === 204 || response.status === 304) {
    return {};
  }

  const contentType = response.headers.get('content-type');
  let data;

  if (contentType && contentType.includes('application/json')) {
    data = await response.json();
  } else {
    const text = await response.text();
    if (!text || !text.trim()) {
      return {};
    }
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  return data;
}

async function request(endpoint, options = {}) {
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint}`;
  const isMutating = ['POST', 'PUT', 'DELETE', 'PATCH'].includes((options.method || 'GET').toUpperCase());

  let token = null;
  if (isMutating) {
    try {
      token = await fetchCsrfToken();
    } catch (err) {
      console.warn('Unable to pre-fetch CSRF token:', err.message);
    }
  }

  let config = buildConfig(options, token);

  try {
    const response = await fetch(url, config);
    const data = await parseResponse(response);

    if (!response.ok && response.status !== 304) {
      // If CSRF token is invalid, clear cache, fetch a fresh token, and retry ONCE
      if (response.status === 403 && data?.code === 'CSRF_TOKEN_INVALID' && isMutating && !options._isRetry) {
        csrfToken = null;
        try {
          const freshToken = await fetchCsrfToken(true);
          const retryConfig = buildConfig({ ...options, _isRetry: true }, freshToken);
          const retryResponse = await fetch(url, retryConfig);
          const retryData = await parseResponse(retryResponse);

          if (retryResponse.ok) {
            return retryData;
          }
          const retryErrorMsg = retryData?.error || retryData?.message || `HTTP ${retryResponse.status} Error`;
          throw new ApiError(retryErrorMsg, retryResponse.status, retryData);
        } catch (retryErr) {
          if (retryErr instanceof ApiError) throw retryErr;
          console.error('CSRF token refresh and retry failed:', retryErr);
        }
      }

      const errorMessage = data?.error || data?.message || `HTTP ${response.status} Error`;
      throw new ApiError(errorMessage, response.status, data);
    }

    return data;
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(err.message || 'Network request failed', 0);
  }
}

function unwrap(payload) {
  if (payload && typeof payload === 'object' && payload.success === true && Object.prototype.hasOwnProperty.call(payload, 'data')) {
    return payload.data;
  }
  return payload;
}

export const api = {
  get: async (endpoint, headers = {}) => unwrap(await request(endpoint, { method: 'GET', headers })),
  post: async (endpoint, body, headers = {}) =>
    unwrap(await request(endpoint, { method: 'POST', body: JSON.stringify(body), headers })),
  put: async (endpoint, body, headers = {}) =>
    unwrap(await request(endpoint, { method: 'PUT', body: JSON.stringify(body), headers })),
  patch: async (endpoint, body, headers = {}) =>
    unwrap(await request(endpoint, { method: 'PATCH', body: JSON.stringify(body), headers })),
  delete: async (endpoint, headers = {}, options = {}) =>
    unwrap(await request(endpoint, { method: 'DELETE', headers, ...options })),
  raw: request,
  unwrap,
};
