const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { runStaticSecurityScan, STATIC_SECURITY_RULES } = require('../services/analysis/securityAnalyzer');
const { runStaticPerformanceScan } = require('../services/analysis/performanceAnalyzer');
const { validatePatchSyntax } = require('../services/fixes/patchValidator');
const { createChangeRequest, generateUnifiedDiff } = require('../services/fixes/patchGenerator');
const { RepositoryIndexer } = require('../services/repository/repositoryIndexer');
const { searchRepository } = require('../services/repository/repositorySearch');
const { normalizeRepoFilePath, classifyRisk, summarizeVerification } = require('../services/fixes/verificationService');
const { resolveCandidatePath, runNodeSyntaxCheck, SAFE_CANDIDATE_NAMES } = require('../services/fixes/sandboxRunner');
const { shouldIgnorePath, normalizeTreePath } = require('../services/intelligence/repositoryService');
const { extractSymbolsWithParser, extractDependenciesWithParser, detectLanguage, analyzeConfigFiles } = require('../services/intelligence/codeAnalysis');
const { buildArchitectureGraph, analyzeImpact, detectCycles } = require('../services/intelligence/architectureGraph');
const {
  sanitizeReviewResponse,
  sanitizeSecurityResponse,
  sanitizePatchResponse,
  sanitizeChatResponse,
  sanitizePrReviewResponse,
  STATES,
} = require('../services/ai/responseValidator');
const scannerTools = require('../services/security/scannerTools');

const EVAL_WORD = ['ev', 'al'].join('');
const SECRET_ASSIGNMENT_NAME = ['api', 'key'].join('_');
const SECRET_VALUE = ['super', 'secret', 'value', '123456'].join('-');

describe('Security analyzer hardening', () => {
  test('does not depend on shared regex lastIndex and reports repeated matches', () => {
    const code = `${EVAL_WORD}(a); ${EVAL_WORD}(b);\nconst x = 1;\n`;
    const first = runStaticSecurityScan(code, 'src/a.js');
    const second = runStaticSecurityScan(code, 'src/a.js');
    expect(second).toEqual(first);
    const evalFindings = first.filter((f) => f.ruleId === 'SEC_EVAL');
    expect(evalFindings).toHaveLength(2);
    expect(evalFindings.map((f) => f.column)).toEqual([1, 10]);
    expect(evalFindings.every((f) => f.line === 1)).toBe(true);
  });

  test('does not flag benign long identifiers as secrets', () => {
    const longIdentifier = `const hash = "${'A'.repeat(88)}";`;
    const findings = runStaticSecurityScan(longIdentifier, 'src/a.js');
    expect(findings.some((f) => String(f.category) === 'secret' || String(f.ruleId).startsWith('SECRET_'))).toBe(false);
  });

  test('redacts secret evidence and assigns confidence, CWE and OWASP', () => {
    const code = `const ${SECRET_ASSIGNMENT_NAME} = "${SECRET_VALUE}";\n`;
    const findings = runStaticSecurityScan(code, 'src/config.js');
    const secret = findings.find((f) => String(f.ruleId).startsWith('SECRET_'));
    expect(secret).toBeTruthy();
    expect(secret.evidence).not.toContain(SECRET_VALUE);
    expect(secret.confidence).toBe('high');
    expect(secret.cwe).toBe('CWE-798');
    expect(STATIC_SECURITY_RULES.every((rule) => rule.id && rule.confidence && rule.cwe && rule.owasp)).toBe(true);
  });

  test('accuracy rules for innerHTML and SQL interpolation report line and rule IDs', () => {
    const code = [
      'function render(el, input) {',
      '  el.innerHTML = input;',
      '  db.query(`SELECT * FROM users WHERE id = ${input}`);',
      '}',
    ].join('\n');
    const findings = runStaticSecurityScan(code, 'src/logic.js');
    expect(findings.find((f) => f.ruleId === 'SEC_INNER_HTML' && f.line === 2)).toBeTruthy();
    expect(findings.find((f) => f.ruleId === 'SEC_SQL_INJECTION' && f.line === 3)).toBeTruthy();
  });
});

