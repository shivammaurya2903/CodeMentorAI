/**
 * Repository Intelligence Graph.
 * Derives file/module/symbol relationships from indexed snapshot evidence and
 * computes cycles, coupling hotspots, API routes, data models and impact.
 */

const RESOLVE_EXTENSIONS = ['', '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];

function normalizeTarget(toPath, fileSet) {
  if (!toPath) return null;
  const base = String(toPath).replace(/\\/g, '/');
  for (const suffix of RESOLVE_EXTENSIONS) {
    if (fileSet.has(base + suffix)) return base + suffix;
  }
  return null;
}

function detectCycles(adjacency, maxCycles = 20) {
  const cycles = [];
  const seen = new Set();
  const visiting = new Set();
  const stack = [];

  function dfs(node) {
    if (cycles.length >= maxCycles) return;
    if (visiting.has(node)) {
      const startIndex = stack.indexOf(node);
      if (startIndex >= 0) {
        const cycle = [...stack.slice(startIndex), node];
        const key = [...new Set(cycle.slice(0, -1))].sort().join('|');
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(cycle);
        }
      }
      return;
    }
    if (!adjacency.has(node)) return;
    visiting.add(node);
    stack.push(node);
    for (const next of adjacency.get(node) || []) {
      dfs(next);
      if (cycles.length >= maxCycles) break;
    }
    stack.pop();
    visiting.delete(node);
  }

  for (const node of adjacency.keys()) {
    dfs(node);
    if (cycles.length >= maxCycles) break;
  }
  return cycles;
}

