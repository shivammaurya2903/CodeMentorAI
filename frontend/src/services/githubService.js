import { api } from './api';
import { API_BASE_URL } from '../utils/apiConfig';
import { getLanguageFromPath } from '../utils/language';
import { normalizeReviewResponse, normalizeAnalysisResponse } from './aiService';

const indexingRequests = new Map();

function toLegacyRepo(repo) {
  if (!repo) return null;
  if (repo.full_name) return repo;
  return {
    id: repo.id,
    name: repo.name,
    full_name: repo.fullName || repo.full_name,
    description: repo.description,
    language: repo.language,
    private: repo.private,
    html_url: repo.htmlUrl || repo.html_url,
    stargazers_count: 0,
    default_branch: repo.defaultBranch || repo.default_branch,
    owner: repo.owner,
  };
}

export const githubService = {
  async getStatus() {
    try {
      const data = await api.get('/api/v1/auth/me');
      return { connected: Boolean(data?.authenticated), sessionId: null, hasToken: Boolean(data?.authenticated), user: data?.user || null };
    } catch {
      return { connected: false, sessionId: null, hasToken: false, user: null };
    }
  },

  async getUserProfile() {
    const data = await api.get('/api/v1/auth/me');
    return data?.user || null;
  },

  async getUserRepos() {
    try {
      const data = await api.get('/api/v1/repositories');
      const repos = Array.isArray(data) ? data : (data?.repositories || []);
      return repos.map(toLegacyRepo);
    } catch (err) {
      if (err?.status === 401 || err?.status === 503) {
        const data = await api.get('/api/github/repos');
        return (Array.isArray(data) ? data : (data?.repos || [])).map(toLegacyRepo);
      }
      throw err;
    }
  },

  async getRepoFiles(repoFullNameOrId) {
    if (String(repoFullNameOrId).includes('/')) {
      const data = await api.get(`/api/github/repo-files?repo=${encodeURIComponent(repoFullNameOrId)}`);
      return data.files || [];
    }
    const data = await api.get(`/api/v1/repositories/${encodeURIComponent(repoFullNameOrId)}/tree`);
    return data.files || [];
  },

  async getFileContent(repoFullNameOrId, path) {
    if (String(repoFullNameOrId).includes('/')) {
      const data = await api.get(`/api/github/file?repo=${encodeURIComponent(repoFullNameOrId)}&path=${encodeURIComponent(path)}`);
      return data.content || '';
    }
    const data = await api.get(`/api/v1/repositories/${encodeURIComponent(repoFullNameOrId)}/file?path=${encodeURIComponent(path)}`);
    return data.content || '';
  },

  async analyzeRepoFile(repoFullName, filePath, type = 'review', language = getLanguageFromPath(filePath)) {
    if (String(repoFullName).includes('/')) {
      const raw = await api.raw(`/api/github/analyze-file`, { method: 'POST', body: JSON.stringify({ repo: repoFullName, filePath, type, language }), headers: { 'Content-Type': 'application/json' }, credentials: 'include' }).then(r=>r.json());
      if (type === 'analyse') return normalizeAnalysisResponse(raw);
      return normalizeReviewResponse(raw);
    }
    const content = await this.getFileContent(repoFullName, filePath);
    if (type === 'analyse') return normalizeAnalysisResponse(await api.post('/api/analysis', { code: content, language, filePath }));
    return normalizeReviewResponse(await api.post('/api/review', { code: content, language, filePath }));
  },

  async getPullRequests(repoFullName) {
    const data = await api.get(`/api/github/prs?repo=${encodeURIComponent(repoFullName)}`);
    return data.prs || [];
  },

  async startGitHubLogin(returnTo = '/workspace') {
    const data = await api.get(`/api/v1/auth/github/start?returnTo=${encodeURIComponent(returnTo)}`);
    if (data?.url) window.location.href = data.url;
    return data;
  },

  async startGitHubInstall(returnTo = '/workspace') {
    const data = await api.get(`/api/v1/auth/github/install/start?returnTo=${encodeURIComponent(returnTo)}`);
    if (data?.url) window.location.href = data.url;
    return data;
  },

  connectGitHub() {
    return this.startGitHubLogin(window.location.pathname + window.location.search);
  },

  async indexRepository(repoFullNameOrId) {
    if (String(repoFullNameOrId).includes('/')) return api.post('/api/repository/index', { repo: repoFullNameOrId });
    return api.post(`/api/v1/repositories/${encodeURIComponent(repoFullNameOrId)}/index`, {});
  },

  async getRepositoryStatus(repoFullNameOrId) {
    if (String(repoFullNameOrId).includes('/')) return api.get(`/api/repository/status?repo=${encodeURIComponent(repoFullNameOrId)}`);
    const data = await api.get(`/api/v1/repositories/${encodeURIComponent(repoFullNameOrId)}/snapshots/latest`);
    const snap = data?.snapshot;
    return snap ? { indexed: true, repoId: repoFullNameOrId, ...snap } : { indexed: false };
  },

  async ensureRepositoryIndexed(repoFullName, { force = false } = {}) {
    if (!repoFullName) return null;
    if (!force) {
      try {
        const status = await this.getRepositoryStatus(repoFullName);
        if (status?.indexed) return status;
      } catch { /* fall through */ }
    }
    if (indexingRequests.has(repoFullName)) return indexingRequests.get(repoFullName);
    const request = this.indexRepository(repoFullName).finally(() => { indexingRequests.delete(repoFullName); });
    indexingRequests.set(repoFullName, request);
    return request;
  },

  async searchRepository(repoFullNameOrId, query, searchTypes = ['file', 'symbol', 'text']) {
    if (String(repoFullNameOrId).includes('/')) return api.post('/api/repository/search', { repo: repoFullNameOrId, query, searchTypes });
    return api.post(`/api/v1/repositories/${encodeURIComponent(repoFullNameOrId)}/search`, { query, searchTypes });
  },

  async runSecurityScan(repoFullName, code, filePath) {
    if (repoFullName && !String(repoFullName).includes('/')) return api.post('/api/v1/analysis/security', { repositoryId: repoFullName, code, filePath });
    return api.post('/api/analysis/security', { repo: repoFullName, code, filePath });
  },

  async runBatchStaticSecurityScan(repoFullName, files) {
    return api.post('/api/analysis/security/batch', { repo: repoFullName, files });
  },

  async runPerformanceScan(code, filePath) {
    return api.post('/api/analysis/performance', { code, filePath });
  },

  async getArchitecture(repoFullNameOrId) {
    if (String(repoFullNameOrId).includes('/')) return api.post('/api/analysis/architecture', { repo: repoFullNameOrId });
    return api.post('/api/v1/analysis/architecture', { repositoryId: repoFullNameOrId });
  },

  async getHealthScorecard(repoFullNameOrId) {
    if (String(repoFullNameOrId).includes('/')) return api.post('/api/analysis/health', { repo: repoFullNameOrId });
    return api.get(`/api/v1/analysis/health/${encodeURIComponent(repoFullNameOrId)}`);
  },

  async getImprovementPlan(repoFullName) {
    return api.post('/api/analysis/improve-plan', { repo: repoFullName });
  },

  async generatePatch(filePath, originalCode, issueDescription, requestedFix, repositoryId = null) {
    if (repositoryId && !String(repositoryId).includes('/')) {
      return api.post('/api/v1/fixes/generate', { repositoryId, filePath, originalCode, issueDescription, requestedFix });
    }
    return api.post('/api/fixes/generate', { filePath, originalCode, issueDescription, requestedFix });
  },

  async validatePatch(code, filePath) {
    return api.post('/api/fixes/validate', { code, filePath });
  },

  getReportDownloadUrl(repoFullName, format = 'markdown') {
    return `${API_BASE_URL}/api/reporting/export?repo=${encodeURIComponent(repoFullName)}&format=${format}`;
  },
};
