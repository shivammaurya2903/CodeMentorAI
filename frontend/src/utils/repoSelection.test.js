import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  normalizeRepo,
  getSelectedRepo,
  setSelectedRepo,
  getRepoFromSearch,
  withRepo,
} from './repoSelection';

function createStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe('repoSelection', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes repo names', () => {
    expect(normalizeRepo('  owner/repo  ')).toBe('owner/repo');
    expect(normalizeRepo('   ')).toBeNull();
    expect(normalizeRepo(null)).toBeNull();
    expect(normalizeRepo(42)).toBeNull();
  });

  it('stores and reads the selected repository', () => {
    expect(getSelectedRepo()).toBeNull();
    setSelectedRepo('  owner/repo  ');
    expect(getSelectedRepo()).toBe('owner/repo');
  });

  it('clears the selected repository when given an empty value', () => {
    setSelectedRepo('owner/repo');
    setSelectedRepo(null);
    expect(getSelectedRepo()).toBeNull();
  });

  it('prefers the URL repo over the stored repo', () => {
    setSelectedRepo('stored/repo');
    const searchParams = { get: (key) => (key === 'repo' ? 'url/repo' : null) };
    expect(getRepoFromSearch(searchParams)).toBe('url/repo');
  });

  it('falls back to the stored repo when the URL has none', () => {
    setSelectedRepo('stored/repo');
    const searchParams = { get: () => null };
    expect(getRepoFromSearch(searchParams)).toBe('stored/repo');
  });

  it('appends an encoded repo query parameter', () => {
    expect(withRepo('/workspace', 'owner/repo')).toBe('/workspace?repo=owner%2Frepo');
    expect(withRepo('/workspace?tab=code', 'owner/repo')).toBe(
      '/workspace?tab=code&repo=owner%2Frepo'
    );
    expect(withRepo('/workspace', null)).toBe('/workspace');
  });
});
