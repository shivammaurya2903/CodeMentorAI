import React, { useEffect, useState } from 'react';
import { Scale, RefreshCw, Shield } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

export function DebtPage() {
  return (
    <V2Page
      title="Technical Debt Tracker"
      description="Static debt estimates from indexed snapshots combined with persisted open findings. Scores are heuristic estimates, not measured maintenance cost."
      badge={<Badge variant="warning" size="sm" icon={Scale}>Heuristic estimate</Badge>}
    >
      {(repoState) => <DebtBody repository={repoState.repository} />}
    </V2Page>
  );
}

function DebtBody({ repository }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await v2.repositories.debt(repository.id));
    } catch (err) {
      setError(errorText(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [repository.id]);

  if (loading && !data) return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="120px" /><Skeleton height="300px" /></div>;
  if (error) {
    return (
      <EmptyState
        icon={Scale}
        title="Repository must be indexed before debt analysis"
        description={`${error}. Index this repository in the Repository Workbench first.`}
        action={<Button variant="primary" size="sm" icon={RefreshCw} onClick={load}>Retry</Button>}
      />
    );
  }
  if (!data) return null;
  const debt = data.debt || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={load}>Refresh</Button>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>snapshot {String(data.commitSha || '').slice(0, 10)}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
        <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>DEBT SCORE</div><div style={{ fontSize: 'var(--text-4xl)', fontWeight: 800, color: 'var(--text)' }}>{debt.score ?? 0}<span style={{ fontSize: 'var(--text-lg)', color: 'var(--text-dim)' }}>/100</span></div></Card>
        <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>OPEN FINDINGS</div><div style={{ fontSize: 'var(--text-4xl)', fontWeight: 800, color: 'var(--text)' }}>{debt.openFindings ?? 0}</div></Card>
        <Card><div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>FINDING DEBT POINTS</div><div style={{ fontSize: 'var(--text-4xl)', fontWeight: 800, color: 'var(--text)' }}>{debt.findingDebtPoints ?? 0}</div></Card>
      </div>

      <InlineNotice variant="info" title="Provenance">
        Debt score is derived from deterministic static heuristics over bounded redacted excerpts ({debt.coverage?.filesProcessed ?? 0} files processed; truncated: {String(debt.coverage?.truncated)}). It is not a measured maintenance-effort estimate.
      </InlineNotice>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem' }}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <strong style={{ color: 'var(--text)' }}>Dimension scores</strong>
          {Object.entries(debt.categories || {}).map(([key, value]) => (
            <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)' }}>
                <span style={{ color: 'var(--text-muted)' }}>{key}</span>
                <strong style={{ color: 'var(--text)' }}>{value}</strong>
              </div>
              <div style={{ height: '6px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--surface-hover)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.max(0, Math.min(100, Number(value) || 0))}%`, backgroundColor: 'var(--primary)' }} />
              </div>
            </div>
          ))}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <strong style={{ color: 'var(--text)' }}>Top recommendations</strong>
          {(debt.items || []).length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No recommendations generated.</span>
          ) : (debt.items || []).map((item, index) => (
            <div key={index} style={{ padding: '0.6rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <Badge variant="neutral" size="sm">{item.priority}</Badge>
                <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>{item.title}</strong>
              </div>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.25rem' }}>{item.reason}</p>
            </div>
          ))}
        </Card>
      </div>

      <Card style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <Shield size={18} style={{ color: 'var(--primary)' }} />
        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Review and resolve persisted findings in the Security Center.</span>
        <Button variant="secondary" size="sm" onClick={() => { window.location.href = `/security?repo=${repository.id}`; }}>Open Security Center</Button>
      </Card>
    </div>
  );
}

export default DebtPage;