function buildArchitectureGraph({ files = [], symbols = [], edges = [] } = {}) {
  const fileSet = new Set(files.map((file) => file.path));
  const fileNodes = files.slice(0, 500).map((file) => ({
    id: file.path,
    label: String(file.path).split('/').pop(),
    type: 'file',
    module: String(file.path).includes('/') ? String(file.path).split('/')[0] : '(root)',
    language: file.language || 'unknown',
    isTest: Boolean(file.isTest),
    size: file.size || 0,
  }));

  const moduleSet = new Set();
  for (const file of files) {
    moduleSet.add(String(file.path).includes('/') ? String(file.path).split('/')[0] : '(root)');
  }
  const moduleNodes = Array.from(moduleSet).slice(0, 100).map((name) => ({
    id: `module:${name}`,
    label: name,
    type: 'module',
    module: name,
  }));

  const graphEdges = [];
  const edgeKeys = new Set();
  const adjacency = new Map();
  const reverseAdjacency = new Map();
  const moduleEdges = new Map();
  const externalModules = new Map();
  const apiCalls = [];

  const addGraphEdge = (from, to, kind, symbol = null) => {
    const key = `${from}->${to}:${kind}`;
    if (edgeKeys.has(key) || graphEdges.length >= 2000) return;
    edgeKeys.add(key);
    graphEdges.push({ from, to, kind, symbol });
    if (!adjacency.has(from)) adjacency.set(from, new Set());
    adjacency.get(from).add(to);
    if (!reverseAdjacency.has(to)) reverseAdjacency.set(to, new Set());
    reverseAdjacency.get(to).add(from);
  };

  for (const edge of edges) {
    if (edge.kind === 'http_call' && edge.toModule) {
      apiCalls.push({ fromPath: edge.fromPath, url: edge.toModule });
      continue;
    }
    if (edge.toModule) {
      externalModules.set(edge.toModule, (externalModules.get(edge.toModule) || 0) + 1);
      continue;
    }
    const target = normalizeTarget(edge.toPath, fileSet);
    if (!target || target === edge.fromPath) continue;
    addGraphEdge(edge.fromPath, target, edge.kind || 'import', edge.symbol || null);
    const fromModule = String(edge.fromPath).includes('/') ? String(edge.fromPath).split('/')[0] : '(root)';
    const toModule = String(target).includes('/') ? String(target).split('/')[0] : '(root)';
    if (fromModule !== toModule) {
      const key = `${fromModule}->${toModule}`;
      moduleEdges.set(key, (moduleEdges.get(key) || 0) + 1);
    }
  }

  const circularDependencies = detectCycles(adjacency);
  const coupling = files
    .map((file) => ({
      path: file.path,
      inbound: reverseAdjacency.get(file.path)?.size || 0,
      outbound: adjacency.get(file.path)?.size || 0,
    }))
    .map((item) => ({ ...item, total: item.inbound + item.outbound }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 20);

  const moduleGraphEdges = Array.from(moduleEdges.entries())
    .map(([key, count]) => {
      const [source, target] = key.split('->');
      return { from: `module:${source}`, to: `module:${target}`, kind: 'module_dependency', count };
    })
    .slice(0, 300);

  const routes = symbols.filter((symbol) => symbol.kind === 'route').map((symbol) => ({
    filePath: symbol.file || symbol.filePath || '',
    line: symbol.line || symbol.startLine || 1,
    method: symbol.metadata?.method || (symbol.name || '').split(' ')[0],
    path: symbol.metadata?.path || (symbol.name || '').split(' ').slice(1).join(' '),
  }));
  const dbModels = symbols.filter((symbol) => symbol.kind === 'model').map((symbol) => ({
    name: symbol.name,
    filePath: symbol.file || symbol.filePath || '',
    line: symbol.line || symbol.startLine || 1,
    orm: symbol.metadata?.orm || 'unknown',
  }));
  const components = symbols.filter((symbol) => symbol.kind === 'component').map((symbol) => ({
    name: symbol.name,
    filePath: symbol.file || symbol.filePath || '',
    line: symbol.line || symbol.startLine || 1,
  }));

  return {
    nodes: [...fileNodes, ...moduleNodes],
    edges: [...graphEdges, ...moduleGraphEdges],
    fileEdges: graphEdges,
    moduleEdges: moduleGraphEdges,
    circularDependencies,
    coupling,
    externalModules: Array.from(externalModules.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 50)
      .map(([name, count]) => ({ name, count })),
    routes,
    dbModels,
    components,
    apiCalls: apiCalls.slice(0, 100),
    summary: {
      files: fileNodes.length,
      modules: moduleNodes.length,
      edges: graphEdges.length,
      circularDependencyGroups: circularDependencies.length,
      routes: routes.length,
      dbModels: dbModels.length,
      components: components.length,
    },
  };
}

function analyzeImpact({ filePath, edges = [], files = [], symbols = [], tests = [] }) {
  const fileSet = new Set(files.map((file) => file.path));
  const reverse = new Map();
  const forward = new Map();
  for (const edge of edges) {
    if (!edge.toPath) continue;
    const to = normalizeTarget(edge.toPath, fileSet);
    if (!to) continue;
    if (!reverse.has(to)) reverse.set(to, new Set());
    reverse.get(to).add(edge.fromPath);
    if (!forward.has(edge.fromPath)) forward.set(edge.fromPath, new Set());
    forward.get(edge.fromPath).add(to);
  }

  const direct = Array.from(reverse.get(filePath) || []);
  const transitive = new Set();
  const queue = [...direct];
  while (queue.length > 0 && transitive.size < 500) {
    const current = queue.shift();
    if (current === filePath || transitive.has(current)) continue;
    transitive.add(current);
    for (const next of reverse.get(current) || []) {
      if (!transitive.has(next)) queue.push(next);
    }
  }
  const impactedFiles = Array.from(new Set([...direct, ...transitive])).filter((path) => path !== filePath);
  const baseNames = [filePath, ...direct].map((path) => String(path).split('/').pop().replace(/\.[^.]+$/, '').toLowerCase());
  const relatedTests = Array.from(new Set([
    ...tests.filter((test) => baseNames.some((name) => String(test).toLowerCase().includes(name))),
    ...impactedFiles.filter((path) => /(^|\/)(__tests__|tests?|spec)\b|\.(test|spec)\./i.test(path)),
  ])).slice(0, 50);
  const impactedSymbols = symbols.filter((symbol) => (symbol.file || symbol.filePath) === filePath || impactedFiles.includes(symbol.file || symbol.filePath)).map((symbol) => symbol.name).slice(0, 100);
  const testCoverage = relatedTests.length > 0 ? 'related_tests_found' : 'no_related_tests_found';
  return {
    target: { filePath },
    directDependents: direct,
    transitiveDependents: Array.from(transitive).slice(0, 200),
    impactedFiles,
    impactedSymbols,
    relatedTests,
    testCoverage,
    imports: Array.from(forward.get(filePath) || []),
    summary: `Changing ${filePath} may impact ${impactedFiles.length} file(s) (${direct.length} direct) and touches ${impactedSymbols.length} symbol(s). ${relatedTests.length} related test file(s) detected.`,
  };
}

module.exports = { buildArchitectureGraph, analyzeImpact, detectCycles, normalizeTarget };
