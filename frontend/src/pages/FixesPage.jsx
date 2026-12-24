import React, { useEffect, useState } from 'react';
import { Wrench, RefreshCw, CheckCircle2, ShieldCheck, GitPullRequest, XCircle } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  const state = error?.state || error?.data?.state;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

function statusVariant(status) {
  if (status === 'PASSED') return 'success';
  if (status === 'FAILED') return 'danger';
  if (status === 'UNSUPPORTED') return 'neutral';
  return 'warning';
}

function stateVariant(state) {
  if (['tests_passed', 'approved', 'applied'].includes(state)) return 'success';
  if (['syntax_validated', 'not_validated', 'proposed'].includes(state)) return 'warning';
  if (['failed', 'rejected', 'tests_failed'].includes(state)) return 'danger';
  return 'neutral';
}

function DiffLines({ diff }) {
  if (!diff) return <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No diff content (proposal was unchanged or unavailable).</span>;
  return (
    <pre style={{ margin: 0, padding: '0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border)', overflowX: 'auto', fontSize: 'var(--text-xs)', lineHeight: 1.6 }}>
      {String(diff).split('\n').map((line, index) => {
        let color = 'var(--text-muted)';
        let background = 'transparent';
        if (line.startsWith('+') && !line.startsWith('+++')) { color = 'var(--success)'; background = 'rgba(34, 197, 94, 0.08)'; }
        else if (line.startsWith('-') && !line.startsWith('---')) { color = 'var(--danger)'; background = 'rgba(239, 68, 68, 0.08)'; }
        else if (line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) { color = 'var(--primary)'; }
        return <div key={index} style={{ color, background, whiteSpace: 'pre-wrap' }}>{line || ' '}</div>;
      })}
    </pre>
  );
}

export function FixesPage() {
  return (
    <V2Page
      title="Fix & Verification Center"
      description="Proposed patches bound to indexed snapshots. Verification distinguishes static syntax checks from executed tests; approval and GitHub pull request creation require explicit actions."
      badge={<Badge variant="warning" size="sm" icon={Wrench}>Verified states only</Badge>}
    >
      {(repoState) => <FixesBody repository={repoState.repository} />}
    </V2Page>
  );
}

