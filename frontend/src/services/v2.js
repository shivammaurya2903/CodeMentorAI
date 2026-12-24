import { api } from './api';

const enc = encodeURIComponent;

function qs(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const v2 = {
  auth: {
    me: () => api.get('/api/v1/auth/me'),
    logout: () => api.post('/api/v1/auth/logout', {}),
  },
  repositories: {
    list: () => api.get('/api/v1/repositories'),
    get: (id) => api.get(`/api/v1/repositories/${enc(id)}`),
    index: (id, body = {}) => api.post(`/api/v1/repositories/${enc(id)}/index`, body),
    tree: (id, params = {}) => api.get(`/api/v1/repositories/${enc(id)}/tree${qs(params)}`),
    file: (id, params = {}) => api.get(`/api/v1/repositories/${enc(id)}/file${qs(params)}`),
    search: (id, body) => api.post(`/api/v1/repositories/${enc(id)}/search`, body),
    snapshots: (id) => api.get(`/api/v1/repositories/${enc(id)}/snapshots`),
    architecture: (id, snapshotId) => api.get(`/api/v1/repositories/${enc(id)}/architecture${qs({ snapshotId })}`),
    graph: (id) => api.get(`/api/v1/repositories/${enc(id)}/architecture/graph`),
    apiMap: (id) => api.get(`/api/v1/repositories/${enc(id)}/api`),
    database: (id) => api.get(`/api/v1/repositories/${enc(id)}/database`),
    debt: (id) => api.get(`/api/v1/repositories/${enc(id)}/debt`),
    impact: (id, filePath) => api.post(`/api/v1/repositories/${enc(id)}/impact`, { filePath }),
    scan: (id, types) => api.post(`/api/v1/repositories/${enc(id)}/scan`, { types }),
    scanJob: (id, jobId) => api.get(`/api/v1/repositories/${enc(id)}/scan/jobs/${enc(jobId)}`),
    docs: (id, body = {}) => api.post(`/api/v1/repositories/${enc(id)}/docs`, body),
    docsJob: (id, jobId) => api.get(`/api/v1/repositories/${enc(id)}/docs/jobs/${enc(jobId)}`),
    grants: (id) => api.get(`/api/v1/repositories/${enc(id)}/grants`),
    addGrant: (id, login, role = 'GRANTEE') => api.post(`/api/v1/repositories/${enc(id)}/grants`, { login, role }),
    revokeGrant: (id, userId) => api.post(`/api/v1/repositories/${enc(id)}/grants/${enc(userId)}/revoke`, {}),
    deleteData: (id, confirmation, idempotencyKey) => api.delete(`/api/v1/repositories/${enc(id)}/data`, {
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    }, { body: JSON.stringify({ confirmation }) }),
  },
  analysis: {
    review: (body) => api.post('/api/v1/analysis/review', body),
    explain: (body) => api.post('/api/v1/analysis/explain', body),
    security: (body) => api.post('/api/v1/analysis/security', body),
    performance: (body) => api.post('/api/v1/analysis/performance', body),
    architecture: (body) => api.post('/api/v1/analysis/architecture', body),
    health: (repositoryId) => api.get(`/api/v1/analysis/health/${enc(repositoryId)}`),
    debt: (repositoryId) => api.get(`/api/v1/analysis/debt/${enc(repositoryId)}`),
    dependencies: (repositoryId) => api.get(`/api/v1/analysis/dependencies/${enc(repositoryId)}`),
    testing: (repositoryId) => api.get(`/api/v1/analysis/testing/${enc(repositoryId)}`),
    impact: (body) => api.post('/api/v1/analysis/impact', body),
  },
  security: {
    summary: (repositoryId) => api.get(`/api/v1/security/summary/${enc(repositoryId)}`),
    findings: (params = {}) => api.get(`/api/v1/security/findings${qs(params)}`),
    finding: (id) => api.get(`/api/v1/security/findings/${enc(id)}`),
    updateStatus: (id, status, note = '') => api.patch(`/api/v1/security/findings/${enc(id)}`, { status, note }),
    scans: (repositoryId) => api.get(`/api/v1/security/scans/${enc(repositoryId)}`),
    runScan: (repositoryId, types = ['SECURITY']) => api.post(`/api/v1/security/scans/${enc(repositoryId)}`, { types }),
    tools: (refresh = false) => api.get(`/api/v1/security/tools${refresh ? '?refresh=1' : ''}`),
    runTool: (tool, repositoryId) => api.post(`/api/v1/security/tools/${enc(tool)}/run`, { repositoryId }),
  },
  fixes: {
    proposals: (params = {}) => api.get(`/api/v1/fixes/proposals${qs(params)}`),
    generate: (body) => api.post('/api/v1/fixes/generate', body),
    proposal: (id) => api.get(`/api/v1/fixes/proposals/${enc(id)}`),
    verify: (id) => api.post(`/api/v1/fixes/proposals/${enc(id)}/verify`, { runSandbox: true }),
    validate: (id) => api.post(`/api/v1/fixes/proposals/${enc(id)}/validate`, {}),
    approve: (id, approve) => api.post(`/api/v1/fixes/proposals/${enc(id)}/approve`, { approve }),
    reject: (id) => api.post(`/api/v1/fixes/proposals/${enc(id)}/reject`, {}),
    githubPr: (id, confirm, baseBranch) => api.post(`/api/v1/fixes/proposals/${enc(id)}/github-pr`, { confirm, ...(baseBranch ? { baseBranch } : {}) }),
  },
  pullRequests: {
    list: (repositoryId) => api.get(`/api/v1/pull-requests${qs({ repositoryId })}`),
    detail: (repositoryId, number) => api.get(`/api/v1/pull-requests/${enc(number)}${qs({ repositoryId })}`),
    review: (number, body) => api.post(`/api/v1/pull-requests/${enc(number)}/review`, body),
    reviews: (repositoryId) => api.get(`/api/v1/pull-requests/reviews${qs({ repositoryId })}`),
    postComments: (repositoryId, number, body) => api.post(`/api/v1/pull-requests/${enc(number)}/comments`, { repositoryId, ...body }),
  },
  chat: {
    sessions: (repositoryId) => api.get(`/api/v1/chat/sessions${qs({ repositoryId })}`),
    createSession: (body) => api.post('/api/v1/chat/sessions', body),
    session: (id) => api.get(`/api/v1/chat/sessions/${enc(id)}`),
    deleteSession: (id) => api.delete(`/api/v1/chat/sessions/${enc(id)}`),
    send: (id, body) => api.post(`/api/v1/chat/sessions/${enc(id)}/messages`, body),
  },
  mentor: {
    sessions: (params = {}) => api.get(`/api/v1/mentor/sessions${qs(params)}`),
    createSession: (body) => api.post('/api/v1/mentor/sessions', body),
    session: (id) => api.get(`/api/v1/mentor/sessions/${enc(id)}`),
    send: (id, message) => api.post(`/api/v1/mentor/sessions/${enc(id)}/messages`, { message }),
    archive: (id) => api.post(`/api/v1/mentor/sessions/${enc(id)}/archive`, {}),
    delete: (id) => api.delete(`/api/v1/mentor/sessions/${enc(id)}`),
    explain: (body) => api.post('/api/v1/mentor/explain', body),
  },
  learning: {
    preferences: () => api.get('/api/v1/learning/preferences'),
    setPreferences: (learningOptIn) => api.put('/api/v1/learning/preferences', { learningOptIn }),
    profile: () => api.get('/api/v1/learning/profile'),
    exercises: () => api.get('/api/v1/learning/exercises'),
    exercise: (id) => api.get(`/api/v1/learning/exercises/${enc(id)}`),
    submitExercise: (id, code) => api.post(`/api/v1/learning/exercises/${enc(id)}/submit`, { code }),
    derivePatterns: (body = {}) => api.post('/api/v1/learning/patterns/derive', body),
    patterns: (status) => api.get(`/api/v1/learning/patterns${qs({ status })}`),
    dismissPattern: (id) => api.patch(`/api/v1/learning/patterns/${enc(id)}`, {}),
    deletePattern: (id) => api.delete(`/api/v1/learning/patterns/${enc(id)}`),
    tasks: (status) => api.get(`/api/v1/learning/tasks${qs({ status })}`),
    updateTask: (id, status) => api.patch(`/api/v1/learning/tasks/${enc(id)}`, { status }),
    deleteTask: (id) => api.delete(`/api/v1/learning/tasks/${enc(id)}`),
    progress: () => api.get('/api/v1/learning/progress'),
    deleteData: () => api.delete('/api/v1/learning/data'),
  },
  analytics: {
    overview: (params = {}) => api.get(`/api/v1/analytics/overview${qs(params)}`),
    usage: (params = {}) => api.get(`/api/v1/analytics/usage${qs(params)}`),
    repository: (id) => api.get(`/api/v1/analytics/repositories/${enc(id)}`),
    budgets: (repositoryId) => api.get(`/api/v1/analytics/budgets${qs({ repositoryId })}`),
    setBudget: (body) => api.put('/api/v1/analytics/budgets', body),
  },
  ai: {
    status: () => api.get('/api/v1/ai/status'),
    policy: (repositoryId) => api.get(`/api/v1/ai/policy${qs({ repositoryId })}`),
    consent: (repositoryId) => api.get(`/api/v1/ai/consent${qs({ repositoryId })}`),
    setConsent: (repositoryId, granted) => api.put('/api/v1/ai/consent', { repositoryId: repositoryId || null, granted: Boolean(granted) }),
    usage: () => api.get('/api/v1/ai/usage'),
  },
};

export default v2;
