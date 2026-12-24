import React, { useEffect, useState } from 'react';
import { Settings, RefreshCw, Shield, UserPlus, Trash2, LogOut, Sparkles } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';
import { useGithubAuth } from '../context/GithubAuthContext';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  const state = error?.state || error?.data?.state;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

export function SettingsPage() {
  return (
    <V2Page
      title="Settings"
      description="Account session, AI consent and policy status, external security tools, repository grants and data deletion."
      badge={<Badge variant="neutral" size="sm" icon={Settings}>Access & privacy</Badge>}
      requireRepository={false}
    >
      {(repoState) => <SettingsBody repoState={repoState} />}
    </V2Page>
  );
}

function SettingsBody({ repoState }) {
  const repository = repoState.repository;
  const { user, logout } = useGithubAuth();
  const [aiStatus, setAiStatus] = useState(null);
  const [userConsent, setUserConsent] = useState(null);
  const [repoConsent, setRepoConsent] = useState(null);
  const [repoPolicy, setRepoPolicy] = useState(null);
  const [tools, setTools] = useState(null);
  const [grants, setGrants] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [grantLogin, setGrantLogin] = useState('');
  const [grantRole, setGrantRole] = useState('GRANTEE');
  const [deletionText, setDeletionText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [status, uConsent, tData] = await Promise.all([
        v2.ai.status().catch(() => null),
        v2.ai.consent().catch(() => null),
        v2.security.tools().catch(() => null),
      ]);
      setAiStatus(status);
      setUserConsent(uConsent);
      setTools(tData);
      if (repository) {
        const [rConsent, rPolicy, gData] = await Promise.all([
          v2.ai.consent(repository.id).catch(() => null),
          v2.ai.policy(repository.id).catch(() => null),
          v2.repositories.grants(repository.id).catch(() => null),
        ]);
        setRepoConsent(rConsent);
        setRepoPolicy(rPolicy);
        setGrants(gData?.grants || []);
      } else {
        setRepoConsent(null);
        setRepoPolicy(null);
        setGrants([]);
      }
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Some settings could not be loaded', message: errorText(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [repository?.id]);

  const toggleConsent = async (repositoryId, currentlyGranted) => {
    try {
      const result = await v2.ai.setConsent(repositoryId, !currentlyGranted);
      if (repositoryId) setRepoConsent(result);
      else setUserConsent(result);
      if (repositoryId) setRepoPolicy(await v2.ai.policy(repositoryId).catch(() => null));
      setNotice({ variant: 'success', title: `Consent ${result.status === 'GRANTED' ? 'granted' : 'withdrawn'}`, message: 'Consent is versioned and checked against the current AI policy before any provider call.' });
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Consent update failed', message: errorText(err) });
    }
  };

  const addGrant = async (event) => {
    event.preventDefault();
    if (!repository || !grantLogin.trim()) return;
    try {
      await v2.repositories.addGrant(repository.id, grantLogin.trim(), grantRole);
      setGrantLogin('');
      setNotice({ variant: 'success', title: 'Grant saved', message: `Granted ${grantRole} access to @${grantLogin.trim()}.` });
      const data = await v2.repositories.grants(repository.id);
      setGrants(data.grants || []);
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Grant not saved', message: errorText(err) });
    }
  };

  const revokeGrant = async (grant) => {
    if (!window.confirm(`Revoke access for @${grant.login || grant.userId}? They will lose access to this repository immediately.`)) return;
    try {
      await v2.repositories.revokeGrant(repository.id, grant.userId);
      setNotice({ variant: 'success', title: 'Grant revoked', message: `Access for @${grant.login || grant.userId} was revoked.` });
      const data = await v2.repositories.grants(repository.id);
      setGrants(data.grants || []);
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Grant not revoked', message: errorText(err) });
    }
  };

  const deleteRepositoryData = async () => {
    if (!repository || deletionText.trim() !== repository.fullName) {
      setNotice({ variant: 'warning', title: 'Confirmation mismatch', message: 'Type the repository full name exactly to confirm deletion.' });
      return;
    }
    if (!window.confirm(`Delete stored snapshots, findings, patches and chat data for ${repository.fullName}? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      const idempotencyKey = `ui-${Date.now()}`;
      const result = await v2.repositories.deleteData(repository.id, deletionText.trim(), idempotencyKey);
      setDeletionText('');
      setNotice({ variant: 'success', title: 'Repository stored data deleted', message: `Deletion record ${result.deletion?.id || 'created'} · status ${result.deletion?.status || 'unknown'}.` });
      await load();
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Deletion failed', message: errorText(err) });
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !aiStatus && !tools) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="140px" /><Skeleton height="240px" /></div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>Account & session</strong>
          <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={loading} onClick={load}>Refresh</Button>
        </div>
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Signed in as <strong style={{ color: 'var(--text)' }}>@{user?.login}</strong>. Sessions are stored server-side (hashed key, revocable) with CSRF protection.
        </div>
        <div>
          <Button variant="dangerSubtle" size="sm" icon={LogOut} onClick={logout}>Sign out and revoke session</Button>
        </div>
      </Card>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
        <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><Sparkles size={16} style={{ color: 'var(--primary)' }} /> AI provider & consent</strong>
        {aiStatus ? (
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', fontSize: 'var(--text-sm)' }}>
            <Badge variant={aiStatus.enabled ? 'success' : 'neutral'} size="sm">AI {aiStatus.enabled ? 'enabled' : 'disabled'}</Badge>
            <Badge variant={aiStatus.providerConfigured ? 'success' : 'warning'} size="sm">provider: {aiStatus.providerConfigured ? 'configured' : aiStatus.providerState}</Badge>
            <span style={{ color: 'var(--text-muted)' }}>{aiStatus.provider} / {aiStatus.model}</span>
            <Badge variant={aiStatus.pricingConfigured ? 'info' : 'neutral'} size="sm">pricing {aiStatus.pricingConfigured ? 'configured' : 'unavailable'}</Badge>
          </div>
        ) : <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>AI status unavailable.</span>}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>User-scope consent:</span>
          <Badge variant={userConsent?.status === 'GRANTED' ? 'success' : 'neutral'} size="sm">{userConsent?.status || 'unknown'}</Badge>
          <Button variant={userConsent?.status === 'GRANTED' ? 'secondary' : 'primary'} size="sm" onClick={() => toggleConsent(null, userConsent?.status === 'GRANTED')}>
            {userConsent?.status === 'GRANTED' ? 'Withdraw user consent' : 'Grant user consent'}
          </Button>
        </div>

        {repository && (
          <>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Repository-scope consent ({repository.fullName}):</span>
              <Badge variant={repoConsent?.status === 'GRANTED' ? 'success' : 'neutral'} size="sm">{repoConsent?.status || 'unknown'}</Badge>
              <Button variant={repoConsent?.status === 'GRANTED' ? 'secondary' : 'primary'} size="sm" onClick={() => toggleConsent(repository.id, repoConsent?.status === 'GRANTED')}>
                {repoConsent?.status === 'GRANTED' ? 'Withdraw repository consent' : 'Grant repository consent'}
              </Button>
            </div>
            {repoPolicy && (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                Policy evaluation: <strong style={{ color: repoPolicy.allowed ? 'var(--success)' : 'var(--warning)' }}>{repoPolicy.status}</strong>
                {Array.isArray(repoPolicy.reasons) && repoPolicy.reasons.length ? ` — ${repoPolicy.reasons.join('; ')}` : ''}
                {repoPolicy.policyVersion ? ` · policy v${repoPolicy.policyVersion}` : ''}
              </div>
            )}
          </>
        )}
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
          AI is disabled by default. Organization installations deny external AI until an organization-admin policy allows it. Provider failures never silently fall back to another provider.
        </span>
      </Card>

      {repository && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <strong style={{ color: 'var(--text)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}><Shield size={16} style={{ color: 'var(--primary)' }} /> Repository access grants — {repository.fullName}</strong>
          {grants.length === 0 ? <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No active grants were returned (manager access is required to list grants).</span> : grants.map((grant) => (
            <div key={grant.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center', padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', flexWrap: 'wrap' }}>
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}>
                @{grant.login || grant.userId} <Badge variant={grant.role === 'MANAGER' ? 'info' : 'neutral'} size="sm">{grant.role}</Badge>
                <span style={{ color: 'var(--text-dim)', fontSize: 'var(--text-xs)' }}> granted {new Date(grant.grantedAt).toLocaleDateString()}</span>
              </div>
              <Button variant="ghost" size="sm" icon={Trash2} onClick={() => revokeGrant(grant)}>Revoke</Button>
            </div>
          ))}
          <form onSubmit={addGrant} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              value={grantLogin}
              onChange={(event) => setGrantLogin(event.target.value)}
              placeholder="GitHub login (must have signed in before)"
              aria-label="GitHub login to grant"
              style={{ flex: 1, minWidth: '200px', padding: '0.45rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
            />
            <select value={grantRole} onChange={(event) => setGrantRole(event.target.value)} aria-label="Grant role"
              style={{ padding: '0.45rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}>
              <option value="GRANTEE">GRANTEE</option>
              <option value="MANAGER">MANAGER</option>
            </select>
            <Button type="submit" variant="primary" size="sm" icon={UserPlus}>Add grant</Button>
          </form>
        </Card>
      )}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        <strong style={{ color: 'var(--text)' }}>External security tools</strong>
        {tools ? (
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {Object.values(tools.tools || {}).map((tool) => (
              <div key={tool.tool} style={{ padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: 'var(--text-sm)' }}>
                <strong style={{ color: 'var(--text)' }}>{tool.label || tool.tool}</strong>{' '}
                <Badge variant={tool.status === 'available' ? 'success' : tool.status === 'disabled' ? 'neutral' : 'warning'} size="sm">{tool.status}</Badge>
                {tool.reason && <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}> — {tool.reason}</span>}
              </div>
            ))}
          </div>
        ) : <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Tool status unavailable.</span>}
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>Scanner binaries are probed explicitly; missing or disabled tools are never reported as clean scans.</span>
      </Card>

      {repository && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
          <strong style={{ color: 'var(--danger)' }}>Delete stored repository data</strong>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
            Permanently deletes stored snapshots, findings, patch proposals, chat sessions and usage links for {repository.fullName}. Requires manager access and exact name confirmation. GitHub content is not modified.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              value={deletionText}
              onChange={(event) => setDeletionText(event.target.value)}
              placeholder={`Type "${repository.fullName}" to confirm`}
              aria-label="Deletion confirmation"
              style={{ flex: 1, minWidth: '240px', padding: '0.45rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
            />
            <Button variant="danger" size="sm" icon={Trash2} isLoading={deleting} onClick={deleteRepositoryData}>Delete stored data</Button>
          </div>
        </Card>
      )}
    </div>
  );
}

export default SettingsPage;
