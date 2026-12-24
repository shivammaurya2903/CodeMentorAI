/**
 * Performance Analyzer Service.
 *
 * Uses acorn AST analysis for JavaScript/JSX where possible so constructs such
 * as nested loops, sequential awaits and synchronous fs calls are detected from
 * real syntax rather than single-line regex guesses. Falls back to conservative
 * text rules (with explicit analysisMethod metadata) for unsupported languages.
 *
 * All findings are static estimates (measured: false). The analyzer never
 * claims to have benchmarked runtime performance.
 */

const acorn = require('acorn');
const walk = require('acorn-walk');

let acornJsx = null;
try {
  const jsx = require('acorn-jsx');
  acornJsx = typeof jsx === 'function' ? jsx() : jsx;
} catch {
  acornJsx = null;
}

const SYNC_FS_METHODS = new Set([
  'readFileSync',
  'writeFileSync',
  'appendFileSync',
  'existsSync',
  'readdirSync',
  'statSync',
  'lstatSync',
  'mkdirSync',
  'rmdirSync',
  'unlinkSync',
  'renameSync',
  'copyFileSync',
  'openSync',
  'readSync',
  'writeSync',
]);

const LOOP_TYPES = new Set(['ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement']);

const STATIC_PERFORMANCE_RULES = [
  {
    id: 'PERF_SYNC_FS',
    title: 'Synchronous File System Operation on Server',
    regex: /\bfs\.(?:readFileSync|writeFileSync|appendFileSync|existsSync|readdirSync|statSync|lstatSync|mkdirSync|rmdirSync|unlinkSync|renameSync|copyFileSync)\b/i,
    severity: 'medium',
    confidence: 'high',
    impact: 'Blocks the single-threaded event loop, delaying all concurrent requests.',
    fix: 'Use async fs.promises APIs or streams instead of synchronous calls.',
  },
  {
    id: 'PERF_UNBOUNDED_CACHE',
    title: 'In-Memory Cache Without TTL or Eviction',
    regex: /\b(?:const|let|var)\s+[A-Za-z0-9_$]*(?:cache|memo|caches)\s*=\s*new\s+(?:Map|Set)\s*\(\s*\)/i,
    severity: 'medium',
    confidence: 'medium',
    impact: 'Entries accumulate indefinitely and can cause memory growth or an out-of-memory crash.',
    fix: 'Use a bounded LRU cache with TTL/eviction or external caching (Redis) with expiry.',
  },
];

function detectLanguage(filePath = '') {
  const ext = String(filePath).split('.').pop().toLowerCase();
  if (['js', 'mjs', 'cjs'].includes(ext)) return 'javascript';
  if (ext === 'jsx') return 'jsx';
  return 'other';
}

function parseJs(content, filePath) {
  const language = detectLanguage(filePath);
  if (language === 'other') return { ast: null, reason: 'UNSUPPORTED_LANGUAGE' };
  const plugins = [];
  if (language === 'jsx') {
    if (!acornJsx) return { ast: null, reason: 'JSX_PARSER_UNAVAILABLE' };
    plugins.push(acornJsx);
  }
  const baseOptions = {
    ecmaVersion: 'latest',
    allowHashBang: true,
    locations: true,
    sourceType: 'module',
  };
  try {
    return { ast: acorn.Parser.extend(...plugins).parse(content, baseOptions), language };
  } catch (firstError) {
    try {
      return { ast: acorn.Parser.extend(...plugins).parse(content, { ...baseOptions, sourceType: 'script' }), language };
    } catch {
      return { ast: null, reason: 'PARSE_ERROR', error: firstError.message, language };
    }
  }
}

function lineOf(node) {
  return node?.loc?.start?.line || 1;
}

function columnOf(node) {
  return (node?.loc?.start?.column || 0) + 1;
}

function makeFinding(rule, filePath, line, column, evidence, extra = {}) {
  return {
    ruleId: rule.id,
    title: rule.title,
    message: rule.title,
    severity: rule.severity,
    category: 'performance',
    type: 'performance',
    file: filePath,
    filePath,
    line,
    column,
    evidence: String(evidence || '').trim().slice(0, 200),
    impact: rule.impact,
    fix: rule.fix,
    remediation: rule.fix,
    confidence: rule.confidence,
    source: 'static',
    analyzer: 'static-performance',
    channel: 'deterministic',
    kind: 'estimate',
    measured: false,
    ...extra,
  };
}

