import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Sparkles,
  FolderGit2,
  Code,
  Shield,
  Activity,
  ArrowRight,
  Github,
  GitPullRequest,
  Boxes,
  Gauge,
  Wrench,
  GraduationCap,
} from 'lucide-react';
import { useGithubAuth } from '../context/GithubAuthContext';
import { v2 } from '../services/v2';
import { Button } from '../components/ui/Button';
import { Card, Badge } from '../components/ui/Card';
import { GithubConnect } from '../components/github/GithubConnect';
import { InlineNotice } from '../components/ui/InlineNotice';
import { Skeleton, ErrorState } from '../components/ui/EmptyState';
import { withRepo } from '../utils/repoSelection';

function StatCard({ label, value, sublabel, icon: Icon, tone = 'primary' }) {
  return (
    <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 'var(--text-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>{label}</span>
        {Icon && <Icon size={18} style={{ color: `var(--${tone})` }} />}
      </div>
      <div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>{value}</div>
      {sublabel && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{sublabel}</div>}
    </Card>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const { connected, loading: authLoading, login } = useGithubAuth();

  const overviewQuery = useQuery({
    queryKey: ['v2', 'analytics', 'overview'],
    queryFn: () => v2.analytics.overview(),
    enabled: connected && !authLoading,
    retry: 0,
  });

  const overview = overviewQuery.data?.overview || null;

  const workflows = [
    { title: 'Repository Workbench', description: 'Browse authorized repositories, files, snapshots and server-retrieved context.', icon: FolderGit2, to: '/workspace' },
    { title: 'AI Code Review', description: 'Validate review output with explicit states and verified line numbers only.', icon: Code, to: '/review' },
    { title: 'Pull Request Review', description: 'Analyze changed files; posting to GitHub requires explicit approval.', icon: GitPullRequest, to: '/pulls' },
    { title: 'Security Center', description: 'Deterministic findings, finding lifecycle and honest scanner coverage.', icon: Shield, to: '/security' },
    { title: 'Architecture Intelligence', description: 'Dependency graph, circular dependencies, API routes and data models.', icon: Boxes, to: '/architecture' },
    { title: 'Performance Intelligence', description: 'AST-based static performance estimates and dependency inventory.', icon: Gauge, to: '/performance' },
    { title: 'Fix & Verification Center', description: 'Proposed patches with isolated syntax checks and approval gates.', icon: Wrench, to: '/fixes' },
    { title: 'Developer Learning', description: 'Opt-in Error DNA, skills profile and practice exercises.', icon: GraduationCap, to: '/learning' },
  ];

  if (!connected) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--section-gap)' }}>
        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '1.25rem',
            padding: '2.5rem 2.25rem',
            backgroundColor: 'var(--surface)',
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius-2xl)',
            background: 'radial-gradient(circle at top right, rgba(56, 189, 248, 0.12), transparent 50%), var(--surface)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <Badge variant="info" size="md" icon={Sparkles}>
            AI Software Engineering & Repository Intelligence Platform
          </Badge>
          <h1 style={{ fontSize: 'var(--text-4xl)', fontWeight: 800, lineHeight: 1.15, letterSpacing: '-0.03em', maxWidth: '26ch', color: 'var(--text)' }}>
            Understand, secure and improve your repositories with verifiable evidence
          </h1>
          <p style={{ fontSize: 'var(--text-lg)', color: 'var(--text-muted)', maxWidth: '62ch', lineHeight: 1.65 }}>
            Sign in with GitHub to access installation-scoped repositories, immutable snapshots, deterministic security scans,
            verified fix workflows and an AI engineering assistant that only reports what actually ran.
          </p>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
            <Button variant="primary" size="lg" icon={Github} onClick={login}>
              Sign in with GitHub
            </Button>
            <Button variant="secondary" size="lg" icon={Code} onClick={() => navigate('/review')}>
              Open AI Code Review
            </Button>
          </div>
        </section>

        <GithubConnect />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.25rem' }}>
          {workflows.slice(0, 6).map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.to} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <Icon size={22} style={{ color: 'var(--primary)' }} />
                <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, color: 'var(--text)' }}>{item.title}</h3>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{item.description}</p>
              </Card>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
        <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--text)' }}>Overview Dashboard</h1>
        <p style={{ fontSize: 'var(--text-md)', color: 'var(--text-muted)' }}>
          Real counts from your authorized repositories and recorded provider usage. Empty or unavailable data is shown as such, never filled with placeholder metrics.
        </p>
      </div>

      {overviewQuery.isError && (
        <ErrorState
          title="Overview data unavailable"
          message={`${overviewQuery.error?.message || 'Could not load analytics.'} ${overviewQuery.error?.code ? `(${overviewQuery.error.code})` : ''}`}
          onRetry={() => overviewQuery.refetch()}
        />
      )}

      {overviewQuery.isLoading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
          {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} height="110px" borderRadius="var(--radius-lg)" />)}
        </div>
      ) : overviewQuery.isError ? null : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
            <StatCard label="Accessible repositories" value={overview?.accessibleRepositories ?? 0} sublabel="Active grants with active installations" icon={FolderGit2} />
            <StatCard label="Snapshots" value={overview?.snapshots?.total ?? 0} sublabel={`${overview?.snapshots?.truncated ?? 0} truncated`} icon={Boxes} tone="accent" />
            <StatCard label="Findings" value={overview?.findings?.total ?? 0} sublabel={`Critical ${overview?.findings?.bySeverity?.critical ?? 0} · High ${overview?.findings?.bySeverity?.high ?? 0}`} icon={Shield} tone="danger" />
            <StatCard label="Patch proposals" value={overview?.patchProposals?.total ?? 0} sublabel={`Approved ${overview?.patchProposals?.byStatus?.ACCEPTED ?? 0} · Applied ${overview?.patchProposals?.byStatus?.APPLIED ?? 0}`} icon={Wrench} tone="warning" />
            <StatCard label="Scan runs" value={overview?.scanRuns?.total ?? 0} sublabel={`Failed ${overview?.scanRuns?.byStatus?.FAILED ?? 0} · Partial ${overview?.scanRuns?.byStatus?.PARTIAL ?? 0}`} icon={Activity} tone="info" />
            <StatCard label="AI usage requests" value={overview?.aiUsage?.requests ?? 0} sublabel={`${overview?.aiUsage?.inputTokens ?? 0} input / ${overview?.aiUsage?.outputTokens ?? 0} output tokens`} icon={Sparkles} />
          </div>

          <InlineNotice variant="info" title="Usage cost provenance">
            {overview?.aiUsage?.costNote || 'Estimated cost is only computed when a pricing table is configured.'}
          </InlineNotice>
        </>
      )}

      <section style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <h2 style={{ fontSize: 'var(--text-2xl)', fontWeight: 700, color: 'var(--text)' }}>Platform workflows</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem' }}>
          {workflows.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.to} hoverable onClick={() => navigate(withRepo(item.to))} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--primary-subtle)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon size={20} />
                  </div>
                  <ArrowRight size={16} style={{ color: 'var(--text-dim)' }} />
                </div>
                <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, color: 'var(--text)' }}>{item.title}</h3>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{item.description}</p>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
