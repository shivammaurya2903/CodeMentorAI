/**
 * Safe Code Patch & Unified Diff Generation Engine.
 *
 * Uses the `diff` package's structured patch output to produce a real unified
 * diff with hunks and context lines instead of a naive line-by-line compare.
 */

const crypto = require('crypto');
const { structuredPatch } = require('diff');

function normalizeNewlines(value) {
  return String(value ?? '').replace(/\r\n/g, '\n');
}

function formatHunk(hunk) {
  const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;
  return [header, ...hunk.lines];
}

/**
 * Generate a proper unified diff.
 */
function generateUnifiedDiff(original = '', proposed = '', filePath = 'file.js') {
  const before = normalizeNewlines(original);
  const after = normalizeNewlines(proposed);
  if (before === after) return '';
  const patch = structuredPatch(`a/${filePath}`, `b/${filePath}`, before, after, '', '', { context: 3 });
  const lines = [`--- a/${filePath}`, `+++ b/${filePath}`];
  for (const hunk of patch.hunks) {
    lines.push(...formatHunk(hunk));
  }
  return lines.join('\n');
}

/**
 * Generate a ChangeRequest object.
 */
function createChangeRequest({
  filePath,
  originalCode,
  proposedCode,
  reason,
  risk = 'Low',
  verificationStatus = 'Not validated',
}) {
  const id = `patch_${crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : crypto.randomBytes(6).toString('hex')}`;
  const diff = generateUnifiedDiff(originalCode, proposedCode, filePath);
  const changed = normalizeNewlines(originalCode) !== normalizeNewlines(proposedCode);
  const riskLabel = ['Low', 'Medium', 'High'].includes(risk) ? risk : 'Low';

  return {
    id,
    filePath,
    originalCode,
    proposedCode,
    diff,
    changed,
    reason: reason || 'Refactored code to resolve quality or security issues.',
    risk: riskLabel,
    verificationStatus: changed ? verificationStatus : 'Not applied — proposed code is unchanged',
    verification: {
      status: changed ? 'not_validated' : 'failed',
      message: changed ? 'Static proposal only; not verified by tests.' : 'AI returned unchanged code; no fix was produced.',
    },
    createdAt: new Date().toISOString(),
  };
}

module.exports = {
  createChangeRequest,
  generateUnifiedDiff,
};
