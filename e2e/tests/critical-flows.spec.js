const { test, expect } = require('@playwright/test');

const AUTH_USER = {
  authenticated: true,
  user: { id: 'u1', login: 'dev', name: 'Dev User', avatarUrl: '' },
};

const REPOSITORY = {
  id: 'repo1',
  fullName: 'octo/demo',
  name: 'demo',
  owner: 'octo',
  private: true,
  defaultBranch: 'main',
  language: 'JavaScript',
  role: 'MANAGER',
  latestSnapshot: { id: 'snap1', commitSha: 'abcdef1234567890', status: 'COMPLETED', indexedAt: new Date().toISOString() },
};

async function mockUnauthenticated(page) {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: { authenticated: false, user: null } } }));
  await page.route('**/api/github/status', (route) => route.fulfill({ json: { connected: false, hasToken: false } }));
  await page.route('**/api/v1/auth/csrf', (route) => route.fulfill({ json: { success: true, data: { csrfToken: null, authenticated: false } } }));
}

async function mockAuthenticated(page, extra = {}) {
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { success: true, data: AUTH_USER } }));
  await page.route('**/api/v1/auth/csrf', (route) => route.fulfill({ json: { success: true, data: { csrfToken: 'csrf-test' } } }));
  await page.route('**/api/v1/repositories', (route) => route.fulfill({ json: { success: true, data: { repositories: [REPOSITORY] } } }));
  await page.route('**/api/v1/analytics/overview**', (route) => route.fulfill({
    json: {
      success: true,
      data: {
        overview: {
          accessibleRepositories: 1,
          snapshots: { total: 1, truncated: 0, byStatus: { COMPLETED: 1 } },
          findings: { total: 2, bySeverity: { high: 1, low: 1 }, byStatus: { OPEN: 2 }, byVerification: {} },
          scanRuns: { total: 1, byStatus: { COMPLETED: 1 }, byType: { SECURITY: 1 } },
          patchProposals: { total: 1, byStatus: { PROPOSED: 1 } },
          aiUsage: { requests: 2, inputTokens: 100, outputTokens: 50, estimatedCost: 0, costNote: 'No pricing table configured.' },
          window: { from: new Date().toISOString(), to: new Date().toISOString() },
        },
      },
    },
  }));
  if (extra.beforeNav) await extra.beforeNav(page);
}

test('unauthenticated overview shows landing and all 13 navigation areas', async ({ page }) => {
  await mockUnauthenticated(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Understand, secure and improve your repositories/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Sign in with GitHub/i }).first()).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });
  await expect(nav.getByRole('link')).toHaveCount(13);
  await expect(nav.getByText('Security Center')).toBeVisible();
  await expect(nav.getByText('Fix & Verification Center')).toBeVisible();
});

test('repository workbench lists repositories, files and snapshot coverage', async ({ page }) => {
  await mockAuthenticated(page, {
    beforeNav: async (p) => {
      await p.route('**/api/v1/repositories/repo1/tree**', (route) => route.fulfill({
        json: { success: true, data: { commitSha: 'abcdef1234567890', ref: 'main', truncated: false, files: [{ path: 'src/app.js', sha: 's1', size: 42 }] } },
      }));
      await p.route('**/api/v1/repositories/repo1/file**', (route) => route.fulfill({
        json: { success: true, data: { path: 'src/app.js', content: 'export const answer = 42;\n', ref: 'main' } },
      }));
    },
  });
  await page.goto('/workspace');
  await expect(page.getByRole('heading', { name: 'octo/demo', exact: true })).toBeVisible();
  await expect(page.getByText(/processed 1?\/?/i)).toBeVisible();
  await page.getByText('src', { exact: true }).click();
  await expect(page.getByText('app.js', { exact: true })).toBeVisible();
  await page.getByText('app.js', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'AI review', exact: true })).toBeVisible();
  await expect(page.locator('.monaco-editor').first()).toContainText('answer', { timeout: 20000 });
});

test('AI review page renders partial state without fabricated score or line', async ({ page }) => {
  await mockAuthenticated(page);
  await page.route('**/api/v1/analysis/review', (route) => route.fulfill({
    json: {
      success: true,
      data: {
        state: 'partial',
        status: 'ok',
        score: null,
        scores: { correctness: null },
        summary: 'Partial review summary.',
        issues: [{ id: 'i1', type: 'security', severity: 'high', line: null, lineVerified: false, description: 'Potential issue on unverified line', confidence: 'low', validationStatus: 'NOT_VALIDATED' }],
        improvements: [],
        validation: { schema: 'review.v1', valid: false, errors: ['1 unverified line number(s) removed'], invalidLineNumbers: 1, droppedIssues: 0 },
        meta: { provider: 'groq', model: 'test-model', policyVersion: 1 },
      },
    },
  }));
  await page.goto('/review');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await expect(page.getByText('state: partial')).toBeVisible();
  await expect(page.getByText(/Overall score:/)).toContainText('not returned');
  await expect(page.getByText(/line not verified/)).toBeVisible();
  await expect(page.getByText('Potential issue on unverified line')).toBeVisible();
  await expect(page.getByText(/unverified line number\(s\) removed/)).toBeVisible();
});

