/**
 * Isolated sandbox runner for patch verification.
 *
 * Never executes candidate code inside the Express process and never runs
 * arbitrary user-supplied commands. Only fixed, non-executing syntax checks
 * (`node --check`) are supported; lint and test runners report NOT_RUN unless
 * a future sandbox adapter is explicitly configured.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const config = require('../../config');
const { redactSecrets, boundedExcerpt } = require('../../lib/redaction');

const SAFE_CANDIDATE_NAMES = new Map([
  ['js', 'candidate.js'],
  ['mjs', 'candidate.mjs'],
  ['cjs', 'candidate.cjs'],
]);

function runProcess(command, args, options = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timeoutMs = options.timeoutMs || config.sandbox.timeoutMs;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let child;
    try {
      child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env || { PATH: process.env.PATH || '' },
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
      if (stdout.length < 20000) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 20000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: null, timedOut, stdout, stderr: `${stderr}\n${error.message}`.trim(), durationMs: Date.now() - startedAt, spawnError: true });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, timedOut, stdout, stderr, durationMs: Date.now() - startedAt, spawnError: false });
    });
  });
}

function extensionOf(filePath = '') {
  const base = String(filePath).replace(/\\/g, '/').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Resolve a whitelisted fixed filename inside a dedicated temp directory and
 * assert containment before any filesystem write.
 */
function resolveCandidatePath(tempRoot, candidateName) {
  const allowed = new Set(SAFE_CANDIDATE_NAMES.values());
  if (!allowed.has(candidateName)) {
    throw new Error('Candidate filename is not in the sandbox whitelist');
  }
  const root = path.resolve(tempRoot);
  const target = path.resolve(root, candidateName);
  const relative = path.relative(root, target);
  if (relative !== candidateName || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Candidate path escaped the sandbox directory');
  }
  if (path.dirname(target) !== root) {
    throw new Error('Candidate path must be a direct child of the sandbox directory');
  }
  return target;
}

async function runNodeSyntaxCheck(code, filePath) {
  const startedAt = new Date();
  if (!config.sandbox.enabled) {
    return {
      runner: 'node-check',
      status: 'NOT_RUN',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      output: 'Isolated sandbox is disabled by configuration.',
      metadata: { isolated: true, reason: 'SANDBOX_DISABLED' },
      startedAt,
      finishedAt: new Date(),
    };
  }
  const ext = extensionOf(filePath);
  const candidateName = SAFE_CANDIDATE_NAMES.get(ext);
  if (!candidateName) {
    return {
      runner: 'node-check',
      status: 'UNSUPPORTED',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      output: `node --check is not applicable to .${ext || 'unknown'} files.`,
      metadata: { isolated: true, reason: 'UNSUPPORTED_LANGUAGE' },
      startedAt,
      finishedAt: new Date(),
    };
  }

  let tempDir;
  try {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-patch-'));
    const candidatePath = resolveCandidatePath(tempDir, candidateName);
    await fs.writeFile(candidatePath, String(code || ''), { encoding: 'utf8', mode: 0o600 });
    const result = await runProcess(process.execPath, ['--check', candidatePath], {
      cwd: tempDir,
      timeoutMs: config.sandbox.timeoutMs,
      env: { PATH: process.env.PATH || '' },
    });
    const outputText = boundedExcerpt(redactSecrets(`${result.stdout}\n${result.stderr}`.trim()), 2000);
    return {
      runner: 'node-check',
      status: result.exitCode === 0 && !result.timedOut ? 'PASSED' : 'FAILED',
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      output: outputText || (result.exitCode === 0 ? 'Syntax check passed in isolated process.' : 'Syntax check failed in isolated process.'),
      metadata: { isolated: true, shell: false, timeoutMs: config.sandbox.timeoutMs, spawnError: Boolean(result.spawnError) },
      startedAt,
      finishedAt: new Date(),
    };
  } catch (error) {
    return {
      runner: 'node-check',
      status: 'FAILED',
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      output: `Sandbox execution error: ${error.message}`,
      metadata: { isolated: true, reason: 'SANDBOX_ERROR' },
      startedAt,
      finishedAt: new Date(),
    };
  } finally {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Isolated lint/test runners are intentionally not auto-created here: a
 * repository's test suite needs a full checkout and dependency install inside a
 * network-restricted container. Report NOT_RUN honestly instead of faking it.
 */
function describeUnavailableRunner(kind) {
  return {
    runner: kind,
    status: 'NOT_RUN',
    exitCode: null,
    timedOut: false,
    durationMs: 0,
    output: kind === 'lint'
      ? 'No isolated lint runner is configured in this deployment.'
      : 'Isolated test execution requires a full repository checkout in a sandboxed worker and is not configured in this deployment.',
    metadata: { isolated: true, reason: 'SANDBOX_RUNNER_NOT_CONFIGURED' },
    startedAt: new Date(),
    finishedAt: new Date(),
  };
}

module.exports = { runNodeSyntaxCheck, describeUnavailableRunner, runProcess, resolveCandidatePath, SAFE_CANDIDATE_NAMES };
