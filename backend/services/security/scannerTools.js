/**
 * External security scanner adapters (Semgrep, Gitleaks, OSV-Scanner).
 *
 * Tools are never assumed to be installed. Availability is probed explicitly
 * and every invocation uses argument arrays with shell disabled, timeouts,
 * bounded output and a strict workspace root. When a tool or workspace is not
 * available the adapter returns an explicit unavailable state; it never
 * fabricates findings or a clean result.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('../../config');
const { redactSecrets, boundedExcerpt } = require('../../lib/redaction');

const TOOL_DEFINITIONS = {
  semgrep: { label: 'Semgrep', versionArgs: ['--version'] },
  gitleaks: { label: 'Gitleaks', versionArgs: ['version'] },
  'osv-scanner': { label: 'OSV-Scanner', versionArgs: ['--version'] },
};

const availabilityCache = new Map();
const CACHE_TTL_MS = 60 * 1000;

function toolBinary(tool) {
  if (tool === 'semgrep') return config.scanners.semgrepPath;
  if (tool === 'gitleaks') return config.scanners.gitleaksPath;
  if (tool === 'osv-scanner') return config.scanners.osvScannerPath;
  return null;
}

function runToolProcess(binary, args, options = {}) {
  return new Promise((resolve) => {
    const timeoutMs = options.timeoutMs || config.scanners.toolTimeoutMs;
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    try {
      child = spawn(binary, args, {
        cwd: options.cwd,
        env: { PATH: process.env.PATH || '', HOME: options.homeDir || process.env.HOME || '', DOTNET_CLI_TELEMETRY_OPTOUT: '1' },
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ exitCode: null, timedOut: false, stdout: '', stderr: error.message, durationMs: Date.now() - startedAt, spawnError: true });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* best effort */ }
    }, timeoutMs);
    if (timer.unref) timer.unref();
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 2_000_000) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 100_000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: null, timedOut, stdout, stderr: error.message, durationMs: Date.now() - startedAt, spawnError: true });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, timedOut, stdout, stderr, durationMs: Date.now() - startedAt, spawnError: false });
    });
  });
}

async function probeTool(tool, { force = false } = {}) {
  if (!TOOL_DEFINITIONS[tool]) return { tool, status: 'unsupported', reason: 'UNKNOWN_TOOL' };
  const binary = toolBinary(tool);
  if (!binary) return { tool, status: 'unavailable', reason: 'TOOL_NOT_CONFIGURED' };
  const cached = availabilityCache.get(tool);
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;
  const result = await runToolProcess(binary, TOOL_DEFINITIONS[tool].versionArgs, { timeoutMs: 5000 });
  let value;
  if (result.spawnError) {
    value = { tool, label: TOOL_DEFINITIONS[tool].label, status: 'unavailable', reason: 'BINARY_NOT_FOUND', version: null };
  } else if (result.timedOut) {
    value = { tool, label: TOOL_DEFINITIONS[tool].label, status: 'unavailable', reason: 'VERSION_PROBE_TIMEOUT', version: null };
  } else if (result.exitCode !== 0) {
    value = { tool, label: TOOL_DEFINITIONS[tool].label, status: 'unavailable', reason: 'VERSION_PROBE_FAILED', version: null };
  } else {
    value = {
      tool,
      label: TOOL_DEFINITIONS[tool].label,
      status: 'available',
      reason: null,
      version: boundedExcerpt(String(result.stdout || result.stderr || '').trim(), 200) || 'unknown',
    };
  }
  availabilityCache.set(tool, { at: Date.now(), value });
  return value;
}

async function getToolStatuses(options = {}) {
  const tools = {};
  if (!config.scanners.enabled) {
    for (const tool of Object.keys(TOOL_DEFINITIONS)) {
      tools[tool] = {
        tool,
        label: TOOL_DEFINITIONS[tool].label,
        status: 'disabled',
        reason: 'SECURITY_SCANNERS_DISABLED',
        version: null,
      };
    }
    return { enabled: false, workspaceConfigured: Boolean(config.scanners.workspaceRoot), tools };
  }
  for (const tool of Object.keys(TOOL_DEFINITIONS)) {
    tools[tool] = await probeTool(tool, options);
  }
  return {
    enabled: true,
    workspaceConfigured: Boolean(config.scanners.workspaceRoot),
    tools,
  };
}

