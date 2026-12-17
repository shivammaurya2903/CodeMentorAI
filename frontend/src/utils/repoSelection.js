const STORAGE_KEY = 'codementor_selected_repo';

export function normalizeRepo(repo) {
  return typeof repo === 'string' && repo.trim() ? repo.trim() : null;
}

export function getSelectedRepo() {
  try {
    return normalizeRepo(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function setSelectedRepo(repo) {
  const normalized = normalizeRepo(repo);
  try {
    if (normalized) {
      localStorage.setItem(STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // localStorage may be unavailable or full
  }
  return normalized;
}

export function getRepoFromSearch(searchParams) {
  return normalizeRepo(searchParams?.get?.('repo')) || getSelectedRepo();
}

export function withRepo(path, repo = getSelectedRepo()) {
  const normalized = normalizeRepo(repo);
  if (!normalized) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}repo=${encodeURIComponent(normalized)}`;
}
