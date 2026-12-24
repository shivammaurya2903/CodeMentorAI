// @vitest-environment jsdom
import React from 'react';
import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DiffViewer } from './DiffViewer';

describe('DiffViewer verification honesty', () => {
  test('shows failed verification instead of a green success indicator', () => {
    render(
      <DiffViewer
        changeRequest={{
          filePath: 'src/a.js',
          proposedCode: 'const a = 2;',
          diff: '--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
          reason: 'fix',
          risk: 'Low',
          verificationStatus: 'Validation failed: Syntax error: Unexpected token',
          validation: { valid: false, status: 'FAILED', message: 'Syntax error' },
        }}
        onClose={() => {}}
      />
    );
    expect(screen.getByText(/Validation failed/i)).toBeTruthy();
    expect(screen.getAllByText(/Syntax error/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Verification: .*passed/i)).toBeNull();
  });

  test('labels syntax-only validation as not fully verified', () => {
    render(
      <DiffViewer
        changeRequest={{
          filePath: 'src/a.js',
          proposedCode: 'const a = 2;',
          diff: '--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
          reason: 'fix',
          risk: 'Medium',
          verificationStatus: 'Static syntax check passed; lint/tests not run',
          validation: { valid: true, status: 'PASSED', message: 'Syntax validation passed' },
          verification: { state: 'syntax_validated', fullyVerified: false },
        }}
        onClose={() => {}}
      />
    );
    expect(screen.getByText(/Static syntax check passed/i)).toBeTruthy();
    expect(screen.getByText(/A syntax check alone is not a fully verified fix/i)).toBeTruthy();
  });

  test('unchanged patches are marked as not applied', () => {
    const onApply = vi.fn();
    render(
      <DiffViewer
        changeRequest={{
          filePath: 'src/a.js',
          proposedCode: 'const a = 1;',
          diff: '',
          changed: false,
          reason: 'fix',
          risk: 'Low',
          verificationStatus: 'Not applied — proposed code is unchanged',
          verification: { status: 'failed' },
        }}
        onApply={onApply}
        onClose={() => {}}
      />
    );
    expect(screen.getByText(/Not applied — proposed code is unchanged/i)).toBeTruthy();
    const applyButton = screen.getByText(/Copy into preview/i).closest('button');
    expect(applyButton.disabled).toBe(true);
  });
});