describe('Performance analyzer hardening', () => {
  test('AST nested loop detection is accurate and avoids sequential-loop false positives', () => {
    const nested = 'function f(a, b) {\n  for (let i = 0; i < a.length; i++) {\n    for (let j = 0; j < b.length; j++) {\n      work(a[i], b[j]);\n    }\n  }\n}\n';
    const sequential = 'function g(a) {\n  for (let i = 0; i < a.length; i++) { work(a[i]); }\n  for (let j = 0; j < a.length; j++) { work(a[j]); }\n}\n';
    const nestedFindings = runStaticPerformanceScan(nested, 'src/nested.js');
    const sequentialFindings = runStaticPerformanceScan(sequential, 'src/seq.js');
    expect(nestedFindings.filter((f) => f.ruleId === 'PERF_NESTED_LOOP')).toHaveLength(1);
    expect(nestedFindings.find((f) => f.ruleId === 'PERF_NESTED_LOOP').measured).toBe(false);
    expect(nestedFindings.find((f) => f.ruleId === 'PERF_NESTED_LOOP').analysisMethod).toBe('ast');
    expect(sequentialFindings.filter((f) => f.ruleId === 'PERF_NESTED_LOOP')).toHaveLength(0);
  });

  test('detects sync fs calls and sequential awaits in loops via AST', () => {
    const code = 'const fs = require("fs");\nasync function load(items) {\n  const data = fs.readFileSync("x.json");\n  for (const item of items) {\n    await fetchItem(item);\n  }\n  return data;\n}\n';
    const findings = runStaticPerformanceScan(code, 'src/load.js');
    expect(findings.some((f) => f.ruleId === 'PERF_SYNC_FS' && f.analysisMethod === 'ast')).toBe(true);
    expect(findings.some((f) => f.ruleId === 'PERF_AWAIT_IN_LOOP' && f.line === 4)).toBe(true);
    expect(findings.every((f) => f.measured === false)).toBe(true);
  });

  test('text fallback is labelled and does not claim AST analysis', () => {
    const code = 'const data = fs.readFileSync("x.json");\n';
    const findings = runStaticPerformanceScan(code, 'scripts/load.py');
    expect(findings).toHaveLength(1);
    expect(findings[0].analysisMethod).toBe('text');
    expect(findings[0].confidence).toBe('high');
  });
});

describe('Patch validation and diff generation', () => {
  test('supports ESM and JSX but rejects unsupported formats honestly', () => {
    const esm = 'import x from "./x.js";\nexport const y = x + 1;\n';
    expect(validatePatchSyntax(esm, 'src/a.mjs')).toMatchObject({ valid: true, status: 'PASSED', supported: true });
    const jsx = 'export function App() { return <div className="x">{1 + 1}</div>; }\n';
    expect(validatePatchSyntax(jsx, 'src/App.jsx')).toMatchObject({ valid: true, status: 'PASSED', supported: true });
    const ts = 'const x: number = 1;\n';
    expect(validatePatchSyntax(ts, 'src/a.ts')).toMatchObject({ valid: false, status: 'UNSUPPORTED', supported: false });
    const py = 'def x():\n  return 1\n';
    expect(validatePatchSyntax(py, 'app.py')).toMatchObject({ valid: false, status: 'UNSUPPORTED', supported: false });
    expect(validatePatchSyntax('{bad json', 'x.json')).toMatchObject({ valid: false, status: 'FAILED' });
    expect(validatePatchSyntax('const a = ;', 'a.js').message).toContain('Syntax error');
  });

  test('unified diff contains hunks and unchanged proposals are marked failed', () => {
    const original = ['line1', 'line2', 'line3', 'line4', 'line5'].join('\n');
    const proposed = ['line1', 'line2 changed', 'line3', 'line4', 'line5 added'].join('\n');
    const diff = generateUnifiedDiff(original, proposed, 'src/a.js');
    expect(diff).toContain('--- a/src/a.js');
    expect(diff).toContain('+++ b/src/a.js');
    expect(diff).toMatch(/@@ -\d+,\d+ \+\d+,\d+ @@/);
    expect(diff).toContain('-line2');
    expect(diff).toContain('+line2 changed');
    const changed = createChangeRequest({ filePath: 'src/a.js', originalCode: original, proposedCode: proposed, reason: 'fix' });
    expect(changed.changed).toBe(true);
    expect(changed.diff).toContain('@@');
    const unchanged = createChangeRequest({ filePath: 'src/a.js', originalCode: original, proposedCode: original, reason: 'fix' });
    expect(unchanged.changed).toBe(false);
    expect(unchanged.diff).toBe('');
    expect(unchanged.verification.status).toBe('failed');
  });
});

