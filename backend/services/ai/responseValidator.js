/**
 * AI Response Validator & Sanitizer (Zod-backed).
 *
 * Guarantees:
 * - Malformed AI payloads never turn into fabricated scores, findings or patches.
 * - Every result carries an explicit state:
 *   completed | partial | failed | unavailable | disabled | not_run
 * - Line numbers are only kept as verified when they exist in the inspected code.
 * - Findings carry stable IDs and a NOT_VALIDATED status.
 */

const crypto = require('crypto');
const { z } = require('zod');

const STATES = Object.freeze({
  COMPLETED: 'completed',
  PARTIAL: 'partial',
  FAILED: 'failed',
  UNAVAILABLE: 'unavailable',
  DISABLED: 'disabled',
  NOT_RUN: 'not_run',
});

const SEVERITIES = new Set(['critical', 'high', 'medium', 'low', 'info']);
const REVIEW_TYPES = new Set(['correctness', 'security', 'performance', 'maintainability', 'reliability', 'testing', 'architecture', 'quality']);
const CONFIDENCES = new Set(['high', 'medium', 'low']);

const scoreSchema = z.number().finite().min(0).max(100);
const stringArraySchema = z.array(z.string().max(2000)).max(200);

function stableId(parts) {
  return crypto.createHash('sha256').update(parts.map((part) => String(part ?? '')).join('|')).digest('hex').slice(0, 16);
}

function normalizeEnum(value, allowed, fallback) {
  const lower = String(value || '').toLowerCase();
  return allowed.has(lower) ? lower : fallback;
}

function normalizeConfidence(value) {
  const lower = String(value || '').toLowerCase();
  if (CONFIDENCES.has(lower)) return lower;
  if (lower === 'very high') return 'high';
  return 'low';
}

function lineCountOf(code) {
  if (typeof code !== 'string' || !code) return 0;
  return code.split('\n').length;
}

/**
 * Validate an AI-provided line number against the inspected code.
 * Returns { line, lineVerified } and never invents a line.
 */
function verifyLine(rawLine, originalCode) {
  const numeric = Number(rawLine);
  if (!Number.isInteger(numeric) || numeric < 1) return { line: null, lineVerified: false };
  if (typeof originalCode !== 'string' || !originalCode) {
    // We cannot verify without the inspected source; do not assert a verified line.
    return { line: null, lineVerified: false };
  }
  if (numeric > lineCountOf(originalCode)) return { line: null, lineVerified: false };
  return { line: numeric, lineVerified: true };
}

function safeScore(value) {
  const parsed = scoreSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function clampText(value, max = 4000) {
  if (typeof value !== 'string') return '';
  return value.slice(0, max);
}

function sanitizeChatResponse(parsed, fallback = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      reply: String(fallback.reply || 'No response generated from AI model.'),
      cited_files: Array.isArray(fallback.cited_files) ? fallback.cited_files : [],
      fix: String(fallback.fix || ''),
      improved_code: String(fallback.improved_code || ''),
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: 'chat.v1', valid: false, errors: ['Response was not a JSON object'] },
    };
  }
  const replySchema = z.string().trim().min(1).max(20000);
  const replyResult = replySchema.safeParse(parsed.reply);
  const citedResult = stringArraySchema.safeParse(Array.isArray(parsed.cited_files) ? parsed.cited_files : []);
  const valid = replyResult.success;
  const missing = !valid;
  return {
    reply: valid ? replyResult.data : String(fallback.reply || 'No response generated from AI model.'),
    cited_files: citedResult.success ? citedResult.data.slice(0, 50).map((f) => f.slice(0, 300)) : [],
    fix: clampText(typeof parsed.fix === 'string' ? parsed.fix : '', 8000),
    improved_code: clampText(typeof parsed.improved_code === 'string' ? parsed.improved_code : '', 40000),
    status: valid ? 'ok' : 'unavailable',
    state: valid ? STATES.COMPLETED : STATES.PARTIAL,
    validation: {
      schema: 'chat.v1',
      valid,
      errors: missing ? ['reply is missing or empty'] : [],
    },
  };
}

function sanitizeIssue(raw, originalCode, index) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'issue is not an object' };
  const description = clampText(typeof raw.description === 'string' ? raw.description : '', 4000);
  if (!description) return { ok: false, error: 'issue description is missing' };
  const type = normalizeEnum(raw.type, REVIEW_TYPES, 'quality');
  const severity = normalizeEnum(raw.severity, SEVERITIES, 'medium');
  const confidence = normalizeConfidence(raw.confidence);
  const { line, lineVerified } = verifyLine(raw.line, originalCode);
  const finding = {
    id: stableId(['review', type, severity, line ?? 'na', description]),
    type,
    severity,
    line,
    lineVerified,
    description,
    impact: clampText(typeof raw.impact === 'string' ? raw.impact : '', 2000),
    fix: clampText(typeof raw.fix === 'string' ? raw.fix : '', 4000),
    remediation: clampText(typeof raw.fix === 'string' ? raw.fix : '', 4000),
    confidence,
    validationStatus: 'NOT_VALIDATED',
  };
  return { ok: true, finding, index };
}

