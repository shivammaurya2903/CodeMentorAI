import React, { useEffect, useState } from 'react';
import { Gauge, RefreshCw, Play, Package, TestTube2 } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';
import { pollJob } from '../utils/jobs';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

export function PerformancePage() {
  return (
    <V2Page
      title="Performance Intelligence"
      description="AST-based static performance findings, dependency inventory and testing maturity. Findings are clearly labelled as static estimates; no benchmark is claimed unless one was actually run."
      badge={<Badge variant="warning" size="sm" icon={Gauge}>Static estimates only</Badge>}
    >
      {(repoState) => <PerformanceBody repository={repoState.repository} />}
    </V2Page>
  );
}

function PerformanceBody({ repository }) {
  const [findings, setFindings] = useState(null);
  const [coverage, setCoverage] = useState(null);
  const [dependencies, setDependencies] = useState(null);
  const [testing, setTesting] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [perf, deps, test] = await Promise.all([
        v2.analysis.performance({ repositoryId: repository.id }),
        v2.analysis.dependencies(repository.id).catch(() => null),
        v2.analysis.testing(repository.id).catch(() => null),
      ]);
      setFindings(perf.findings || []);
      setCoverage(perf.coverage || null);
      setDependencies(deps);
      setTesting(test);
    } catch (err) {
      setError(errorText(err));
      setFindings(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [repository.id]);

  const runScan = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const started = await v2.repositories.scan(repository.id, ['PERFORMANCE', 'DEPENDENCIES', 'TESTS']);
      setNotice({ variant: 'info', title: 'Scan queued', message: `Job ${started.jobId} queued. Polling for completion…` });
      const outcome = await pollJob(() => v2.repositories.scanJob(repository.id, started.jobId));
      if (outcome.state === 'completed') {
        setNotice({ variant: 'success', title: 'Scan completed', message: 'Performance and dependency scan records were updated.' });
        await load();
      } else if (outcome.timedOut) {
        setNotice({ variant: 'warning', title: 'Scan still running', message: 'Refresh later to view updated results.' });
      } else {
        setNotice({ variant: 'danger', title: 'Scan failed', message: outcome.job?.failedReason || 'The background scan job failed.' });
      }
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Scan could not be started', message: errorText(err) });
    } finally {
      setScanning(false);
    }
  };

  if (loading && findings === null && !error) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="120px" /><Skeleton height="320px" /></div>;
  }

  if (error) {
    return (
      <EmptyState
        icon={Gauge}
        title="Repository must be indexed before performance analysis"
        description={`${error}. Index the repository in the Repository Workbench first; static performance analysis reads stored snapshot excerpts.`}
        action={<Button variant="primary" size="sm" icon={RefreshCw} onClick={load}>Retry</Button>}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="primary" size="sm" icon={Play} isLoading={scanning} onClick={runScan}>Run performance scan</Button>
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={load}>Refresh</Button>
      </div>

      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

      <InlineNotice variant="info" title="Static estimates, not benchmarks">
        {coverage?.note || 'These findings are AST/text static estimates. No runtime benchmark was executed.'}
      </InlineNotice>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        <strong style={{ color: 'var(--text)' }}>Performance findings ({findings?.length ?? 0})</strong>
        {!findings || findings.length === 0 ? (
          <EmptyState icon={Gauge} title="No static performance findings" description="No matching AST/text performance patterns were found in the indexed excerpt window. This is not a performance guarantee." />
        ) : (
          findings.map((finding, index) => (
            <div key={finding.ruleId ? `${finding.ruleId}-${finding.filePath}-${finding.line}-${index}` : index} style={{ padding: '0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.3rem' }}>
                <Badge variant={['critical', 'high'].includes(finding.severity) ? 'danger' : finding.severity === 'medium' ? 'warning' : 'neutral'} size="sm">{finding.severity}</Badge>
                <strong style={{ color: 'var(--text)' }}>{finding.title || finding.message}</strong>
                <Badge variant="neutral" size="sm">{finding.ruleId || 'rule'}</Badge>
                <Badge variant="neutral" size="sm">estimate · not measured</Badge>
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                {finding.filePath}{finding.line ? `:${finding.line}` : ''} · confidence {finding.confidenceLabel || finding.confidence}
                {finding.analysisMethod ? ` · analysis: ${finding.analysisMethod}` : ''} · validation {finding.validationStatus}
              </div>
              {finding.evidence && (
                <pre style={{ margin: '0.4rem 0 0', padding: '0.5rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border)', overflowX: 'auto', fontSize: 'var(--text-xs)', color: 'var(--text)' }}>{finding.evidence}</pre>
              )}
              {finding.remediation && <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: '0.35rem' }}>Remediation: {finding.remediation}</p>}
            </div>
          ))
        )}
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem' }}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><Package size={16} style={{ color: 'var(--primary)' }} /> Dependency inventory</strong>
          {dependencies ? (
            <>
              {(dependencies.manifests || []).length === 0 ? (
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No package.json manifests found in indexed excerpts.</span>
              ) : (
                dependencies.manifests.map((manifest) => (
                  <div key={manifest.path} style={{ padding: '0.6rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: 'var(--text-sm)' }}>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <code style={{ color: 'var(--text)' }}>{manifest.path}</code>
                      {manifest.parseStatus !== 'parsed' && <Badge variant="warning" size="sm">{manifest.parseStatus}</Badge>}
                    </div>
                    {manifest.parseStatus === 'parsed' && (
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                        {manifest.name || '(unnamed)'}@{manifest.version || '?'} · dependencies {Object.keys(manifest.dependencies || {}).length} · devDependencies {Object.keys(manifest.devDependencies || {}).length}
                      </div>
                    )}
                  </div>
                ))
              )}
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                {dependencies.coverage?.note}
                {dependencies.latestScan ? ` Latest dependency scan: ${dependencies.latestScan.status} (${new Date(dependencies.latestScan.createdAt).toLocaleString()}).` : ' No dependency scan recorded yet.'}
              </div>
            </>
          ) : (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Dependency inventory unavailable.</span>
          )}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><TestTube2 size={16} style={{ color: 'var(--success)' }} /> Testing maturity</strong>
          {testing ? (
            <>
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}>
                Framework: <strong>{testing.testFramework}</strong> · test files: <strong>{testing.testFilesCount}</strong> · estimated coverage: <strong>{testing.estimatedCoverage}%</strong>
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>{testing.provenance?.note}</div>
              {(testing.untestedModules || []).slice(0, 8).map((item) => (
                <div key={`${item.file}-${item.type}`} style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                  <code style={{ color: 'var(--text)' }}>{item.file}</code> — {item.reason}
                </div>
              ))}
            </>
          ) : (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Testing analysis unavailable.</span>
          )}
        </Card>
      </div>
    </div>
  );
}

export default PerformancePage;