function resolveWorkspaceDir(repositoryId) {
  if (!config.scanners.workspaceRoot) return { ok: false, reason: 'SCANNER_WORKSPACE_NOT_CONFIGURED' };
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(repositoryId || ''))) return { ok: false, reason: 'INVALID_REPOSITORY_ID' };
  const root = path.resolve(config.scanners.workspaceRoot);
  const target = path.resolve(root, String(repositoryId));
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return { ok: false, reason: 'WORKSPACE_PATH_OUTSIDE_ROOT' };
  }
  return { ok: true, dir: target };
}

function parseJsonOutput(text) {
  if (!text || typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    const firstArray = text.indexOf('[');
    const lastArray = text.lastIndexOf(']');
    if (firstArray !== -1 && lastArray > firstArray) {
      try { return JSON.parse(text.slice(firstArray, lastArray + 1)); } catch { /* ignore */ }
    }
    if (first !== -1 && last > first) {
      try { return JSON.parse(text.slice(first, last + 1)); } catch { /* ignore */ }
    }
    return null;
  }
}

function normalizeToolFinding(tool, raw) {
  if (tool === 'semgrep') {
    const cweRaw = raw?.extra?.metadata?.cwe;
    const cwe = Array.isArray(cweRaw) ? cweRaw[0] : cweRaw;
    const owaspRaw = raw?.extra?.metadata?.owasp;
    const owasp = Array.isArray(owaspRaw) ? owaspRaw[0] : owaspRaw;
    return {
      ruleId: `SEMGREP_${raw?.check_id || 'RULE'}`.slice(0, 120),
      title: String(raw?.extra?.message || raw?.check_id || 'Semgrep finding').slice(0, 240),
      severity: String(raw?.extra?.severity || 'medium').toLowerCase(),
      category: 'security',
      type: 'security',
      cwe: typeof cwe === 'string' ? cwe.slice(0, 60) : null,
      owasp: typeof owasp === 'string' ? owasp.slice(0, 120) : null,
      filePath: String(raw?.path || ''),
      line: Number(raw?.start?.line) || null,
      endLine: Number(raw?.end?.line) || null,
      evidence: redactSecrets(String(raw?.extra?.lines || '')).slice(0, 1000),
      impact: 'Static analysis rule matched; review the code path and data flow.',
      remediation: String(raw?.extra?.message || '').slice(0, 1000),
      confidence: 'high',
      source: 'semgrep',
    };
  }
  if (tool === 'gitleaks') {
    const filePath = String(raw?.File || raw?.file || '');
    return {
      ruleId: `GITLEAKS_${raw?.RuleID || raw?.ruleId || 'SECRET'}`.slice(0, 120),
      title: 'Exposed Secret Detected by Gitleaks',
      severity: 'critical',
      category: 'secret',
      type: 'security',
      filePath,
      line: Number(raw?.StartLine || raw?.startLine) || null,
      endLine: Number(raw?.EndLine || raw?.endLine) || null,
      evidence: '[REDACTED:SECRET_SCANNER_FINDING]',
      impact: 'A credential in source control may grant unauthorized access.',
      remediation: 'Remove the secret, rotate it, and add the file to secret scanning ignores only when appropriate.',
      confidence: 'high',
      source: 'gitleaks',
    };
  }
  if (tool === 'osv-scanner') {
    const vuln = raw?.vulnerabilities?.[0] || raw || {};
    const pkg = raw?.package || {};
    const ids = [vuln.id, ...(vuln.aliases || [])].filter(Boolean);
    return {
      ruleId: `OSV_${vuln.id || 'VULN'}`.slice(0, 120),
      title: `Vulnerable dependency: ${pkg.name || 'unknown'}@${pkg.version || 'unknown'}`.slice(0, 240),
      severity: String(vuln.database_specific?.severity || 'medium').toLowerCase(),
      category: 'dependency',
      type: 'dependency',
      filePath: String(raw?.source?.path || raw?.groups?.[0]?.source?.path || ''),
      line: null,
      evidence: redactSecrets(`${pkg.name || ''}@${pkg.version || ''} ${ids.join(' ')}`).slice(0, 500),
      impact: String(vuln.summary || 'Known vulnerability in a declared dependency.').slice(0, 1000),
      remediation: String(vuln.details || 'Upgrade to a patched version.').slice(0, 2000),
      confidence: 'high',
      source: 'osv-scanner',
      metadata: { advisoryIds: ids.slice(0, 10), package: pkg },
    };
  }
  return null;
}