function sanitizeReviewResponse(parsed, originalCode = '') {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      score: null,
      scores: {
        correctness: null,
        security: null,
        maintainability: null,
        performance: null,
        reliability: null,
        testing: null,
      },
      summary: 'AI review response was not valid structured JSON.',
      issues: [],
      improvements: [],
      refactored_code: '',
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: 'review.v1', valid: false, errors: ['Response was not a JSON object'], droppedIssues: 0 },
    };
  }

  const score = safeScore(parsed.score);
  const rawScores = parsed.scores && typeof parsed.scores === 'object' ? parsed.scores : {};
  const scores = {
    correctness: safeScore(rawScores.correctness),
    security: safeScore(rawScores.security),
    maintainability: safeScore(rawScores.maintainability),
    performance: safeScore(rawScores.performance),
    reliability: safeScore(rawScores.reliability),
    testing: safeScore(rawScores.testing),
  };

  const summaryResult = z.string().trim().max(8000).safeParse(parsed.summary);
  const summary = summaryResult.success ? summaryResult.data : '';
  const improvementsResult = stringArraySchema.safeParse(Array.isArray(parsed.improvements) ? parsed.improvements : []);
  const improvements = improvementsResult.success ? improvementsResult.data : [];

  const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
  const issues = [];
  const errors = [];
  let droppedIssues = 0;
  let invalidLineCount = 0;
  if (!Array.isArray(parsed.issues) && parsed.issues !== undefined) {
    errors.push('issues was not an array');
  }
  rawIssues.slice(0, 200).forEach((raw, index) => {
    const cleaned = sanitizeIssue(raw, originalCode, index);
    if (!cleaned.ok) {
      droppedIssues += 1;
      return;
    }
    if (cleaned.finding.lineVerified === false && raw && raw.line !== undefined && raw.line !== null) {
      invalidLineCount += 1;
    }
    issues.push(cleaned.finding);
  });

  if (!summary) errors.push('summary is missing or invalid');
  if (!Array.isArray(parsed.issues)) errors.push('issues array is missing');

  const refactoredCode = typeof parsed.refactored_code === 'string' ? parsed.refactored_code.slice(0, 100000) : '';
  const hasSummary = Boolean(summary);
  const hasIssuesArray = Array.isArray(parsed.issues);

  let state;
  if (!hasSummary && !hasIssuesArray) state = STATES.FAILED;
  else if (!hasSummary || !hasIssuesArray || droppedIssues > 0 || invalidLineCount > 0 || errors.length > 0) state = STATES.PARTIAL;
  else state = STATES.COMPLETED;

  return {
    score,
    scores,
    summary: hasSummary ? summary : 'AI review summary is unavailable.',
    issues,
    improvements,
    refactored_code: refactoredCode,
    status: state === STATES.FAILED ? 'unavailable' : 'ok',
    state,
    validation: {
      schema: 'review.v1',
      valid: state === STATES.COMPLETED,
      errors,
      droppedIssues,
      invalidLineNumbers: invalidLineCount,
      scoreProvided: score !== null,
    },
  };
}

