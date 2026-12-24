/**
 * Code Intelligence Analysis (AST-backed where possible).
 *
 * Extracts symbols, imports, API routes, components and data models from
 * JavaScript/JSX with acorn, and falls back to bounded regex extraction for
 * unsupported languages (explicitly labelled via parser metadata).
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

const JS_EXTENSIONS = new Set(['js', 'jsx', 'mjs', 'cjs']);
const JSX_EXTENSIONS = new Set(['jsx']);
const ROUTE_HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'options', 'head']);
const ROUTE_OBJECT_NAMES = new Set(['app', 'router', 'server', 'api']);
const MODEL_OBJECT_NAMES = new Set(['mongoose', 'sequelize', 'db', 'prisma']);
const MAX_SYMBOLS = 300;
const MAX_EDGES = 500;

function extensionOf(filePath = '') {
  const base = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function detectLanguage(filePath = '') {
  const base = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const lower = base.toLowerCase();
  if (lower === 'dockerfile') return 'dockerfile';
  if (lower === 'makefile') return 'makefile';
  if (lower.startsWith('.env')) return 'dotenv';
  const ext = extensionOf(filePath);
  const map = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript', py: 'python', java: 'java', go: 'go',
    rb: 'ruby', php: 'php', cs: 'csharp', sql: 'sql', html: 'html', css: 'css',
    scss: 'scss', json: 'json', md: 'markdown', yml: 'yaml', yaml: 'yaml',
    vue: 'vue', svelte: 'svelte', sh: 'shell', prisma: 'prisma', toml: 'toml',
  };
  return map[ext] || ext || 'unknown';
}

function parseJsAst(content, filePath) {
  const ext = extensionOf(filePath);
  if (!JS_EXTENSIONS.has(ext) && !JSX_EXTENSIONS.has(ext)) return { ast: null, parser: null };
  const plugins = [];
  if (JSX_EXTENSIONS.has(ext)) {
    if (!acornJsx) return { ast: null, parser: null };
    plugins.push(acornJsx);
  }
  const base = { ecmaVersion: 'latest', allowHashBang: true, locations: true, sourceType: 'module' };
  try {
    return { ast: acorn.Parser.extend(...plugins).parse(content, base), parser: JSX_EXTENSIONS.has(ext) ? 'acorn-jsx' : 'acorn' };
  } catch {
    try {
      return { ast: acorn.Parser.extend(...plugins).parse(content, { ...base, sourceType: 'script' }), parser: JSX_EXTENSIONS.has(ext) ? 'acorn-jsx' : 'acorn' };
    } catch {
      return { ast: null, parser: null };
    }
  }
}

function resolveRelative(fromPath, target) {
  const base = String(fromPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  for (const part of String(target || '').replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (base.length === 0) return null;
      base.pop();
    } else {
      base.push(part);
    }
  }
  return base.length ? base.join('/') : null;
}

function lineOf(node) {
  return node?.loc?.start?.line || 1;
}

function endLineOf(node) {
  return node?.loc?.end?.line || lineOf(node);
}

function makeSymbol(filePath, node, kind, name, extra = {}) {
  return {
    name: String(name || '').slice(0, 240),
    kind,
    startLine: lineOf(node),
    endLine: endLineOf(node),
    exported: false,
    signature: null,
    metadata: {},
    ...extra,
  };
}

function extractSymbolsAst(content, filePath, ast) {
  const symbols = [];
  const lines = content.split('\n');
  const push = (symbol) => {
    if (!symbol.name || symbols.length >= MAX_SYMBOLS) return;
    symbols.push(symbol);
  };

  walk.ancestor(ast, {
    FunctionDeclaration(node, ancestors) {
      const parent = ancestors[ancestors.length - 2];
      const exported = parent?.type === 'ExportNamedDeclaration' || parent?.type === 'ExportDefaultDeclaration';
      const name = node.id?.name || (parent?.type === 'ExportDefaultDeclaration' ? 'default' : 'anonymous');
      let kind = 'function';
      const ext = extensionOf(filePath);
      if (JSX_EXTENSIONS.has(ext) && /^[A-Z]/.test(name)) kind = 'component';
      push(makeSymbol(filePath, node, kind, name, { exported, signature: (lines[lineOf(node) - 1] || '').trim().slice(0, 240) }));
    },
    ClassDeclaration(node, ancestors) {
      const parent = ancestors[ancestors.length - 2];
      const exported = parent?.type === 'ExportNamedDeclaration' || parent?.type === 'ExportDefaultDeclaration';
      const name = node.id?.name || 'anonymous';
      push(makeSymbol(filePath, node, 'class', name, { exported, signature: (lines[lineOf(node) - 1] || '').trim().slice(0, 240) }));
      for (const member of node.body?.body || []) {
        if (member.type === 'MethodDefinition' && member.key?.name && member.key.name !== 'constructor') {
          push(makeSymbol(filePath, member, 'method', `${name}.${member.key.name}`, {
            exported,
            signature: (lines[lineOf(member) - 1] || '').trim().slice(0, 240),
            metadata: { className: name, method: member.key.name },
          }));
        }
      }
    },
    VariableDeclarator(node, ancestors) {
      if (node.id?.type !== 'Identifier') return;
      if (!node.init || !['ArrowFunctionExpression', 'FunctionExpression'].includes(node.init.type)) return;
      const parent = ancestors[ancestors.length - 2];
      const exported = parent?.type === 'VariableDeclaration' && ancestors.some((a) => a?.type === 'ExportNamedDeclaration');
      const name = node.id.name;
      const ext = extensionOf(filePath);
      const kind = JSX_EXTENSIONS.has(ext) && /^[A-Z]/.test(name) ? 'component' : 'function';
      push(makeSymbol(filePath, node, kind, name, { exported, signature: (lines[lineOf(node) - 1] || '').trim().slice(0, 240) }));
    },
    CallExpression(node) {
      const callee = node.callee;
      if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier' && callee.property?.type === 'Identifier') {
        const obj = callee.object.name;
        const prop = callee.property.name;
        // API route definitions: app.get('/path', handler), router.post(...)
        if (ROUTE_OBJECT_NAMES.has(obj) && ROUTE_HTTP_METHODS.has(prop)) {
          const first = node.arguments?.[0];
          if (first?.type === 'Literal' && typeof first.value === 'string' && first.value.startsWith('/')) {
            push(makeSymbol(filePath, node, 'route', `${prop.toUpperCase()} ${first.value}`, {
              signature: (lines[lineOf(node) - 1] || '').trim().slice(0, 240),
              metadata: { method: prop.toUpperCase(), path: first.value },
            }));
          }
        }
        // Data model declarations: mongoose.model('User', schema)
        if (MODEL_OBJECT_NAMES.has(obj) && ['model', 'define'].includes(prop)) {
          const first = node.arguments?.[0];
          if (first?.type === 'Literal' && typeof first.value === 'string') {
            push(makeSymbol(filePath, node, 'model', first.value, {
              signature: (lines[lineOf(node) - 1] || '').trim().slice(0, 240),
              metadata: { orm: obj },
            }));
          }
        }
      }
    },
  });

  // Prisma schema models and enums.
  return symbols;
}

function extractDependenciesAst(content, filePath, ast) {
  const edges = [];
  const add = (edge) => {
    if (edges.length >= MAX_EDGES) return;
    edges.push({ fromPath: filePath, ...edge });
  };
  const resolveTarget = (specifier) => {
    const target = String(specifier || '');
    if (target.startsWith('.')) return { toPath: resolveRelative(filePath, target), toModule: null };
    return { toPath: null, toModule: target };
  };

  walk.simple(ast, {
    ImportDeclaration(node) {
      if (!node.source?.value) return;
      const { toPath, toModule } = resolveTarget(node.source.value);
      add({ toPath, toModule, kind: 'import', symbol: (node.specifiers || []).map((s) => s.local?.name).filter(Boolean).join(',').slice(0, 240) || null });
    },
    ExportNamedDeclaration(node) {
      if (!node.source?.value) return;
      const { toPath, toModule } = resolveTarget(node.source.value);
      add({ toPath, toModule, kind: 'export', symbol: null });
    },
    ExportAllDeclaration(node) {
      if (!node.source?.value) return;
      const { toPath, toModule } = resolveTarget(node.source.value);
      add({ toPath, toModule, kind: 'export', symbol: null });
    },
    ImportExpression(node) {
      if (node.source?.type === 'Literal' && typeof node.source.value === 'string') {
        const { toPath, toModule } = resolveTarget(node.source.value);
        add({ toPath, toModule, kind: 'dynamic_import', symbol: null });
      }
    },
    CallExpression(node) {
      if (node.callee?.type === 'Identifier' && node.callee.name === 'require') {
        const first = node.arguments?.[0];
        if (first?.type === 'Literal' && typeof first.value === 'string') {
          const { toPath, toModule } = resolveTarget(first.value);
          add({ toPath, toModule, kind: 'require', symbol: null });
        }
      }
    },
  });
  return edges;
}

const PYTHON_SYMBOL_PATTERNS = [
  { kind: 'class', regex: /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/ },
  { kind: 'function', regex: /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/ },
];

function extractSymbolsRegex(content, filePath) {
  const language = detectLanguage(filePath);
  const symbols = [];
  const lines = content.split('\n');
  if (language === 'python') {
    for (let i = 0; i < lines.length && symbols.length < MAX_SYMBOLS; i += 1) {
      for (const pattern of PYTHON_SYMBOL_PATTERNS) {
        const match = lines[i].match(pattern.regex);
        if (match) {
          symbols.push(makeSymbol(filePath, { loc: { start: { line: i + 1 }, end: { line: i + 1 } } }, pattern.kind, match[1], {
            signature: lines[i].trim().slice(0, 240),
          }));
          break;
        }
      }
    }
    return { symbols, parser: 'regex', language };
  }
  if (language === 'javascript' || language === 'typescript' || language === 'vue' || language === 'svelte') {
    const patterns = [
      { kind: 'function', regex: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/ },
      { kind: 'class', regex: /^\s*(?:export\s+)?class\s+([A-Za-z0-9_$]+)/ },
      { kind: 'function', regex: /^\s*(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/ },
    ];
    for (let i = 0; i < lines.length && symbols.length < MAX_SYMBOLS; i += 1) {
      for (const pattern of patterns) {
        const match = lines[i].match(pattern.regex);
        if (match) {
          symbols.push(makeSymbol(filePath, { loc: { start: { line: i + 1 }, end: { line: i + 1 } } }, pattern.kind, match[1], {
            exported: /^\s*export\s+/.test(lines[i]),
            signature: lines[i].trim().slice(0, 240),
          }));
          break;
        }
      }
    }
    return { symbols, parser: 'regex', language };
  }
  if (language === 'prisma') {
    for (let i = 0; i < lines.length && symbols.length < MAX_SYMBOLS; i += 1) {
      const match = lines[i].match(/^\s*model\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (match) {
        symbols.push(makeSymbol(filePath, { loc: { start: { line: i + 1 }, end: { line: i + 1 } } }, 'model', match[1], {
          signature: lines[i].trim().slice(0, 240),
          metadata: { orm: 'prisma' },
        }));
      }
    }
    return { symbols, parser: 'regex', language };
  }
  return { symbols, parser: 'none', language };
}

function extractSymbolsWithParser(content, filePath) {
  const { ast, parser } = parseJsAst(content, filePath);
  if (ast) return { symbols: extractSymbolsAst(content, filePath, ast), parser, language: detectLanguage(filePath) };
  const fallback = extractSymbolsRegex(content, filePath);
  return fallback;
}

function extractDependenciesWithParser(content, filePath) {
  const { ast, parser } = parseJsAst(content, filePath);
  if (ast) return { edges: extractDependenciesAst(content, filePath, ast), parser };
  const edges = [];
  const lines = content.split('\n');
  const language = detectLanguage(filePath);
  if (language === 'python') {
    for (const line of lines) {
      if (edges.length >= MAX_EDGES) break;
      const fromImport = line.match(/^\s*from\s+([.\w]+)\s+import\s+/);
      const plainImport = line.match(/^\s*import\s+([.\w]+)/);
      const mod = fromImport?.[1] || plainImport?.[1];
      if (mod) edges.push({ fromPath: filePath, toPath: mod.startsWith('.') ? resolveRelative(filePath, mod.replace(/\./g, '/')) : null, toModule: mod.startsWith('.') ? null : mod, kind: 'import', symbol: null });
    }
    return { edges, parser: 'regex' };
  }
  const patterns = [
    /import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/g,
    /require\(\s*['"]([^'"]+)['"]\s*\)/g,
    /import\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const regex of patterns) {
    for (const match of content.matchAll(regex)) {
      if (edges.length >= MAX_EDGES) break;
      const target = match[1];
      edges.push({
        fromPath: filePath,
        toPath: target.startsWith('.') ? resolveRelative(filePath, target) : null,
        toModule: target.startsWith('.') ? null : target,
        kind: 'import',
        symbol: null,
      });
    }
  }
  return { edges, parser: 'regex' };
}

function analyzeConfigFiles(files = []) {
  const configs = [];
  for (const file of files) {
    const filePath = file.path || file;
    const base = String(filePath).split('/').pop().toLowerCase();
    if (base === 'package.json') configs.push({ path: filePath, type: 'package_manifest' });
    else if (base === 'dockerfile' || /^dockerfile\./.test(base)) configs.push({ path: filePath, type: 'docker' });
    else if (base.startsWith('docker-compose')) configs.push({ path: filePath, type: 'compose' });
    else if (/\.github\/workflows\/.*\.ya?ml$/i.test(filePath)) configs.push({ path: filePath, type: 'ci_workflow' });
    else if (base === 'prisma' || filePath.endsWith('schema.prisma')) configs.push({ path: filePath, type: 'prisma_schema' });
    else if (/\.env\.(example|sample|template)$/i.test(base) || base === '.env.example') configs.push({ path: filePath, type: 'env_template' });
    else if (/^(tsconfig|jsconfig|vite\.config|webpack\.config|jest\.config|vitest\.config)/.test(base)) configs.push({ path: filePath, type: 'build_or_test_config' });
  }
  return configs;
}

module.exports = {
  detectLanguage,
  parseJsAst,
  extractSymbolsWithParser,
  extractDependenciesWithParser,
  extractSymbolsAst,
  extractDependenciesAst,
  resolveRelative,
  analyzeConfigFiles,
  extensionOf,
};
