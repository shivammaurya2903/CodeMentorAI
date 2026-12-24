/**
 * Repository Search Engine (legacy in-memory index search).
 * White-space-only queries return no results; results are bounded and deterministic.
 */

const DEFAULT_MAX_RESULTS = 20;
const HARD_MAX_RESULTS = 100;
const ALLOWED_TYPES = new Set(['file', 'symbol', 'text']);

function normalizeTypes(searchTypes) {
  const requested = Array.isArray(searchTypes) ? searchTypes : ['file', 'symbol', 'text'];
  const valid = requested.filter((type) => ALLOWED_TYPES.has(type));
  return valid.length ? valid : ['file', 'symbol', 'text'];
}

function searchRepository(index, query = '', options = {}) {
  const normalizedQuery = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!index || !normalizedQuery) {
    return { results: [], query: typeof query === 'string' ? query : '', total: 0 };
  }

  const requestedMax = Number(options.maxResults);
  const maxResults = Number.isFinite(requestedMax)
    ? Math.min(Math.max(Math.trunc(requestedMax), 1), HARD_MAX_RESULTS)
    : DEFAULT_MAX_RESULTS;
  const searchTypes = normalizeTypes(options.searchTypes);

  const tokens = normalizedQuery.split(/\s+/).filter(Boolean).slice(0, 10);
  const results = [];
  const seenKeys = new Set();
  const addResult = (key, entry) => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    results.push(entry);
  };

  // 1. Filename & Path Search
  if (searchTypes.includes('file')) {
    for (const [filePath, fileData] of index.fileMap.entries()) {
      const lowerPath = filePath.toLowerCase();
      let matchScore = 0;
      if (lowerPath === normalizedQuery) matchScore += 100;
      else if (lowerPath.includes(normalizedQuery)) matchScore += 60;
      else if (tokens.every((token) => lowerPath.includes(token))) matchScore += 40;
      if (matchScore > 0) {
        addResult(`file:${filePath}`, {
          type: 'file',
          filePath,
          score: matchScore,
          language: fileData.language,
          lines: fileData.lines,
          snippet: fileData.path,
        });
      }
      if (results.length >= maxResults * 4) break;
    }
  }

  // 2. Symbol Search
  if (searchTypes.includes('symbol')) {
    for (const sym of index.symbols || []) {
      const lowerName = String(sym.name || '').toLowerCase();
      let matchScore = 0;
      if (lowerName === normalizedQuery) matchScore += 90;
      else if (lowerName.includes(normalizedQuery)) matchScore += 50;
      else if (tokens.some((token) => lowerName.includes(token))) matchScore += 30;
      if (matchScore > 0) {
        addResult(`symbol:${sym.file}:${sym.line}:${sym.name}`, {
          type: 'symbol',
          symbolType: sym.type,
          name: sym.name,
          filePath: sym.file,
          line: sym.line,
          score: matchScore,
          snippet: `${sym.type} ${sym.name} at line ${sym.line}`,
        });
      }
      if (results.length >= maxResults * 4) break;
    }
  }

  // 3. Code Text Search
  if (searchTypes.includes('text')) {
    for (const [filePath, fileData] of index.fileMap.entries()) {
      if (!fileData.content) continue;
      const lines = fileData.content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const lowerLine = line.toLowerCase();
        if (lowerLine.includes(normalizedQuery) || tokens.every((token) => lowerLine.includes(token))) {
          addResult(`text:${filePath}:${i + 1}`, {
            type: 'text',
            filePath,
            line: i + 1,
            score: 30,
            snippet: line.trim().substring(0, 140),
          });
          if (results.length >= maxResults * 4) break;
        }
      }
      if (results.length >= maxResults * 4) break;
    }
  }

  results.sort((a, b) => b.score - a.score || String(a.filePath).localeCompare(String(b.filePath)) || ((a.line || 0) - (b.line || 0)));
  const sliced = results.slice(0, maxResults);
  return {
    query,
    total: sliced.length,
    results: sliced,
  };
}

module.exports = { searchRepository, HARD_MAX_RESULTS };
