import { describe, it, expect } from 'vitest';
import { getLanguageFromPath } from './language';

describe('getLanguageFromPath', () => {
  it.each([
    ['src/main.js', 'javascript'],
    ['src/App.jsx', 'javascript'],
    ['src/types.ts', 'typescript'],
    ['src/App.tsx', 'typescript'],
    ['backend/server.py', 'python'],
    ['cmd/main.go', 'go'],
    ['src/lib.rs', 'rust'],
    ['Dockerfile', 'docker'],
    ['Makefile', 'makefile'],
    ['config/app.yml', 'yaml'],
    ['styles/main.scss', 'scss'],
  ])('maps %s to %s', (filePath, expected) => {
    expect(getLanguageFromPath(filePath)).toBe(expected);
  });

  it('falls back to javascript for unknown or missing extensions', () => {
    expect(getLanguageFromPath('README')).toBe('javascript');
    expect(getLanguageFromPath('data.unknown')).toBe('javascript');
    expect(getLanguageFromPath()).toBe('javascript');
  });
});
