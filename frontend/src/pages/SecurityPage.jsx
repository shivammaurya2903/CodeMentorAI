import React, { useCallback, useEffect, useState } from 'react';
import { Shield, RefreshCw, Wrench, Play, Filter } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';
import { pollJob } from '../utils/jobs';

const LIFECYCLE_ACTIONS = [
  { value: 'confirmed', label: 'Confirm', variant: 'secondary' },
  { value: 'false_positive', label: 'False positive', variant: 'secondary' },
  { value: 'accepted_risk', label: 'Accept risk', variant: 'secondary' },
  { value: 'fixed', label: 'Mark fixed', variant: 'success' },
  { value: 'reopened', label: 'Reopen', variant: 'secondary' },
];

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

function severityVariant(severity) {
  if (severity === 'critical') return 'danger';
  if (severity === 'high') return 'warning';
  if (severity === 'medium') return 'info';
  return 'neutral';
}

function classificationVariant(classification) {
  if (classification === 'complete') return 'success';
  if (classification === 'no_findings') return 'info';
  if (classification === 'partial_scan') return 'warning';
  if (classification === 'scan_failed') return 'danger';
  return 'neutral';
}

export function SecurityPage() {
  return (
    <V2Page
      title="Security Center"
      description="Deterministic security findings with lifecycle management, evidence detail and honest scan coverage. A scan with zero findings is never presented as proof the repository is secure."
      badge={<Badge variant="danger" size="sm" icon={Shield}>Finding lifecycle</Badge>}
    >
      {(repoState) => <SecurityCenterBody repository={repoState.repository} />}
    </V2Page>
  );
}