function findSyncFsCalls(ast, filePath, lines, findings, seen) {
  const rule = STATIC_PERFORMANCE_RULES[0];
  walk.simple(ast, {
    CallExpression(node) {
      const callee = node.callee;
      if (!callee || callee.type !== 'MemberExpression') return;
      if (callee.object?.type !== 'Identifier' || callee.object.name !== 'fs') return;
      if (callee.property?.type !== 'Identifier' || !SYNC_FS_METHODS.has(callee.property.name)) return;
      const line = lineOf(node);
      const key = `${rule.id}:${line}:${callee.property.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push(makeFinding(rule, filePath, line, columnOf(node), lines[line - 1] || `fs.${callee.property.name}`, {
        analysisMethod: 'ast',
        confidence: 'high',
        metric: { call: `fs.${callee.property.name}` },
      }));
    },
  });
}

function findNestedLoops(ast, filePath, lines, findings, seen) {
  function visit(node, loopDepth, insideReported) {
    if (!node || typeof node.type !== 'string') return;
    const isLoop = LOOP_TYPES.has(node.type);
    let currentReported = insideReported;
    if (isLoop && loopDepth >= 1 && !insideReported) {
      const line = lineOf(node);
      const key = `PERF_NESTED_LOOP:${line}`;
      if (!seen.has(key)) {
        seen.add(key);
        findings.push({
          ruleId: 'PERF_NESTED_LOOP',
          title: 'Nested Loop Structure (Estimated O(n^2) Worst-Case)',
          message: 'Nested Loop Structure (Estimated O(n^2) Worst-Case)',
          severity: 'medium',
          category: 'performance',
          type: 'performance',
          file: filePath,
          filePath,
          line,
          column: columnOf(node),
          evidence: (lines[line - 1] || '').trim().slice(0, 200),
          impact: 'Work multiplies with input size; large collections can degrade response time significantly.',
          fix: 'Use a Map/Set index or sort/merge strategy to reduce nested iteration to O(n) or O(n log n).',
          remediation: 'Use a Map/Set index to eliminate the nested scan where behavior allows.',
          confidence: 'medium',
          source: 'static',
          analyzer: 'static-performance',
          channel: 'deterministic',
          kind: 'estimate',
          measured: false,
          analysisMethod: 'ast',
          metric: { estimatedComplexity: 'O(n^2)', note: 'Static estimate only; not benchmarked.' },
        });
        currentReported = true;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'parent') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child.type === 'string') visit(child, loopDepth + (isLoop ? 1 : 0), currentReported);
        }
      } else if (value && typeof value.type === 'string') {
        visit(value, loopDepth + (isLoop ? 1 : 0), currentReported);
      }
    }
  }
  visit(ast, 0, false);
}

function findSequentialAwaitInLoops(ast, filePath, lines, findings, seen) {
  function checkLoop(loopNode) {
    let hasAwait = false;
    if (loopNode.body) {
      walk.simple(loopNode.body, {
        AwaitExpression() {
          hasAwait = true;
        },
      });
    }
    if (!hasAwait) return;
    const line = lineOf(loopNode);
    const key = `PERF_AWAIT_IN_LOOP:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      ruleId: 'PERF_AWAIT_IN_LOOP',
      title: 'Sequential await Inside Loop',
      message: 'Sequential await Inside Loop',
      severity: 'medium',
      category: 'performance',
      type: 'performance',
      file: filePath,
      filePath,
      line,
      column: columnOf(loopNode),
      evidence: (lines[line - 1] || '').trim().slice(0, 200),
      impact: 'Each iteration waits for the previous async operation, multiplying latency (often an N+1 pattern).',
      fix: 'Batch requests or bound concurrency with Promise.all / a concurrency limiter.',
      remediation: 'Collect items and execute with bounded concurrency instead of awaiting serially.',
      confidence: 'medium',
      source: 'static',
      analyzer: 'static-performance',
      channel: 'deterministic',
      kind: 'estimate',
      measured: false,
      analysisMethod: 'ast',
    });
  }
  walk.simple(ast, {
    ForStatement(node) { checkLoop(node); },
    ForInStatement(node) { checkLoop(node); },
    ForOfStatement(node) { checkLoop(node); },
    WhileStatement(node) { checkLoop(node); },
    DoWhileStatement(node) { checkLoop(node); },
  });
}

function findUnboundedCachesAst(ast, filePath, lines, findings, seen) {
  walk.simple(ast, {
    VariableDeclarator(node) {
      if (node.id?.type !== 'Identifier') return;
      if (!/(cache|memo)/i.test(node.id.name)) return;
      if (node.init?.type !== 'NewExpression' || node.init.callee?.type !== 'Identifier') return;
      if (!['Map', 'Set'].includes(node.init.callee.name)) return;
      const line = lineOf(node);
      const key = `PERF_UNBOUNDED_CACHE:${line}:${node.id.name}`;
      if (seen.has(key)) return;
      seen.add(key);
      const rule = STATIC_PERFORMANCE_RULES[1];
      findings.push(makeFinding(rule, filePath, line, columnOf(node), lines[line - 1] || node.id.name, {
        analysisMethod: 'ast',
        confidence: 'medium',
      }));
    },
  });
}

function scanWithTextFallback(content, filePath) {
  const findings = [];
  const seen = new Set();
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.length > 4000) continue;
    for (const rule of STATIC_PERFORMANCE_RULES) {
      const match = line.match(rule.regex);
      if (!match) continue;
      const key = `${rule.id}:${i + 1}:${match.index || 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push(makeFinding(rule, filePath, i + 1, (match.index || 0) + 1, line, {
        analysisMethod: 'text',
        confidence: rule.id === 'PERF_SYNC_FS' ? 'high' : 'low',
      }));
    }
  }
  return findings;
}

/**
 * Run static performance analysis.
 * @param {string} content
 * @param {string} filePath
 * @returns {Array<object>} findings
 */
function runStaticPerformanceScan(content = '', filePath = '') {
  if (!content || typeof content !== 'string') return [];
  const lines = content.split('\n');
  const parsed = parseJs(content, filePath);
  if (!parsed.ast) {
    return scanWithTextFallback(content, filePath).sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  }

  const findings = [];
  const seen = new Set();
  findSyncFsCalls(parsed.ast, filePath, lines, findings, seen);
  findNestedLoops(parsed.ast, filePath, lines, findings, seen);
  findSequentialAwaitInLoops(parsed.ast, filePath, lines, findings, seen);
  findUnboundedCachesAst(parsed.ast, filePath, lines, findings, seen);
  return findings.sort((a, b) => (a.line - b.line) || String(a.ruleId).localeCompare(String(b.ruleId)));
}

module.exports = {
  runStaticPerformanceScan,
  STATIC_PERFORMANCE_RULES,
  parseJs,
};