function sanitizeFindingList(parsed, schemaName, originalCode = '', defaultType = 'security') {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      summary: 'AI response was not valid structured JSON.',
      findings: [],
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: schemaName, valid: false, errors: ['Response was not a JSON object'], droppedFindings: 0 },
    };
  }
  if (!Array.isArray(parsed.findings)) {
    return {
      summary: clampText(typeof parsed.summary === 'string' ? parsed.summary : '', 4000) || 'AI findings array is missing.',
      findings: [],
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: schemaName, valid: false, errors: ['findings array is missing'], droppedFindings: 0 },
    };
  }

  const findings = [];
  let dropped = 0;
  let invalidLines = 0;
  parsed.findings.slice(0, 200).forEach((raw) => {
    if (!raw || typeof raw !== 'object') {
      dropped += 1;
      return;
    }
    const title = clampText(typeof raw.title === 'string' ? raw.title : '', 240);
    if (!title) {
      dropped += 1;
      return;
    }
    const severity = normalizeEnum(raw.severity, SEVERITIES, 'medium');
    const { line, lineVerified } = verifyLine(raw.line, originalCode);
    if (raw.line !== undefined && raw.line !== null && !lineVerified) invalidLines += 1;
    const finding = {
      id: stableId([schemaName, defaultType, severity, title, line ?? 'na']),
      title,
      severity,
      category: defaultType,
      type: defaultType,
      file: clampText(typeof raw.file === 'string' ? raw.file : '', 512),
      line,
      lineVerified,
      evidence: clampText(typeof raw.evidence === 'string' ? raw.evidence : '', 2000),
      impact: clampText(typeof raw.impact === 'string' ? raw.impact : '', 2000),
      fix: clampText(typeof raw.fix === 'string' ? raw.fix : '', 4000),
      remediation: clampText(typeof raw.fix === 'string' ? raw.fix : '', 4000),
      confidence: normalizeConfidence(raw.confidence),
      validationStatus: 'NOT_VALIDATED',
      source: 'ai',
    };
    findings.push(finding);
  });

  const summary = clampText(typeof parsed.summary === 'string' ? parsed.summary : '', 4000);
  const errors = [];
  if (!summary) errors.push('summary is missing or invalid');
  if (dropped > 0) errors.push(`${dropped} malformed finding(s) dropped`);
  if (invalidLines > 0) errors.push(`${invalidLines} unverified line number(s) removed`);
  const state = !summary || dropped > 0 || invalidLines > 0 ? STATES.PARTIAL : STATES.COMPLETED;
  return {
    summary: summary || 'AI summary is unavailable.',
    findings,
    status: 'ok',
    state,
    validation: {
      schema: schemaName,
      valid: state === STATES.COMPLETED,
      errors,
      droppedFindings: dropped,
      invalidLineNumbers: invalidLines,
    },
  };
}

function sanitizeSecurityResponse(parsed, originalCode = '') {
  return sanitizeFindingList(parsed, 'security.v1', originalCode, 'security');
}

function sanitizePerformanceResponse(parsed, originalCode = '') {
  return sanitizeFindingList(parsed, 'performance.v1', originalCode, 'performance');
}

function normalizeForCompare(value) {
  return String(value ?? '').replace(/\r\n/g, '\n');
}

function sanitizePatchResponse(parsed, originalCode = '', filePath = '') {
  const unavailable = (reasonCode, message) => ({
    filePath: String(filePath || ''),
    reason: '',
    risk: 'unknown',
    proposedCode: '',
    explanation: message,
    status: 'unavailable',
    state: STATES.FAILED,
    reasonCode,
    validationStatus: 'NOT_VALIDATED',
    validation: { schema: 'patch.v1', valid: false, errors: [message] },
  });
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return unavailable('AI_INVALID_RESPONSE', 'AI did not return a structured patch object.');
  }
  const proposedCode = typeof parsed.proposedCode === 'string' ? parsed.proposedCode : '';
  if (!proposedCode.trim()) {
    return unavailable('MISSING_PROPOSED_CODE', 'AI response did not include proposed code.');
  }
  if (normalizeForCompare(proposedCode) === normalizeForCompare(originalCode)) {
    return unavailable('UNCHANGED_CODE', 'AI returned the original code unchanged; no fix was produced.');
  }
  const riskRaw = String(parsed.risk || 'medium').toLowerCase();
  const risk = ['low', 'medium', 'high'].includes(riskRaw) ? riskRaw : 'medium';
  const parsedPath = typeof parsed.filePath === 'string' ? parsed.filePath : '';
  const pathMatched = !parsedPath || parsedPath.replace(/\\/g, '/') === String(filePath || '').replace(/\\/g, '/');
  if (!pathMatched) {
    return unavailable('PATCH_PATH_MISMATCH', 'AI returned a patch for a different file path than requested.');
  }
  return {
    filePath: String(filePath || parsedPath || ''),
    reason: clampText(typeof parsed.reason === 'string' ? parsed.reason : '', 2000),
    risk,
    proposedCode: proposedCode.slice(0, 200000),
    explanation: clampText(typeof parsed.explanation === 'string' ? parsed.explanation : '', 4000),
    status: 'ok',
    state: STATES.COMPLETED,
    reasonCode: null,
    validationStatus: 'NOT_VALIDATED',
    validation: { schema: 'patch.v1', valid: true, errors: [] },
  };
}

