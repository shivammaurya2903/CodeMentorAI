import React, { useEffect, useState } from 'react';
import { BarChart3, RefreshCw, Save } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

export function AnalyticsPage() {
  return (
    <V2Page
      title="Usage Analytics & Budgets"
      description="Actual recorded provider usage, latency, status and token counts. Costs are shown only when a pricing table is configured; budgets are enforced before AI provider calls."
      badge={<Badge variant="info" size="sm" icon={BarChart3}>Recorded usage</Badge>}
      requireRepository={false}
    >
      {(repoState) => <AnalyticsBody repository={repoState.repository} />}
    </V2Page>
  );
}

function BudgetEditor({ scopeType, scopeId, period, budget, usage, onSaved, repositoryId }) {
  const [maxRequests, setMaxRequests] = useState(budget?.maxRequests ?? '');
  const [maxTokens, setMaxTokens] = useState(budget?.maxTokens ?? '');
  const [enabled, setEnabled] = useState(budget?.enabled ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setMaxRequests(budget?.maxRequests ?? '');
    setMaxTokens(budget?.maxTokens ?? '');
    setEnabled(budget?.enabled ?? true);
  }, [budget?.maxRequests, budget?.maxTokens, budget?.enabled, scopeType, period, scopeId]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await v2.analytics.setBudget({
        repositoryId: scopeType === 'REPOSITORY' ? repositoryId || scopeId : null,
        period,
        maxRequests: maxRequests === '' ? null : Number(maxRequests),
        maxTokens: maxTokens === '' ? null : Number(maxTokens),
        enabled,
      });
      await onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ padding: '0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Badge variant="neutral" size="sm">{scopeType}</Badge>
        <Badge variant="neutral" size="sm">{period}</Badge>
        <Badge variant={usage?.exceeded ? 'danger' : budget?.enabled ? 'success' : 'neutral'} size="sm">
          {usage?.exceeded ? `exceeded (${usage.exceededReasons?.join(', ')})` : budget?.enabled ? 'enforced' : 'not enforced'}
        </Badge>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
          used {usage?.usage?.requests ?? 0} requests · {usage?.usage?.tokens ?? 0} tokens this {period.toLowerCase()} period
        </span>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
          Max requests
          <input type="number" min="1" value={maxRequests} onChange={(event) => setMaxRequests(event.target.value)} placeholder="unlimited"
            style={{ width: '130px', padding: '0.4rem 0.5rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--bg-subtle)', color: 'var(--text)' }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
          Max tokens
          <input type="number" min="1" value={maxTokens} onChange={(event) => setMaxTokens(event.target.value)} placeholder="unlimited"
            style={{ width: '150px', padding: '0.4rem 0.5rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--bg-subtle)', color: 'var(--text)' }} />
        </label>
        <label style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', fontSize: 'var(--text-sm)', color: 'var(--text)' }}>
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Enabled
        </label>
        <Button variant="primary" size="sm" icon={Save} isLoading={saving} onClick={save}>Save budget</Button>
      </div>
      {error && <InlineNotice variant="warning" title="Budget not saved">{error}</InlineNotice>}
    </div>
  );
}