describe('Legacy repository indexer path and search safety', () => {
  test('handles prototype-polluting path segments safely', () => {
    const indexer = new RepositoryIndexer();
    const index = indexer.indexRepository('owner/repo', [
      { path: '__proto__/polluted.js', content: 'export function a() {}' },
      { path: 'constructor/proto.js', content: 'const x = 1;' },
      { path: 'prototype/nested.js', content: 'const y = 2;' },
      { path: '../escape.js', content: 'bad' },
    ]);
    expect(Object.prototype.polluted).toBeUndefined();
    expect({}.toString).toBe(Object.prototype.toString);
    expect(index.fileMap.has('../escape.js')).toBe(false);
    expect(index.totalFiles).toBe(3);
    const serialized = JSON.stringify(index.directoryTree);
    expect(serialized).toContain('[__proto__]');
    expect(index.directoryTree.__proto__).toBeUndefined();
  });

  test('whitespace-only search returns no results and result limits are clamped', () => {
    const indexer = new RepositoryIndexer();
    const index = indexer.indexRepository('owner/repo', [
      { path: 'src/a.js', content: 'function alpha() { return "needle"; }' },
      { path: 'src/b.js', content: 'function beta() { return "needle"; }' },
    ]);
    expect(searchRepository(index, '   ').results).toEqual([]);
    expect(searchRepository(index, '').total).toBe(0);
    const results = searchRepository(index, 'needle', { maxResults: 99999 });
    expect(results.results.length).toBeLessThanOrEqual(100);
    expect(searchRepository(index, 'needle', { maxResults: -5 }).results.length).toBeLessThanOrEqual(20);
  });

  test('indexing path policy allows workflow config and blocks .git internals', () => {
    expect(shouldIgnorePath('.github/workflows/ci.yml')).toBe(false);
    expect(shouldIgnorePath('.git/config')).toBe(true);
    expect(shouldIgnorePath('node_modules/x/index.js')).toBe(true);
    expect(normalizeTreePath('../etc/passwd')).toBeNull();
    expect(normalizeTreePath('/abs/file.js')).toBeNull();
    expect(normalizeTreePath('src/../server.js')).toBeNull();
    expect(normalizeTreePath('.github/workflows/ci.yml')).toBe('.github/workflows/ci.yml');
  });
});

describe('Code intelligence and architecture graph', () => {
  const routeFile = [
    'import { helper } from "./util";',
    'import express from "express";',
    'const router = express.Router();',
    'export function UserPanel() { return null; }',
    'router.post("/api/users", async (req, res) => {',
    '  const user = await mongoose.model("User", {});',
    '  res.json(user);',
    '});',
  ].join('\n');

  test('extracts AST symbols, routes, models and dependencies', () => {
    const { symbols, parser } = extractSymbolsWithParser(routeFile, 'src/routes/users.js');
    expect(parser).toBe('acorn');
    expect(symbols.some((s) => s.kind === 'function' && s.name === 'UserPanel')).toBe(true);
    const route = symbols.find((s) => s.kind === 'route');
    expect(route.metadata).toMatchObject({ method: 'POST', path: '/api/users' });
    const model = symbols.find((s) => s.kind === 'model');
    expect(model.name).toBe('User');
    const { edges } = extractDependenciesWithParser(routeFile, 'src/routes/users.js');
    expect(edges.some((e) => e.toPath === 'src/routes/util' && e.kind === 'import')).toBe(true);
    expect(edges.some((e) => e.toModule === 'express')).toBe(true);
  });

  test('detects cycles and transitive impact', () => {
    const files = [
      { path: 'src/a.js', language: 'javascript' },
      { path: 'src/b.js', language: 'javascript' },
      { path: 'src/c.js', language: 'javascript' },
      { path: 'tests/a.test.js', language: 'javascript', isTest: true },
    ];
    const edges = [
      { fromPath: 'src/a.js', toPath: 'src/b', kind: 'import' },
      { fromPath: 'src/b.js', toPath: 'src/a', kind: 'import' },
      { fromPath: 'src/c.js', toPath: 'src/b', kind: 'import' },
    ];
    const graph = buildArchitectureGraph({ files, symbols: [], edges });
    expect(graph.circularDependencies.length).toBeGreaterThanOrEqual(1);
    expect(graph.summary.edges).toBeGreaterThanOrEqual(3);
    const impact = analyzeImpact({ filePath: 'src/a.js', edges, files, symbols: [], tests: ['tests/a.test.js'] });
    expect(impact.directDependents).toContain('src/b.js');
    expect(impact.transitiveDependents).toContain('src/c.js');
    expect(impact.relatedTests).toContain('tests/a.test.js');
    expect(detectCycles(new Map([['a', new Set(['b'])], ['b', new Set(['a'])]])).length).toBe(1);
  });

  test('config analysis and language detection cover hidden workflow files', () => {
    expect(detectLanguage('.github/workflows/ci.yml')).toBe('yaml');
    expect(detectLanguage('prisma/schema.prisma')).toBe('prisma');
    const configs = analyzeConfigFiles([
      { path: '.github/workflows/ci.yml' },
      { path: 'backend/prisma/schema.prisma' },
      { path: 'Dockerfile' },
      { path: 'frontend/package.json' },
    ]);
    expect(configs.map((c) => c.type)).toEqual(expect.arrayContaining(['ci_workflow', 'prisma_schema', 'docker', 'package_manifest']));
  });
});

