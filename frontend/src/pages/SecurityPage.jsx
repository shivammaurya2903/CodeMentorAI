import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Shield, ShieldAlert, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react';
import { githubService } from '../services/githubService';
import { getRepoFromSearch } from '../utils/repoSelection';
import { Button } from '../components/ui/Button';
import { Badge, Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState, Skeleton, EmptyState } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { DiffViewer } from '../components/fixes/DiffViewer';

const STATIC_SCAN_EXTENSIONS = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx',
  '.json', '.yml', '.yaml', '.toml', '.ini', '.conf', '.properties',
  '.py', '.go', '.rb', '.php', '.java', '.cs', '.sh', '.bash',
  '.sql', '.xml', '.pem', '.key', '.crt', '.p12', '.pfx',
]);

const STATIC_SCAN_FILENAMES = new Set([
  'dockerfile', 'makefile', 'jenkinsfile', 'procfile', 'gemfile', 'rakefile',
]);

const MAX_STATIC_SCAN_FILES = 50;
const MAX_AI_FILES = 5;
const CONTENT_FETCH_CONCURRENCY = 5;

const PRIORITY_PATTERNS = [
  [/auth|login|session|oauth|jwt|security|secret|token|password|permission|acl/i, 5],
  [/config|settings|\.yml$|\.yaml$|dockerfile/i, 4],
  [/server|app\.|index\.|api|route|controller|middleware|handler|endpoint/i, 3],
  [/db|database|sql|query|model|orm|migration|redis|mongo/i, 3],
  [/package\.json$|requirements|pom\.xml$|go\.mod$|gemfile/i, 2],
  [/test|spec|__tests__|mock|fixture/i, -2],
];

