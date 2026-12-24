import React, { useState } from 'react';
import { Github, RefreshCw, FolderGit2, PlusCircle } from 'lucide-react';
import { Button } from '../ui/Button';
import { InlineNotice } from '../ui/InlineNotice';
import { githubService } from '../../services/githubService';

export function RepoSelector({ state }) {
  const { repositories, repository, setRepository, refetch, isLoading, error } = state;
  const [actionError, setActionError] = useState(null);
  const [installing, setInstalling] = useState(false);

  const handleInstall = async () => {
    setInstalling(true);
    setActionError(null);
    try {
      await githubService.startGitHubInstall('/workspace');
    } catch (err) {
      setActionError(err?.message || 'GitHub App installation is not available in this deployment.');
    } finally {
      setInstalling(false);
    }
  };

  if (error) {
    const message = error?.status === 503
      ? (error?.message || 'V2 repository features need DATABASE_URL (MySQL) and configured GitHub App credentials.')
      : (error?.message || 'Could not load accessible repositories.');
    return (
      <InlineNotice variant="warning" title="Repository list unavailable">
        {message} {error?.code ? `(${error.code})` : ''}
      </InlineNotice>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.75rem',
        flexWrap: 'wrap',
        padding: '0.75rem 1rem',
        backgroundColor: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
      }}
    >
      <FolderGit2 size={18} style={{ color: 'var(--primary)' }} />
      <label htmlFor="repo-selector" style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--text-muted)' }}>
        Repository
      </label>
      <select
        id="repo-selector"
        value={repository?.id || ''}
        onChange={(event) => setRepository(event.target.value)}
        disabled={isLoading || repositories.length === 0}
        style={{
          minWidth: '240px',
          padding: '0.5rem 0.75rem',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-strong)',
          backgroundColor: 'var(--surface-subtle)',
          color: 'var(--text)',
          fontSize: 'var(--text-base)',
        }}
      >
        <option value="" disabled>
          {isLoading ? 'Loading repositories…' : repositories.length ? 'Select a repository' : 'No repositories available'}
        </option>
        {repositories.map((repo) => (
          <option key={repo.id} value={repo.id}>
            {repo.fullName}{repo.role ? ` (${repo.role.toLowerCase()})` : ''}
          </option>
        ))}
      </select>

      <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => refetch()} aria-label="Refresh repositories">
        Refresh
      </Button>

      {repositories.length === 0 && !isLoading && (
        <Button variant="secondary" size="sm" icon={Github} isLoading={installing} onClick={handleInstall}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <PlusCircle size={14} /> Install GitHub App
          </span>
        </Button>
      )}

      {repository?.latestSnapshot && (
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)', marginLeft: 'auto' }}>
          Snapshot {repository.latestSnapshot.commitSha?.slice(0, 7)} · {repository.latestSnapshot.status}
        </span>
      )}

      {actionError && (
        <InlineNotice variant="warning" title="GitHub App installation">
          {actionError}
        </InlineNotice>
      )}
    </div>
  );
}

export default RepoSelector;
