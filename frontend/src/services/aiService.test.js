import { describe, expect, test } from 'vitest';
import { normalizeReviewResponse, normalizeAnalysisResponse, normalizeChatResponse } from './aiService';

describe('AI response normalization honesty', () => {
  test('does not turn a missing review score into zero', () => {
    const out = normalizeReviewResponse({ summary: 'No score returned', issues: [] });
    expect(out.score).toBeNull();
    expect(out.state).toBe('unknown');
  });

  test('preserves explicit AI states and validation metadata', () => {
    const out = normalizeReviewResponse({ state: 'partial', summary: 'Partial', issues: [], validation: { valid: false } });
    expect(out.state).toBe('partial');
    expect(out.validation.valid).toBe(false);
  });

  test('analysis response clearly marks unavailable state', () => {
    const out = normalizeAnalysisResponse({ state: 'unavailable' });
    expect(out.analysis).toBe('Analysis is unavailable.');
    expect(out.score).toBeNull();
  });

  test('chat normalization keeps cited files and improved code', () => {
    const out = normalizeChatResponse({ reply: 'Use a Map', cited_files: ['src/a.js'], improved_code: 'const m = new Map();' });
    expect(out.reply).toBe('Use a Map');
    expect(out.cited_files).toEqual(['src/a.js']);
    expect(out.improved_code).toBe('const m = new Map();');
  });
});