function sanitizeExplainResponse(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      explanation: '',
      key_concepts: [],
      improvements: '',
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: 'explain.v1', valid: false, errors: ['Response was not a JSON object'] },
    };
  }
  const explanation = clampText(typeof parsed.explanation === 'string' ? parsed.explanation : '', 20000);
  const concepts = stringArraySchema.safeParse(Array.isArray(parsed.key_concepts) ? parsed.key_concepts : []);
  const improvements = clampText(typeof parsed.improvements === 'string' ? parsed.improvements : '', 6000);
  return {
    explanation,
    key_concepts: concepts.success ? concepts.data.slice(0, 50) : [],
    improvements,
    status: explanation ? 'ok' : 'unavailable',
    state: explanation ? STATES.COMPLETED : STATES.FAILED,
    validation: { schema: 'explain.v1', valid: Boolean(explanation), errors: explanation ? [] : ['explanation is missing'] },
  };
}

function sanitizePrReviewResponse(parsed, originalFiles = []) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      summary: 'AI pull request review response was not valid structured JSON.',
      comments: [],
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: 'pr_review.v1', valid: false, errors: ['Response was not a JSON object'] },
    };
  }
  const allowedFiles = new Set((originalFiles || []).map((f) => String(f.filePath || f.filename || f)));
  const comments = [];
  let dropped = 0;
  const rawComments = Array.isArray(parsed.comments) ? parsed.comments : [];
  for (const raw of rawComments.slice(0, 200)) {
    if (!raw || typeof raw !== 'object') { dropped += 1; continue; }
    const body = clampText(typeof raw.body === 'string' ? raw.body : '', 2000);
    const filePath = clampText(typeof raw.filePath === 'string' ? raw.filePath : '', 512);
    if (!body || !filePath) { dropped += 1; continue; }
    if (allowedFiles.size > 0 && !allowedFiles.has(filePath)) { dropped += 1; continue; }
    const lineNumber = Number(raw.line);
    const maxLine = Number(raw.maxLine);
    const line = Number.isInteger(lineNumber) && lineNumber >= 1 && (Number.isInteger(maxLine) ? lineNumber <= maxLine : true) ? lineNumber : null;
    comments.push({
      id: stableId(['pr', filePath, line ?? 'na', body]),
      filePath,
      line,
      severity: normalizeEnum(raw.severity, new Set(['blocking', 'suggestion', 'info', 'critical', 'high', 'medium', 'low']), 'suggestion'),
      category: clampText(typeof raw.category === 'string' ? raw.category : 'review', 60),
      body,
      validationStatus: 'NOT_VALIDATED',
    });
  }
  const summary = clampText(typeof parsed.summary === 'string' ? parsed.summary : '', 6000);
  const errors = [];
  if (!summary) errors.push('summary is missing or invalid');
  if (dropped > 0) errors.push(`${dropped} comment(s) dropped`);
  const state = !summary || dropped > 0 ? STATES.PARTIAL : STATES.COMPLETED;
  return {
    summary,
    comments,
    status: summary ? 'ok' : 'unavailable',
    state,
    validation: { schema: 'pr_review.v1', valid: state === STATES.COMPLETED, errors, droppedComments: dropped },
  };
}

function sanitizeGeneratedCodeResponse(parsed, schemaName = 'generated_code.v1') {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      content: '',
      explanation: '',
      files: [],
      status: 'unavailable',
      state: STATES.FAILED,
      validation: { schema: schemaName, valid: false, errors: ['Response was not a JSON object'] },
    };
  }
  const content = typeof parsed.content === 'string' ? parsed.content.slice(0, 200000) : '';
  const files = Array.isArray(parsed.files)
    ? parsed.files
        .filter((f) => f && typeof f === 'object' && typeof f.filePath === 'string' && typeof f.content === 'string')
        .slice(0, 30)
        .map((f) => ({
          filePath: f.filePath.replace(/\\/g, '/').slice(0, 512),
          content: f.content.slice(0, 200000),
          changeType: ['create', 'update', 'delete'].includes(f.changeType) ? f.changeType : 'update',
        }))
    : [];
  const hasContent = Boolean(content) || files.length > 0;
  const explanation = clampText(typeof parsed.explanation === 'string' ? parsed.explanation : '', 6000);
  return {
    content,
    explanation,
    files,
    status: hasContent ? 'ok' : 'unavailable',
    state: hasContent ? STATES.COMPLETED : STATES.FAILED,
    validation: {
      schema: schemaName,
      valid: hasContent,
      errors: hasContent ? [] : ['No generated content returned'],
    },
  };
}

module.exports = {
  STATES,
  sanitizeChatResponse,
  sanitizeReviewResponse,
  sanitizeSecurityResponse,
  sanitizePerformanceResponse,
  sanitizePatchResponse,
  sanitizeExplainResponse,
  sanitizePrReviewResponse,
  sanitizeGeneratedCodeResponse,
  verifyLine,
};