test('security center exposes partial scan assurance and finding lifecycle action', async ({ page }) => {
  let patchBody = null;
  await mockAuthenticated(page, {
    beforeNav: async (p) => {
      await p.route('**/api/v1/security/summary/repo1', (route) => route.fulfill({
        json: {
          success: true,
          data: {
            classification: 'partial_scan',
            reason: 'Coverage is partial: scan used bounded redacted excerpts.',
            assurance: 'No scan result should be interpreted as proof that the repository is secure.',
            secureClaim: false,
            latestScan: { id: 'scan1', status: 'COMPLETED', createdAt: new Date().toISOString(), coverage: { filesAvailable: 5, filesScanned: 5, excerptOnly: true, truncated: false } },
            counts: { total: 1, bySeverity: { high: 1 }, byStatus: { OPEN: 1 }, byLifecycle: { new: 1 }, byCategory: { security: 1 } },
          },
        },
      }));
      await p.route('**/api/v1/security/tools**', (route) => route.fulfill({
        json: { success: true, data: { enabled: false, tools: { semgrep: { tool: 'semgrep', label: 'Semgrep', status: 'disabled', reason: 'SECURITY_SCANNERS_DISABLED' } } } },
      }));
      await p.route('**/api/v1/security/findings**', async (route) => {
        if (route.request().method() === 'GET' && /findings\/f1/.test(route.request().url())) {
          return route.fulfill({
            json: {
              success: true,
              data: {
                finding: {
                  id: 'f1', findingKey: 'k1', repositoryId: 'repo1', severity: 'high', category: 'security', title: 'Potential XSS via innerHTML',
                  filePath: 'src/app.js', startLine: 3, lifecycleStatus: 'new', status: 'OPEN', verificationStatus: 'NOT_VALIDATED',
                  confidence: 'medium', evidence: 'el.innerHTML = input;', impact: 'XSS', recommendation: 'Use textContent',
                  provenance: { analyzer: 'static-security', source: 'static', excerptOnly: true },
                },
                evidence: [], history: [], patches: [],
              },
            },
          });
        }
        if (route.request().method() === 'PATCH') {
          patchBody = JSON.parse(route.request().postData() || '{}');
          return route.fulfill({ json: { success: true, data: { finding: { id: 'f1' }, lifecycleStatus: 'confirmed' } } });
        }
        return route.fulfill({
          json: {
            success: true,
            data: {
              findings: [{ id: 'f1', findingKey: 'k1', severity: 'high', category: 'security', title: 'Potential XSS via innerHTML', filePath: 'src/app.js', startLine: 3, lifecycleStatus: 'new', status: 'OPEN', verificationStatus: 'NOT_VALIDATED', confidence: 'medium', cwe: 'CWE-79', owasp: 'A03:Injection' }],
              total: 1, counts: { bySeverity: { high: 1 }, byLifecycle: { new: 1 }, byCategory: { security: 1 } },
              deduplication: 'Findings are deduplicated per repository by a stable findingKey.',
            },
          },
        });
      });
    },
  });
  await page.goto('/security?repo=repo1');
  await expect(page.getByText('partial scan')).toBeVisible();
  await expect(page.getByText(/No scan result should be interpreted as proof/)).toBeVisible();
  await page.getByText('Potential XSS via innerHTML').click();
  await expect(page.getByText(/Provenance: analyzer static-security/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => patchBody).toEqual({ status: 'confirmed', note: '' });
  await expect(page.getByText(/Status changed to confirmed/)).toBeVisible();
});

test('fix center shows HONEST verification state and blocks pull request until approved and confirmed', async ({ page }) => {
  const proposalBase = {
    id: 'p1', repositoryId: 'repo1', snapshotId: 's1', filePath: 'src/app.js',
    diff: '--- a/src/app.js\n+++ b/src/app.js\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
    reason: 'Fix issue', risk: 'low', status: 'PROPOSED', createdAt: new Date().toISOString(),
    checks: [
      { id: 'c1', checkType: 'PATH_VALIDATION', status: 'PASSED', output: 'ok', createdAt: new Date().toISOString() },
      { id: 'c2', checkType: 'SYNTAX', status: 'PASSED', output: 'ok', createdAt: new Date().toISOString() },
      { id: 'c3', checkType: 'UNIT_TEST', status: 'NOT_RUN', output: 'runner not configured', createdAt: new Date().toISOString() },
    ],
    verification: {
      state: 'syntax_validated', syntax: 'PASSED', tests: 'NOT_RUN', failedChecks: [], fullyVerified: false,
      note: 'Syntax is validated; lint/tests were not run, so this is not a fully verified fix.',
    },
    executions: [],
  };
  let proposals = [proposalBase];
  await mockAuthenticated(page, {
    beforeNav: async (p) => {
      await p.route('**/api/v1/fixes/proposals**', async (route) => {
        if (route.request().method() === 'GET' && /proposals\/p1/.test(route.request().url())) {
          return route.fulfill({ json: { success: true, data: { proposal: proposals[0], verification: proposals[0].verification } } });
        }
        if (route.request().method() === 'POST') {
          const body = JSON.parse(route.request().postData() || '{}');
          proposals = [{ ...proposals[0], status: body.approve ? 'ACCEPTED' : 'REJECTED' }];
          return route.fulfill({ json: { success: true, data: { proposal: proposals[0], verification: proposals[0].verification } } });
        }
        return route.fulfill({ json: { success: true, data: { proposals, total: proposals.length } } });
      });
      await p.route('**/api/v1/security/findings**', (route) => route.fulfill({ json: { success: true, data: { findings: [], total: 0 } } }));
    },
  });
  await page.goto('/fixes?repo=repo1');
  await page.getByText('src/app.js').first().click();
  await expect(page.getByText(/not a fully verified fix/i).first()).toBeVisible();
  const prButton = page.getByRole('button', { name: 'Open pull request' });
  await expect(prButton).toBeDisabled();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Proposal approved/)).toBeVisible();
  await expect(prButton).toBeDisabled();
  await page.getByLabel(/I approve opening a pull request/).check();
  await expect(prButton).toBeEnabled();
});