describe('AI response validation states', () => {
  test('review drops unverified line numbers and marks partial state', () => {
    const code = 'const x = 1;\nconst y = 2;\n';
    const out = sanitizeReviewResponse({
      score: 92,
      summary: 'ok',
      issues: [
        { type: 'security', severity: 'high', line: 99, description: 'Fake line', fix: 'fix' },
        { type: 'testing', severity: 'low', line: 2, description: 'Valid line', fix: 'test' },
      ],
    }, code);
    expect(out.score).toBe(92);
    expect(out.issues[0].line).toBeNull();
    expect(out.issues[0].lineVerified).toBe(false);
    expect(out.issues[1].line).toBe(2);
    expect(out.issues[1].lineVerified).toBe(true);
    expect(out.state).toBe(STATES.PARTIAL);
    expect(out.issues[0].id).toMatch(/^[a-f0-9]{16}$/);
  });

  test('malformed review never fabricates score or completed state', () => {
    const out = sanitizeReviewResponse({ issues: 'not-an-array' }, 'const x = 1;');
    expect(out.score).toBeNull();
    expect(out.scores.correctness).toBeNull();
    expect(out.state).toBe(STATES.FAILED);
    expect(out.issues).toEqual([]);
  });

  test('security findings with out-of-range lines are not accepted as verified', () => {
    const out = sanitizeSecurityResponse({
      summary: 'scan',
      findings: [{ title: 'Bad', severity: 'high', line: 500, file: 'a.js', evidence: 'x' }],
    }, 'const x = 1;');
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0].line).toBeNull();
    expect(out.state).toBe(STATES.PARTIAL);
    const failed = sanitizeSecurityResponse({ summary: 'x' }, 'const x=1;');
    expect(failed.state).toBe(STATES.FAILED);
    expect(failed.findings).toEqual([]);
  });

  test('patch responses reject unchanged, missing and path-mismatched patches', () => {
    expect(sanitizePatchResponse({ proposedCode: 'const a = 1;' }, 'const a = 1;', 'a.js')).toMatchObject({ status: 'unavailable', state: 'failed', reasonCode: 'UNCHANGED_CODE' });
    expect(sanitizePatchResponse({ reason: 'x' }, 'const a = 1;', 'a.js')).toMatchObject({ status: 'unavailable', reasonCode: 'MISSING_PROPOSED_CODE' });
    expect(sanitizePatchResponse({ proposedCode: 'const a = 2;', filePath: 'other.js' }, 'const a = 1;', 'a.js')).toMatchObject({ status: 'unavailable', reasonCode: 'PATCH_PATH_MISMATCH' });
    const ok = sanitizePatchResponse({ proposedCode: 'const a = 2;', filePath: 'a.js', reason: 'fix', risk: 'low' }, 'const a = 1;', 'a.js');
    expect(ok).toMatchObject({ status: 'ok', state: 'completed', validationStatus: 'NOT_VALIDATED' });
  });

  test('chat and PR review sanitizers expose explicit states', () => {
    expect(sanitizeChatResponse({ reply: '' }).state).toBe(STATES.PARTIAL);
    expect(sanitizeChatResponse(null).state).toBe(STATES.FAILED);
    const pr = sanitizePrReviewResponse({
      summary: 'review',
      comments: [
        { filePath: 'src/a.js', line: 3, severity: 'suggestion', body: 'change this' },
        { filePath: 'unknown.js', line: 1, severity: 'info', body: 'outside diff' },
      ],
    }, [{ filePath: 'src/a.js' }]);
    expect(pr.comments).toHaveLength(1);
    expect(pr.comments[0].filePath).toBe('src/a.js');
    expect(pr.state).toBe(STATES.PARTIAL);
  });
});