function SecurityCenterBody({ repository }) {
  const [summary, setSummary] = useState(null);
  const [tools, setTools] = useState(null);
  const [findingsData, setFindingsData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [filters, setFilters] = useState({ severity: '', status: '', groupBy: '' });
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [fixing, setFixing] = useState(false);

  const loadFindings = useCallback(async (nextFilters = filters) => {
    try {
      const data = await v2.security.findings({
        repositoryId: repository.id,
        limit: 100,
        severity: nextFilters.severity || undefined,
        status: nextFilters.status || undefined,
        groupBy: nextFilters.groupBy || undefined,
      });
      setFindingsData(data);
    } catch (err) {
      setError(errorText(err));
    }
  }, [repository.id, filters.severity, filters.status, filters.groupBy]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [summaryData, toolData] = await Promise.all([
        v2.security.summary(repository.id),
        v2.security.tools().catch(() => null),
      ]);
      setSummary(summaryData);
      setTools(toolData);
      await loadFindings(filters);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [repository.id, loadFindings, filters]);

  useEffect(() => {
    setSelectedId(null);
    setDetail(null);
    loadAll();
  }, [repository.id]);

  useEffect(() => {
    if (!loading) loadFindings(filters);
  }, [filters.severity, filters.status, filters.groupBy]);

  const runScan = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const started = await v2.security.runScan(repository.id, ['SECURITY', 'DEPENDENCIES']);
      setNotice({ variant: 'info', title: 'Scan queued', message: `Job ${started.jobId} queued for snapshot ${String(started.snapshotId || '').slice(0, 8)}. Polling for completion…` });
      const outcome = await pollJob(() => v2.repositories.scanJob(repository.id, started.jobId));
      if (outcome.timedOut) {
        setNotice({ variant: 'warning', title: 'Scan still running', message: `Job ${started.jobId} did not finish within the polling window. Refresh later to see results.` });
      } else if (outcome.state === 'completed') {
        setNotice({ variant: 'success', title: 'Scan completed', message: 'Findings and coverage have been refreshed.' });
        await loadAll();
      } else {
        setNotice({ variant: 'danger', title: 'Scan failed', message: outcome.job?.failedReason || 'The background scan job failed.' });
        await loadAll();
      }
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Scan could not be started', message: errorText(err) });
    } finally {
      setScanning(false);
    }
  };

  const openFinding = async (id) => {
    if (selectedId === id) {
      setSelectedId(null);
      setDetail(null);
      return;
    }
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await v2.security.finding(id);
      setDetail(data);
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Finding detail unavailable', message: errorText(err) });
    } finally {
      setDetailLoading(false);
    }
  };

  const updateStatus = async (findingId, status) => {
    setUpdating(true);
    setNotice(null);
    try {
      await v2.security.updateStatus(findingId, status, '');
      setNotice({ variant: 'success', title: 'Finding updated', message: `Status changed to ${status}.` });
      await loadFindings(filters);
      if (selectedId === findingId) {
        const data = await v2.security.finding(findingId);
        setDetail(data);
      }
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Status update failed', message: errorText(err) });
    } finally {
      setUpdating(false);
    }
  };

  const generateFix = async (finding) => {
    if (!finding.filePath) {
      setNotice({ variant: 'warning', title: 'No file path', message: 'This finding has no verified file path to patch.' });
      return;
    }
    setFixing(true);
    setNotice(null);
    try {
      const result = await v2.fixes.generate({
        repositoryId: repository.id,
        filePath: finding.filePath,
        findingId: finding.id,
        issueDescription: finding.title,
        requestedFix: finding.recommendation || finding.title,
      });
      setNotice({
        variant: result.changed === false ? 'warning' : 'success',
        title: result.changed === false ? 'No patch produced' : 'Patch proposal created',
        message: `Proposal ${result.proposalId} · verification: ${result.verification?.state || 'unknown'}. Open the Fix & Verification Center to verify and approve it.`,
      });
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Fix generation not completed', message: errorText(err) });
    } finally {
      setFixing(false);
    }
  };

  const findings = findingsData?.findings || [];
  const counts = findingsData?.counts || {};
  const groups = findingsData?.groups || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="primary" size="sm" icon={Play} isLoading={scanning} onClick={runScan}>Run security scan</Button>
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={loadAll}>Refresh</Button>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>Scan uses bounded indexed excerpts plus external tools when enabled and available.</span>
      </div>

      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}
      {error && <ErrorState title="Security data unavailable" message={error} onRetry={loadAll} />}

      {loading && !summary ? (
        <Skeleton height="180px" borderRadius="var(--radius-lg)" />
      ) : summary && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <strong style={{ color: 'var(--text)', fontSize: 'var(--text-lg)' }}>Scan assurance</strong>
            <Badge variant={classificationVariant(summary.classification)} size="sm">{summary.classification.replace('_', ' ')}</Badge>
            {summary.latestScan && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>latest scan {new Date(summary.latestScan.createdAt).toLocaleString()} · status {summary.latestScan.status}</span>}
          </div>
          <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>{summary.reason}</p>
          <p style={{ color: 'var(--text-dim)', fontSize: 'var(--text-xs)' }}>{summary.assurance}</p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
            <span>Total findings: <strong style={{ color: 'var(--text)' }}>{summary.counts?.total ?? 0}</strong></span>
            {Object.entries(summary.counts?.bySeverity || {}).map(([key, value]) => (
              <span key={key}>{key}: <strong style={{ color: 'var(--text)' }}>{value}</strong></span>
            ))}
          </div>
          {summary.latestScan?.coverage && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              Coverage: {summary.latestScan.coverage.filesScanned ?? 0}/{summary.latestScan.coverage.filesAvailable ?? 0} files
              {summary.latestScan.coverage.excerptOnly ? ' · excerpt-only' : ''}
              {summary.latestScan.coverage.truncated ? ' · truncated' : ''}
              {summary.latestScan.coverage.toolStatuses ? Object.entries(summary.latestScan.coverage.toolStatuses).map(([name, tool]) => ` · ${name}: ${tool.status}${tool.reason ? ` (${tool.reason})` : ''}`).join('') : ''}
            </div>
          )}
        </Card>
      )}

      {tools && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>External security tools</strong>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            {Object.values(tools.tools || {}).map((tool) => (
              <div key={tool.tool} style={{ padding: '0.5rem 0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: 'var(--text-sm)' }}>
                <strong style={{ color: 'var(--text)' }}>{tool.label || tool.tool}</strong>{' '}
                <Badge variant={tool.status === 'available' ? 'success' : tool.status === 'disabled' ? 'neutral' : 'warning'} size="sm">{tool.status}</Badge>
                {tool.reason && <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>{tool.reason}</div>}
                {tool.version && tool.status === 'available' && <div style={{ color: 'var(--text-dim)', fontSize: 'var(--text-xs)' }}>{tool.version}</div>}
              </div>
            ))}
          </div>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
            Tools run in a bounded child process against an explicitly configured workspace copy. Disabled or missing tools are reported honestly and never shown as clean.
          </span>
        </Card>
      )}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <Filter size={16} style={{ color: 'var(--primary)' }} />
          <select aria-label="Severity filter" value={filters.severity} onChange={(event) => setFilters((prev) => ({ ...prev, severity: event.target.value }))}
            style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}>
            <option value="">All severities</option>
            {['critical', 'high', 'medium', 'low', 'info'].map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <select aria-label="Lifecycle filter" value={filters.status} onChange={(event) => setFilters((prev) => ({ ...prev, status: event.target.value }))}
            style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}>
            <option value="">All statuses</option>
            {['new', 'confirmed', 'false_positive', 'accepted_risk', 'fixed', 'reopened'].map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <select aria-label="Group findings" value={filters.groupBy} onChange={(event) => setFilters((prev) => ({ ...prev, groupBy: event.target.value }))}
            style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}>
            <option value="">No grouping</option>
            {['severity', 'cwe', 'owasp', 'file', 'module', 'snapshot', 'scanDate', 'category', 'status'].map((item) => <option key={item} value={item}>Group by {item}</option>)}
          </select>
          <span style={{ marginLeft: 'auto', fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
            {findingsData?.total ?? 0} finding(s){findingsData?.deduplication ? ' · deduplicated by stable finding key' : ''}
          </span>
        </div>

        {groups && (
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {Object.entries(groups).map(([key, value]) => (
              <Badge key={key} variant="neutral" size="sm">{key}: {value}</Badge>
            ))}
          </div>
        )}

        {counts.byLifecycle && Object.keys(counts.byLifecycle).length > 0 && (
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            {Object.entries(counts.byLifecycle).map(([key, value]) => <Badge key={key} variant="neutral" size="sm">{key}: {value}</Badge>)}
          </div>
        )}

        {loading && findings.length === 0 ? (
          <Skeleton height="160px" />
        ) : findings.length === 0 ? (
          <EmptyState icon={Shield} title="No findings match the current filters" description={summary?.classification === 'not_run' ? 'Run a security scan to generate persisted findings.' : 'Findings appear after scans complete. Zero findings in a partial or excerpt-only scan does not mean the repository is secure.'} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {findings.map((finding) => (
              <div key={finding.id} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', overflow: 'hidden' }}>
                <button
                  type="button"
                  onClick={() => openFinding(finding.id)}
                  style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: '0.75rem', color: 'var(--text)' }}
                >
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <Badge variant={severityVariant(finding.severity)} size="sm">{finding.severity}</Badge>
                    <strong>{finding.title}</strong>
                    <Badge variant="neutral" size="sm">{finding.lifecycleStatus}</Badge>
                    {finding.cwe && <Badge variant="neutral" size="sm">{finding.cwe}</Badge>}
                    {finding.owasp && <Badge variant="neutral" size="sm">{finding.owasp}</Badge>}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
                    {finding.filePath || '(no file)'}{finding.startLine ? `:${finding.startLine}` : ''} · category {finding.category} · confidence {finding.confidence} · verification {finding.verificationStatus}
                  </div>
                </button>

                {selectedId === finding.id && (
                  <div style={{ padding: '0.75rem', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                    {detailLoading && <Skeleton height="80px" />}
                    {detail?.finding && (
                      <>
                        {detail.finding.impact && <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}><strong>Impact:</strong> {detail.finding.impact}</p>}
                        {detail.finding.recommendation && <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}><strong>Recommendation:</strong> {detail.finding.recommendation}</p>}
                        {detail.finding.evidence && (
                          <pre style={{ margin: 0, padding: '0.6rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border)', overflowX: 'auto', fontSize: 'var(--text-xs)', color: 'var(--text)' }}>{detail.finding.evidence}</pre>
                        )}
                        {detail.finding.provenance && (
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                            Provenance: analyzer {detail.finding.provenance.analyzer || 'unknown'} · source {detail.finding.provenance.source || 'unknown'} · excerptOnly {String(detail.finding.provenance.excerptOnly)} · verification {detail.finding.verificationStatus}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                          {LIFECYCLE_ACTIONS.map((action) => (
                            <Button key={action.value} variant={action.variant} size="sm" disabled={updating} onClick={() => updateStatus(finding.id, action.value)}>
                              {action.label}
                            </Button>
                          ))}
                          <Button variant="primary" size="sm" icon={Wrench} isLoading={fixing} onClick={() => generateFix(detail.finding)}>
                            Generate fix proposal
                          </Button>
                        </div>
                        {detail.history?.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                            <strong style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}>History</strong>
                            {detail.history.map((event) => (
                              <div key={event.id} style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                                {new Date(event.createdAt).toLocaleString()} — {event.fromStatus || 'new'} → {event.toStatus}{event.note ? ` (${event.note})` : ''}
                              </div>
                            ))}
                          </div>
                        )}
                        {detail.evidence?.length > 0 && (
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                            Stored evidence rows: {detail.evidence.length}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export default SecurityPage;