async function runScannerTool(tool, repositoryId) {
  if (!TOOL_DEFINITIONS[tool]) return { tool, status: 'unsupported', findings: [], reason: 'UNKNOWN_TOOL' };
  if (!config.scanners.enabled) {
    return { tool, status: 'disabled', findings: [], reason: 'SECURITY_SCANNERS_DISABLED' };
  }
  const availability = await probeTool(tool);
  if (availability.status !== 'available') {
    return { tool, status: 'unavailable', findings: [], reason: availability.reason, version: availability.version };
  }
  const workspace = resolveWorkspaceDir(repositoryId);
  if (!workspace.ok) {
    return { tool, status: 'unavailable', findings: [], reason: workspace.reason, version: availability.version };
  }
  try {
    const stat = await fs.stat(workspace.dir);
    if (!stat.isDirectory()) {
      return { tool, status: 'unavailable', findings: [], reason: 'WORKSPACE_NOT_A_REPOSITORY_DIR', version: availability.version };
    }
  } catch {
    return { tool, status: 'unavailable', findings: [], reason: 'WORKSPACE_DIRECTORY_NOT_FOUND', version: availability.version };
  }

  const binary = toolBinary(tool);
  let args;
  if (tool === 'semgrep') args = ['scan', '--json', '--quiet', '--timeout', '30', workspace.dir];
  else if (tool === 'gitleaks') args = ['detect', '--source', workspace.dir, '--report-format', 'json', '--report-path', '-', '--no-git'];
  else args = ['--format', 'json', '-r', workspace.dir];

  const result = await runToolProcess(binary, args, { cwd: workspace.dir, timeoutMs: config.scanners.toolTimeoutMs });
  if (result.spawnError) return { tool, status: 'unavailable', findings: [], reason: 'SPAWN_FAILED', version: availability.version };
  if (result.timedOut) return { tool, status: 'failed', findings: [], reason: 'TOOL_TIMEOUT', version: availability.version, durationMs: result.durationMs };

  const parsed = parseJsonOutput(result.stdout);
  if (!parsed) {
    return {
      tool,
      status: 'failed',
      findings: [],
      reason: result.exitCode === 0 ? 'OUTPUT_PARSE_FAILED' : 'TOOL_EXIT_NONZERO',
      version: availability.version,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
    };
  }

  let findings = [];
  if (tool === 'semgrep') {
    findings = (parsed.results || []).map((raw) => normalizeToolFinding('semgrep', raw)).filter(Boolean);
  } else if (tool === 'gitleaks') {
    const rows = Array.isArray(parsed) ? parsed : (parsed.findings || []);
    findings = rows.map((raw) => normalizeToolFinding('gitleaks', raw)).filter(Boolean);
  } else {
    const results = Array.isArray(parsed.results) ? parsed.results : [];
    for (const item of results) {
      for (const vuln of item.vulnerabilities || []) {
        const normalized = normalizeToolFinding('osv-scanner', { ...vuln, package: item.package, source: item.source });
        if (normalized) findings.push(normalized);
      }
    }
  }
  return {
    tool,
    status: 'completed',
    findings: findings.slice(0, 500),
    reason: null,
    version: availability.version,
    durationMs: result.durationMs,
    exitCode: result.exitCode,
  };
}

module.exports = {
  TOOL_DEFINITIONS,
  probeTool,
  getToolStatuses,
  runScannerTool,
  resolveWorkspaceDir,
  normalizeToolFinding,
  clearAvailabilityCache: () => availabilityCache.clear(),
};
