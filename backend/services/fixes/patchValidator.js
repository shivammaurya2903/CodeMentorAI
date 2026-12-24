/**
 * Patch Validator Service.
 *
 * Performs language-aware static syntax validation without executing code.
 * Unsupported formats are reported explicitly as UNSUPPORTED instead of being
 * marked valid. JavaScript/JSX is parsed with acorn (ESM + JSX plugins).
 */

const acorn = require('acorn');

let acornJsx = null;
try {
  const jsx = require('acorn-jsx');
  acornJsx = typeof jsx === 'function' ? jsx() : jsx;
} catch {
  acornJsx = null;
}

const JS_EXTENSIONS = new Set(['js', 'mjs', 'cjs']);
const JSX_EXTENSIONS = new Set(['jsx']);
const UNSUPPORTED_HINTS = {
  ts: 'TypeScript',
  tsx: 'TypeScript/TSX',
  py: 'Python',
  go: 'Go',
  java: 'Java',
  rb: 'Ruby',
  php: 'PHP',
  cs: 'C#',
  rs: 'Rust',
  c: 'C',
  cpp: 'C++',
  css: 'CSS',
  scss: 'SCSS',
  html: 'HTML',
  vue: 'Vue SFC',
  svelte: 'Svelte',
  yml: 'YAML',
  yaml: 'YAML',
  sh: 'Shell',
  sql: 'SQL',
  md: 'Markdown',
};

function extensionOf(filePath = '') {
  const base = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function result(valid, status, type, message, extra = {}) {
  return {
    valid,
    supported: status !== 'UNSUPPORTED',
    status,
    type,
    message,
    ...extra,
  };
}

function parseJavaScript(code, filePath, useJsx) {
  if (useJsx && !acornJsx) {
    return { ok: false, unsupported: true, message: 'JSX parser is unavailable; cannot validate JSX syntax' };
  }
  const plugins = useJsx ? [acornJsx] : [];
  const base = {
    ecmaVersion: 'latest',
    allowHashBang: true,
    locations: true,
    sourceType: 'module',
  };
  try {
    acorn.Parser.extend(...plugins).parse(code, base);
    return { ok: true };
  } catch (moduleError) {
    try {
      acorn.Parser.extend(...plugins).parse(code, { ...base, sourceType: 'script' });
      return { ok: true };
    } catch (scriptError) {
      const err = moduleError?.pos !== undefined ? moduleError : scriptError;
      return {
        ok: false,
        message: `Syntax error: ${err.message}`,
        line: err.loc?.line || 1,
        column: err.loc ? err.loc.column + 1 : null,
      };
    }
  }
}

/**
 * Validate code patch syntax safely.
 * @param {string} code
 * @param {string} filePath
 */
function validatePatchSyntax(code = '', filePath = '') {
  if (!code || typeof code !== 'string') {
    return result(false, 'FAILED', 'unknown', 'Empty code patch');
  }

  const ext = extensionOf(filePath);

  if (JS_EXTENSIONS.has(ext) || JSX_EXTENSIONS.has(ext)) {
    const useJsx = JSX_EXTENSIONS.has(ext);
    const parsed = parseJavaScript(code, filePath, useJsx);
    if (parsed.unsupported) {
      return result(false, 'UNSUPPORTED', useJsx ? 'jsx' : 'javascript', parsed.message);
    }
    if (parsed.ok) {
      return result(true, 'PASSED', useJsx ? 'jsx' : 'javascript', 'Syntax validation passed (acorn parse)', {
        parser: useJsx ? 'acorn-jsx' : 'acorn',
        moduleAware: true,
      });
    }
    return result(false, 'FAILED', useJsx ? 'jsx' : 'javascript', parsed.message, {
      parser: useJsx ? 'acorn-jsx' : 'acorn',
      line: parsed.line,
      column: parsed.column,
    });
  }

  if (ext === 'json') {
    try {
      JSON.parse(code);
      return result(true, 'PASSED', 'json', 'Syntax validation passed (valid JSON)');
    } catch (err) {
      return result(false, 'FAILED', 'json', `JSON parse error: ${err.message}`);
    }
  }

  const label = UNSUPPORTED_HINTS[ext] || (ext ? `.${ext}` : 'unknown');
  return result(
    false,
    'UNSUPPORTED',
    ext || 'unknown',
    `Syntax validation is not supported for ${label} files; no syntax check was run.`
  );
}

module.exports = { validatePatchSyntax, detectLanguageForFile: extensionOf };