function AnalyticsBody({ repository }) {
  const [overview, setOverview] = useState(null);
  const [usage, setUsage] = useState(null);
  const [budgets, setBudgets] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewData, usageData, budgetData] = await Promise.all([
        v2.analytics.overview(),
        v2.analytics.usage(),
        v2.analytics.budgets(repository?.id).catch(() => null),
      ]);
      setOverview(overviewData?.overview || null);
      setUsage(usageData?.usage || null);
      setBudgets(budgetData);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [repository?.id]);

  if (loading && !overview) return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="140px" /><Skeleton height="320px" /></div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={load}>Refresh</Button>
      </div>
      {error && <InlineNotice variant="warning" title="Analytics unavailable">{error}</InlineNotice>}

      {overview && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem' }}>
            <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>AI REQUESTS (WINDOW)</div><div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>{overview.aiUsage?.requests ?? 0}</div></Card>
            <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>INPUT TOKENS</div><div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>{overview.aiUsage?.inputTokens ?? 0}</div></Card>
            <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>OUTPUT TOKENS</div><div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>{overview.aiUsage?.outputTokens ?? 0}</div></Card>
            <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>ESTIMATED COST</div><div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>${overview.aiUsage?.estimatedCost ?? 0}</div></Card>
          </div>
          <InlineNotice variant="info" title="Cost provenance">{overview.aiUsage?.costNote}</InlineNotice>
          <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <strong style={{ color: 'var(--text)' }}>Breakdown</strong>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', fontSize: 'var(--text-sm)' }}>
              {Object.entries(overview.aiUsage?.byProvider || {}).map(([provider, stats]) => (
                <span key={provider}><strong style={{ color: 'var(--text)' }}>{provider}</strong>: {stats.requests} req · {stats.inputTokens} in / {stats.outputTokens} out</span>
              ))}
              {Object.keys(overview.aiUsage?.byProvider || {}).length === 0 && <span style={{ color: 'var(--text-muted)' }}>No AI provider usage recorded yet.</span>}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {Object.entries(overview.aiUsage?.byTask || {}).map(([task, count]) => <Badge key={task} variant="neutral" size="sm">{task}: {count}</Badge>)}
              {Object.entries(overview.aiUsage?.byStatus || {}).map(([status, count]) => <Badge key={status} variant={status === 'ok' ? 'success' : 'warning'} size="sm">{status}: {count}</Badge>)}
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
              Window: {overview.window?.from ? new Date(overview.window.from).toLocaleDateString() : '?'} – {overview.window?.to ? new Date(overview.window.to).toLocaleDateString() : '?'} · prompts, source code and API keys are never logged here.
            </div>
          </Card>
        </>
      )}

      {budgets && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <strong style={{ color: 'var(--text)' }}>Usage budgets</strong>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>{budgets.note}</span>
          {(budgets.budgets || []).map((entry) => (
            <BudgetEditor
              key={`${entry.scopeType}-${entry.scopeId}-${entry.period}`}
              scopeType={entry.scopeType}
              scopeId={entry.scopeId}
              period={entry.period}
              budget={entry.budget}
              usage={entry}
              repositoryId={repository?.id}
              onSaved={load}
            />
          ))}
          {!repository && <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Select a repository to configure repository-scoped budgets.</span>}
        </Card>
      )}

      {usage && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', overflowX: 'auto' }}>
          <strong style={{ color: 'var(--text)' }}>Recent AI usage ({usage.rows?.length || 0})</strong>
          {(!usage.rows || usage.rows.length === 0) ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No usage records yet.</span>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--text-sm)' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>
                  <th style={{ padding: '0.4rem' }}>Time</th><th style={{ padding: '0.4rem' }}>Provider / model</th><th style={{ padding: '0.4rem' }}>Task</th><th style={{ padding: '0.4rem' }}>Tokens</th><th style={{ padding: '0.4rem' }}>Latency</th><th style={{ padding: '0.4rem' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {usage.rows.slice(0, 50).map((row) => (
                  <tr key={row.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '0.4rem', color: 'var(--text-muted)' }}>{new Date(row.createdAt).toLocaleString()}</td>
                    <td style={{ padding: '0.4rem', color: 'var(--text)' }}>{row.provider} / {row.model}</td>
                    <td style={{ padding: '0.4rem', color: 'var(--text)' }}>{row.taskType}</td>
                    <td style={{ padding: '0.4rem', color: 'var(--text-muted)' }}>{row.inputTokens} / {row.outputTokens}</td>
                    <td style={{ padding: '0.4rem', color: 'var(--text-muted)' }}>{row.latencyMs} ms</td>
                    <td style={{ padding: '0.4rem' }}><Badge variant={row.status === 'ok' ? 'success' : 'warning'} size="sm">{row.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </div>
  );
}

export default AnalyticsPage;