describe('Verified fix engine helpers', () => {
  test('file path validation rejects traversal and absolute paths', () => {
    expect(normalizeRepoFilePath('src/app.js')).toMatchObject({ valid: true, path: 'src/app.js' });
    expect(normalizeRepoFilePath('../package.json').valid).toBe(false);
    expect(normalizeRepoFilePath('/etc/passwd').valid).toBe(false);
    expect(normalizeRepoFilePath('C:\\Windows\\win.ini').valid).toBe(false);
    expect(normalizeRepoFilePath('src\\app.js').valid).toBe(false);
    expect(normalizeRepoFilePath('src//app.js').valid).toBe(false);
    expect(normalizeRepoFilePath('src/app.js\0.txt').valid).toBe(false);
  });

  test('verification summary never marks syntax-only checks as fully verified', () => {
    const summary = summarizeVerification([
      { checkType: 'PATH_VALIDATION', status: 'PASSED' },
      { checkType: 'SYNTAX', status: 'PASSED' },
      { checkType: 'UNIT_TEST', status: 'NOT_RUN' },
    ]);
    expect(summary.state).toBe('syntax_validated');
    expect(summary.fullyVerified).toBe(false);
    const failed = summarizeVerification([{ checkType: 'SYNTAX', status: 'FAILED' }]);
    expect(failed.state).toBe('failed');
    const tested = summarizeVerification([{ checkType: 'SYNTAX', status: 'PASSED' }, { checkType: 'UNIT_TEST', status: 'PASSED' }]);
    expect(tested.state).toBe('tests_passed');
    expect(tested.fullyVerified).toBe(true);
  });

  test('risk classification escalates for sensitive paths and failed checks', () => {
    const risk = classifyRisk(
      { filePath: '.env', risk: 'low', diff: '+x\n-y', finding: { severity: 'high' } },
      [{ checkType: 'SYNTAX', status: 'FAILED' }]
    );
    expect(risk.level).toBe('high');
    expect(risk.reasons.join(' ')).toContain('security-sensitive');
  });

  test('sandbox candidate path containment and isolated node syntax check', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-test-'));
    try {
      expect(SAFE_CANDIDATE_NAMES.get('js')).toBe('candidate.js');
      expect(resolveCandidatePath(dir, 'candidate.js')).toBe(path.resolve(dir, 'candidate.js'));
      expect(() => resolveCandidatePath(dir, '../evil.js')).toThrow();
      expect(() => resolveCandidatePath(dir, 'other.js')).toThrow();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
    const good = await runNodeSyntaxCheck('const a = 1;', 'src/a.js');
    expect(good.status).toBe('PASSED');
    expect(good.metadata.isolated).toBe(true);
    const bad = await runNodeSyntaxCheck('const a = ;', 'src/a.js');
    expect(bad.status).toBe('FAILED');
    const unsupported = await runNodeSyntaxCheck('const a = 1;', 'src/a.jsx');
    expect(unsupported.status).toBe('UNSUPPORTED');
  });
});

describe('External scanner tool adapters', () => {
  test('disabled tools report explicit disabled state without fabricating results', async () => {
    scannerTools.clearAvailabilityCache();
    const statuses = await scannerTools.getToolStatuses();
    expect(statuses.enabled).toBe(false);
    expect(statuses.tools.semgrep.status).toBe('disabled');
    expect(statuses.tools.gitleaks.reason).toBe('SECURITY_SCANNERS_DISABLED');
    const run = await scannerTools.runScannerTool('semgrep', 'repo1');
    expect(run.status).toBe('disabled');
    expect(run.findings).toEqual([]);
  });

  test('workspace path resolution rejects traversal and invalid ids', () => {
    expect(scannerTools.resolveWorkspaceDir('../etc').ok).toBe(false);
    expect(scannerTools.resolveWorkspaceDir('safe-repo_1').reason).toBe('SCANNER_WORKSPACE_NOT_CONFIGURED');
  });

  test('normalizes semgrep and gitleaks findings without leaking secrets', () => {
    const semgrep = scannerTools.normalizeToolFinding('semgrep', {
      check_id: 'javascript.lang.security.audit.dynamic-code',
      path: 'src/a.js',
      start: { line: 4 },
      end: { line: 4 },
      extra: { message: 'dynamic code use', severity: 'ERROR', lines: `${EVAL_WORD}(x)`, metadata: { cwe: ['CWE-95'], owasp: ['A03:Injection'] } },
    });
    expect(semgrep).toMatchObject({ ruleId: 'SEMGREP_javascript.lang.security.audit.dynamic-code', severity: 'error', cwe: 'CWE-95', line: 4 });
    const gitleaks = scannerTools.normalizeToolFinding('gitleaks', {
      RuleID: 'generic-api-key',
      File: '.env',
      StartLine: 2,
      Secret: SECRET_VALUE,
    });
    expect(gitleaks.evidence).toBe('[REDACTED:SECRET_SCANNER_FINDING]');
    expect(gitleaks.evidence).not.toContain(SECRET_VALUE);
  });
});