function getPathExtension(filePath = '') {
  const base = filePath.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

function isSupportedScanFile(filePath = '') {
  if (!filePath) return false;

  const segments = filePath.split('/');
  if (segments.some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..')) {
    return false;
  }

  const base = segments[segments.length - 1].toLowerCase();
  if (STATIC_SCAN_FILENAMES.has(base)) return true;
  return STATIC_SCAN_EXTENSIONS.has(getPathExtension(filePath));
}

function priorityScore(filePath = '') {
  return PRIORITY_PATTERNS.reduce(
    (score, [pattern, weight]) => score + (pattern.test(filePath) ? weight : 0),
    0
  );
}

function dedupeFindings(findings = []) {
  const seen = new Set();
  return findings.filter((finding) => {
    const key = `${finding?.file || ''}|${finding?.line || 0}|${finding?.title || ''}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function mapWithConcurrency(items, limit, mapper, onProgress) {
  const results = new Array(items.length);
  let nextIndex = 0;
  let completed = 0;
  const workerCount = Math.min(limit, items.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = await mapper(items[index], index);
      } catch (err) {
        results[index] = { __error: err };
      }
      completed += 1;
      onProgress?.(completed);
    }
  });

  await Promise.all(workers);
  return results;
}

function describeProgress(progress) {
  if (!progress) return 'Preparing security scan...';
  if (progress.phase === 'download') {
    return `Downloading file contents (${progress.current}/${progress.total})...`;
  }
  if (progress.phase === 'static') {
    return `Running static analysis on ${progress.total} files...`;
  }
  if (progress.phase === 'ai') {
    return `Running AI-assisted review (${progress.current}/${progress.total})...`;
  }
  return 'Preparing security scan...';
}

export function SecurityPage() {
  const [searchParams] = useSearchParams();
  const repoParam = getRepoFromSearch(searchParams);
  const scanRequestRef = useRef(0);

  const [loading, setLoading] = useState(false);
  const [findings, setFindings] = useState([]);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [scanSummary, setScanSummary] = useState(null);
  const [scanProgress, setScanProgress] = useState(null);

  // Patch modal state
  const [activePatch, setActivePatch] = useState(null);
  const [generatingPatch, setGeneratingPatch] = useState(false);

  const fetchSecurityAudit = async (repoName) => {
    if (!repoName) return;

    const requestId = scanRequestRef.current + 1;
    scanRequestRef.current = requestId;

    setLoading(true);
    setError(null);
    setNotice(null);
    setFindings([]);
    setScanSummary(null);
    setScanProgress(null);

    try {
      const files = await githubService.getRepoFiles(repoName);
      if (requestId !== scanRequestRef.current) return;

      const supportedFiles = files.filter((file) => isSupportedScanFile(file.path));
      const prioritized = [...supportedFiles].sort(
        (a, b) => priorityScore(b.path) - priorityScore(a.path)
      );
      const staticTargets = prioritized.slice(0, MAX_STATIC_SCAN_FILES);
      const aiTargets = prioritized.slice(0, MAX_AI_FILES);

      const contentByPath = new Map();
      let fetchFailures = 0;

      setScanProgress({ phase: 'download', current: 0, total: staticTargets.length });
      await mapWithConcurrency(
        staticTargets,
        CONTENT_FETCH_CONCURRENCY,
        async (file) => {
          try {
            const content = await githubService.getFileContent(repoName, file.path);
            contentByPath.set(file.path, content);
            return { path: file.path, content };
          } catch {
            fetchFailures += 1;
            return null;
          }
        },
        (completed) => {
          if (requestId === scanRequestRef.current) {
            setScanProgress({ phase: 'download', current: completed, total: staticTargets.length });
          }
        }
      );
      if (requestId !== scanRequestRef.current) return;

      const batchFiles = staticTargets
        .map((file) => {
          const content = contentByPath.get(file.path);
          return content == null ? null : { path: file.path, content };
        })
        .filter(Boolean);

      let allFindings = [];
      let scannedFiles = 0;
      let batchSkipped = 0;

      if (batchFiles.length > 0) {
        setScanProgress({ phase: 'static', current: 0, total: batchFiles.length });
        const batch = await githubService.runBatchStaticSecurityScan(repoName, batchFiles);
        if (requestId !== scanRequestRef.current) return;
        allFindings = Array.isArray(batch?.findings) ? [...batch.findings] : [];
        scannedFiles = Number.isFinite(batch?.scanned) ? batch.scanned : batchFiles.length;
        batchSkipped = Number.isFinite(batch?.skipped) ? batch.skipped : 0;
      }

      let aiAudited = 0;
      let aiFailureMessage = '';
      let aiRateLimited = false;

      for (let i = 0; i < aiTargets.length; i += 1) {
        if (requestId !== scanRequestRef.current) return;
        const file = aiTargets[i];
        const content = contentByPath.get(file.path);
        if (content == null) continue;

        setScanProgress({ phase: 'ai', current: i, total: aiTargets.length });
        try {
          const res = await githubService.runSecurityScan(repoName, content, file.path);
          if (Array.isArray(res?.combinedFindings)) {
            allFindings.push(...res.combinedFindings);
          }
          aiAudited += 1;
        } catch (err) {
          aiFailureMessage = err?.message || 'AI-assisted review failed.';
          aiRateLimited = err?.status === 429 || /rate limit/i.test(aiFailureMessage);
          break;
        }
      }

      if (requestId !== scanRequestRef.current) return;

      setFindings(dedupeFindings(allFindings));
      setScanSummary({
        totalFiles: files.length,
        supportedFiles: supportedFiles.length,
        scannedFiles,
        batchSkipped,
        fetchFailures,
        aiAudited,
        aiTargeted: aiTargets.length,
        staticCap: MAX_STATIC_SCAN_FILES,
        truncated: supportedFiles.length > MAX_STATIC_SCAN_FILES,
      });

      if (aiFailureMessage) {
        setNotice({
          variant: 'warning',
          title: aiRateLimited ? 'AI review rate-limited' : 'AI review incomplete',
          message: `${aiFailureMessage} Static analysis results are still shown.`,
        });
      }
    } catch (err) {
      if (requestId !== scanRequestRef.current) return;
      console.error('Failed to run security audit:', err);
      setError(err.message || 'Security audit failed');
    } finally {
      if (requestId === scanRequestRef.current) {
        setLoading(false);
        setScanProgress(null);
      }
    }
  };

  useEffect(() => {
    if (repoParam) {
      fetchSecurityAudit(repoParam);
    }
  }, [repoParam]);

  const handleGenerateFix = async (finding) => {
    setGeneratingPatch(true);
    try {
      const content = await githubService.getFileContent(repoParam, finding.file);
      const patch = await githubService.generatePatch(
        finding.file,
        content,
        finding.title,
        finding.fix
      );
      setActivePatch(patch);
    } catch (err) {
      setNotice({
        variant: 'danger',
        title: 'Patch generation failed',
        message: err.message || 'Unable to generate a fix preview.',
      });
    } finally {
      setGeneratingPatch(false);
    }
  };

  const coverageVariant = scanSummary && (
    scanSummary.truncated || scanSummary.fetchFailures > 0 || scanSummary.batchSkipped > 0
  ) ? 'warning' : 'info';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <PageHeader
        title="Repository Security Engine"
        description="Detect secret exposures, OWASP vulnerabilities, CORS/CSRF misconfigurations, and dangerous code execution."
        badge={
          <Badge variant="danger" size="sm" icon={Shield}>
            Security & AST Auditor
          </Badge>
        }
        actions={
          repoParam ? (
            <Button variant="secondary" size="md" icon={RefreshCw} isLoading={loading} onClick={() => fetchSecurityAudit(repoParam)}>
              Run Security Audit
            </Button>
          ) : null
        }
      />

      {notice && (
        <InlineNotice
          variant={notice.variant}
          title={notice.title}
          onDismiss={() => setNotice(null)}
        >
          {notice.message}
        </InlineNotice>
      )}

      {scanSummary && !loading && (
        <InlineNotice variant={coverageVariant} title="Scan coverage">
          Scanned <strong>{scanSummary.scannedFiles}</strong> of{' '}
          <strong>{scanSummary.supportedFiles}</strong> supported files ({scanSummary.totalFiles}{' '}
          files in repository). AI-assisted review covered{' '}
          <strong>{scanSummary.aiAudited}</strong>{' '}
          {scanSummary.aiAudited === 1 ? 'priority file' : 'priority files'}.
          {scanSummary.truncated &&
            ` Static scan limited to the first ${scanSummary.staticCap} supported files.`}
          {scanSummary.fetchFailures > 0 &&
            ` ${scanSummary.fetchFailures} file(s) could not be downloaded.`}
          {scanSummary.batchSkipped > 0 &&
            ` ${scanSummary.batchSkipped} file(s) were skipped as too large.`}
        </InlineNotice>
      )}

      {error && <ErrorState title="Security Audit Error" message={error} />}

      {!repoParam ? (
        <EmptyState
          icon={ShieldAlert}
          title="No Repository Selected for Security Audit"
          description="Please select a GitHub repository from the Repo Workbench to trigger an automated security scan."
        />
      ) : loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <InlineNotice variant="info" title="Security audit running">
            {describeProgress(scanProgress)}
          </InlineNotice>
          <Skeleton height="120px" borderRadius="var(--radius-lg)" />
          <Skeleton height="120px" borderRadius="var(--radius-lg)" />
          <Skeleton height="120px" borderRadius="var(--radius-lg)" />
        </div>
      ) : findings.length === 0 ? (
        scanSummary && scanSummary.scannedFiles === 0 ? (
          <InlineNotice variant="warning" title="No scannable files found">
            None of the {scanSummary.totalFiles} repository files matched the supported source and
            configuration file types. Try selecting a repository with application code.
          </InlineNotice>
        ) : (
          <Card
            style={{
              padding: '3rem 2rem',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '0.85rem',
            }}
          >
            <CheckCircle2 size={44} style={{ color: 'var(--success)' }} />
            <h3 style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--fw-bold)', color: 'var(--text)' }}>
              No issues found in scanned files
            </h3>
            <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-md)', maxWidth: '44ch', lineHeight: 'var(--lh-relaxed)' }}>
              {scanSummary
                ? `No critical secrets or high-severity issues were detected in the ${scanSummary.scannedFiles} scanned files. This does not cover files that were skipped or unsupported.`
                : 'No critical secrets or high-severity OWASP vulnerabilities were detected in the scanned files.'}
            </p>
          </Card>
        )
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {findings.map((f, idx) => (
            <Card
              key={idx}
              style={{
                borderLeft: `4px solid ${f.severity === 'critical' ? 'var(--danger)' : 'var(--warning)'}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '1rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <Badge variant={f.severity === 'critical' ? 'danger' : 'warning'} size="sm">
                    {f.severity}
                  </Badge>

                  <h4 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--fw-bold)', margin: 0, color: 'var(--text)' }}>
                    {f.title}
                  </h4>
                </div>

                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                  Confidence: <strong>{f.confidence || 'High'}</strong> | Location: <code style={{ color: 'var(--primary)' }}>{f.file}:{f.line || 1}</code>
                </span>
              </div>

              {f.impact && (
                <p style={{ fontSize: 'var(--text-base)', color: 'var(--text-muted)', margin: 0, lineHeight: 'var(--lh-relaxed)' }}>
                  <strong>Impact:</strong> {f.impact}
                </p>
              )}

              {f.evidence && (
                <div style={{ padding: '0.75rem 1rem', backgroundColor: '#0d1117', color: '#ff7b72', borderRadius: 'var(--radius-md)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-base)', overflowX: 'auto' }}>
                  <code>{f.evidence}</code>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.25rem' }}>
                <span style={{ fontSize: 'var(--text-base)', color: 'var(--text-muted)' }}>
                  <strong>Recommended Fix:</strong> {f.fix}
                </span>

                <Button variant="primary" size="sm" icon={Sparkles} isLoading={generatingPatch} onClick={() => handleGenerateFix(f)}>
                  Fix This Vulnerability
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Diff Viewer Modal */}
      {activePatch && (
        <DiffViewer
          changeRequest={activePatch}
          onApply={() => {
            setNotice({
              variant: 'success',
              title: 'Fix preview applied locally',
              message: 'No changes were pushed to GitHub.',
            });
            setActivePatch(null);
          }}
          onReject={() => setActivePatch(null)}
          onClose={() => setActivePatch(null)}
        />
      )}
    </div>
  );
}