function FixesBody({ repository }) {
  const [proposals, setProposals] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null);

  const [findings, setFindings] = useState([]);
  const [form, setForm] = useState({ filePath: '', findingId: '', issueDescription: '', requestedFix: '' });
  const [generating, setGenerating] = useState(false);

  const [prConfirm, setPrConfirm] = useState(false);
  const [baseBranch, setBaseBranch] = useState(repository.defaultBranch || 'main');
  const [prResult, setPrResult] = useState(null);

  const loadProposals = async (status = statusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const data = await v2.fixes.proposals({ repositoryId: repository.id, status: status || undefined, limit: 50 });
      setProposals(data.proposals || []);
      setTotal(data.total || 0);
      if (selected) {
        const updated = (data.proposals || []).find((item) => item.id === selected.id);
        if (updated) setSelected(updated);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelected(null);
    setPrResult(null);
    setNotice(null);
    setBaseBranch(repository.defaultBranch || 'main');
    loadProposals();
    v2.security.findings({ repositoryId: repository.id, limit: 50 }).then((data) => setFindings(data.findings || [])).catch(() => setFindings([]));
  }, [repository.id]);

  useEffect(() => { if (selected) setPrConfirm(false); }, [selected?.id]);

  const openProposal = async (id) => {
    setSelected(null);
    setPrResult(null);
    setDetailLoading(true);
    setNotice(null);
    try {
      const data = await v2.fixes.proposal(id);
      setSelected({ ...data.proposal, verification: data.verification });
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Proposal unavailable', message: errorText(err) });
    } finally {
      setDetailLoading(false);
    }
  };

  const runAction = async (label, fn) => {
    setBusy(label);
    setNotice(null);
    try {
      const result = await fn();
      if (result?.proposal) setSelected({ ...result.proposal, verification: result.verification || result.proposal.verification });
      await loadProposals();
      return result;
    } catch (err) {
      setNotice({ variant: 'warning', title: `${label} did not complete`, message: errorText(err) });
      return null;
    } finally {
      setBusy('');
    }
  };

  const handleGenerate = async (event) => {
    event.preventDefault();
    if (!form.filePath.trim()) {
      setNotice({ variant: 'warning', title: 'File path required', message: 'Enter the repository-relative path of the file to patch.' });
      return;
    }
    setGenerating(true);
    setNotice(null);
    try {
      const result = await v2.fixes.generate({
        repositoryId: repository.id,
        filePath: form.filePath.trim(),
        findingId: form.findingId || undefined,
        issueDescription: form.issueDescription || 'Improve code safely',
        requestedFix: form.requestedFix || form.issueDescription || 'Improve code safely',
      });
      setNotice({
        variant: result.changed === false ? 'warning' : 'success',
        title: result.changed === false ? 'No patch produced' : 'Patch proposal generated',
        message: `Proposal ${result.proposalId} · verification: ${result.verification?.state || 'unknown'}. ${result.validation?.message || ''}`,
      });
      await loadProposals();
      await openProposal(result.proposalId);
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Patch generation not completed', message: errorText(err) });
    } finally {
      setGenerating(false);
    }
  };

  const handleVerify = async () => {
    if (!selected) return;
    const result = await runAction('Verification', () => v2.fixes.verify(selected.id));
    if (result?.verification) {
      setNotice({
        variant: result.verification.state === 'syntax_validated' ? 'warning' : result.verification.state === 'tests_passed' ? 'success' : 'info',
        title: `Verification state: ${result.verification.state}`,
        message: result.verification.note,
      });
    }
  };

  const handleApprove = async (approve) => {
    if (!selected) return;
    const result = await runAction(approve ? 'Approval' : 'Rejection', () => v2.fixes.approve(selected.id, approve));
    if (result) {
      setNotice({ variant: approve ? 'success' : 'info', title: approve ? 'Proposal approved' : 'Proposal rejected', message: approve ? 'The proposal is approved. Creating a GitHub pull request still requires explicit confirmation.' : 'The proposal was marked rejected.' });
    }
  };

  const handlePr = async () => {
    if (!selected || !prConfirm) return;
    setBusy('GitHub pull request');
    setNotice(null);
    setPrResult(null);
    try {
      const result = await v2.fixes.githubPr(selected.id, 'CREATE_PULL_REQUEST', baseBranch || undefined);
      setPrResult(result.pullRequest);
      setNotice({ variant: 'success', title: 'Pull request created', message: `Opened ${result.pullRequest.url} on branch ${result.pullRequest.branch}.` });
      await loadProposals();
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Pull request not created', message: errorText(err) });
    } finally {
      setBusy('');
    }
  };

  const verification = selected?.verification || null;
  const checks = selected?.checks || [];
  const statuses = selected?.status || '';
  const canApprove = selected && statuses !== 'REJECTED' && !(verification?.failedChecks?.length > 0);
  const canCreatePr = selected && statuses === 'ACCEPTED' && verification?.syntax === 'PASSED' && !(verification?.failedChecks?.length > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <strong style={{ color: 'var(--text)' }}>Generate a patch proposal</strong>
        <form onSubmit={handleGenerate} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
          <select
            aria-label="Link finding"
            value={form.findingId}
            onChange={(event) => {
              const finding = findings.find((item) => item.id === event.target.value);
              setForm((prev) => ({
                ...prev,
                findingId: event.target.value,
                filePath: finding?.filePath || prev.filePath,
                issueDescription: finding?.title || prev.issueDescription,
                requestedFix: finding?.recommendation || prev.requestedFix,
              }));
            }}
            style={{ padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
          >
            <option value="">No linked finding (manual)</option>
            {findings.map((finding) => (
              <option key={finding.id} value={finding.id}>[{finding.severity}] {finding.title}{finding.filePath ? ` — ${finding.filePath}` : ''}</option>
            ))}
          </select>
          <input
            value={form.filePath}
            onChange={(event) => setForm((prev) => ({ ...prev, filePath: event.target.value }))}
            placeholder="Repository-relative file path (e.g. src/app.js)"
            aria-label="File path"
            style={{ padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
          />
          <input
            value={form.issueDescription}
            onChange={(event) => setForm((prev) => ({ ...prev, issueDescription: event.target.value }))}
            placeholder="Issue description"
            aria-label="Issue description"
            style={{ padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
          />
          <input
            value={form.requestedFix}
            onChange={(event) => setForm((prev) => ({ ...prev, requestedFix: event.target.value }))}
            placeholder="Requested fix"
            aria-label="Requested fix"
            style={{ padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
          />
          <Button type="submit" variant="primary" size="sm" icon={Wrench} isLoading={generating}>Generate proposal</Button>
        </form>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
          Patch generation uses the policy-controlled AI gateway. If AI is disabled or consent is missing, no proposal is fabricated.
        </span>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 360px) minmax(0, 1fr)', gap: '1rem', alignItems: 'start' }}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '720px', overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
            <strong style={{ color: 'var(--text)' }}>Proposals ({total})</strong>
            <Button variant="ghost" size="sm" icon={RefreshCw} isLoading={loading} onClick={() => loadProposals()} />
          </div>
          <select
            aria-label="Filter proposal status"
            value={statusFilter}
            onChange={(event) => { setStatusFilter(event.target.value); loadProposals(event.target.value); }}
            style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
          >
            <option value="">All statuses</option>
            {['PROPOSED', 'ACCEPTED', 'REJECTED', 'APPLIED', 'EXPORTED'].map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          {error && <InlineNotice variant="warning" title="Proposals unavailable">{error}</InlineNotice>}
          {proposals.length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No patch proposals yet. Generate one from a finding above or from the Security Center.</span>
          ) : proposals.map((proposal) => (
            <button
              key={proposal.id}
              type="button"
              onClick={() => openProposal(proposal.id)}
              style={{
                textAlign: 'left',
                cursor: 'pointer',
                padding: '0.65rem',
                borderRadius: 'var(--radius-md)',
                border: selected?.id === proposal.id ? '1px solid var(--primary)' : '1px solid var(--border)',
                backgroundColor: selected?.id === proposal.id ? 'var(--primary-subtle)' : 'var(--surface-subtle)',
                color: 'var(--text)',
              }}
            >
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <Badge variant={proposal.status === 'ACCEPTED' ? 'success' : proposal.status === 'REJECTED' ? 'danger' : 'neutral'} size="sm">{proposal.status}</Badge>
                <Badge variant={stateVariant(proposal.verification?.state)} size="sm">{proposal.verification?.state || 'not_validated'}</Badge>
                <Badge variant="neutral" size="sm">risk {proposal.risk}</Badge>
              </div>
              <div style={{ fontSize: 'var(--text-sm)', marginTop: '0.3rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><code>{proposal.filePath}</code></div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{new Date(proposal.createdAt).toLocaleString()}</div>
            </button>
          ))}
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minWidth: 0 }}>
          {detailLoading && <Skeleton height="300px" />}
          {!detailLoading && !selected && (
            <EmptyState icon={Wrench} title="Select a proposal" description="Inspect the unified diff, verification checks and approval state of a proposal. Proposals are never applied or pushed automatically." />
          )}
          {selected && (
            <>
              <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <strong style={{ color: 'var(--text)', fontSize: 'var(--text-lg)' }}>{selected.filePath}</strong>
                  <Badge variant={selected.status === 'ACCEPTED' ? 'success' : selected.status === 'REJECTED' ? 'danger' : 'neutral'} size="sm">{selected.status}</Badge>
                  <Badge variant={stateVariant(verification?.state)} size="sm">verification: {verification?.state || 'not_validated'}</Badge>
                  <Badge variant="neutral" size="sm">risk: {selected.risk}</Badge>
                </div>
                <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>{selected.reason || 'No rationale recorded.'}</p>
                {verification && (
                  <InlineNotice variant={verification.fullyVerified ? 'success' : verification.failedChecks?.length ? 'danger' : 'warning'} title={`Verification: ${verification.state}`}>
                    {verification.note} {verification.fullyVerified ? '' : 'This is not a fully verified fix.'}
                  </InlineNotice>
                )}
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <Button variant="primary" size="sm" icon={ShieldCheck} isLoading={busy === 'Verification'} onClick={handleVerify}>Verify patch</Button>
                  <Button variant="success" size="sm" icon={CheckCircle2} disabled={!canApprove || Boolean(busy)} isLoading={busy === 'Approval'} onClick={() => handleApprove(true)}>Approve</Button>
                  <Button variant="dangerSubtle" size="sm" icon={XCircle} disabled={statuses === 'REJECTED' || Boolean(busy)} isLoading={busy === 'Rejection'} onClick={() => handleApprove(false)}>Reject</Button>
                </div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                  proposal id {selected.id} · snapshot {String(selected.snapshotId || '').slice(0, 10)} · created {new Date(selected.createdAt).toLocaleString()}
                  {selected.approvedAt ? ` · approved ${new Date(selected.approvedAt).toLocaleString()}` : ''}
                </div>
              </Card>

              <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <strong style={{ color: 'var(--text)' }}>Verification checks</strong>
                {checks.length === 0 ? <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No checks recorded yet.</span> : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    {checks.map((check) => (
                      <div key={check.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <Badge variant={statusVariant(check.status)} size="sm">{check.status}</Badge>
                          <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>{check.checkType}</strong>
                          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>{new Date(check.createdAt).toLocaleString()}</span>
                        </div>
                        {check.output && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>{check.output}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {selected.executions?.length > 0 && (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                    Isolated executions recorded: {selected.executions.length} · latest runner {selected.executions[0].runner} ({selected.executions[0].status})
                  </div>
                )}
              </Card>

              <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <strong style={{ color: 'var(--text)' }}>Proposed diff (preview only — not applied)</strong>
                <DiffLines diff={selected.diff} />
              </Card>

              <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><GitPullRequest size={16} style={{ color: 'var(--primary)' }} /> Create GitHub pull request</strong>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                  Requires an approved proposal, passed static syntax validation, an active installation with contents:write and pull_requests:write permissions, and explicit confirmation. No changes are pushed to the default branch.
                </p>
                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    value={baseBranch}
                    onChange={(event) => setBaseBranch(event.target.value)}
                    aria-label="Base branch"
                    placeholder="Base branch"
                    style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)', width: '160px' }}
                  />
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: 'var(--text-sm)', color: 'var(--text)' }}>
                    <input type="checkbox" checked={prConfirm} disabled={!canCreatePr} onChange={(event) => setPrConfirm(event.target.checked)} />
                    I approve opening a pull request with this patch
                  </label>
                  <Button variant="primary" size="sm" icon={GitPullRequest} disabled={!canCreatePr || !prConfirm} isLoading={busy === 'GitHub pull request'} onClick={handlePr}>
                    Open pull request
                  </Button>
                </div>
                {!canCreatePr && (
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                    Approve the proposal and verify syntax before creating a pull request.{verification?.failedChecks?.length ? ` Failed checks: ${verification.failedChecks.join(', ')}.` : ''}
                  </span>
                )}
                {prResult && (
                  <InlineNotice variant="success" title="Pull request created">
                    <a href={prResult.url} target="_blank" rel="noreferrer">{prResult.url}</a> · branch {prResult.branch}
                  </InlineNotice>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default FixesPage;
