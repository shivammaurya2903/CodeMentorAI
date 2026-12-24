import React from 'react';
import { FolderGit2 } from 'lucide-react';
import { PageHeader } from '../ui/PageHeader';
import { EmptyState, ErrorState, Skeleton } from '../ui/EmptyState';
import { RepoSelector } from './RepoSelector';
import { GithubConnect } from '../github/GithubConnect';
import { useActiveRepository } from '../../hooks/useActiveRepository';

export function V2Page({ title, description, badge, headerActions, requireRepository = true, children }) {
  const repoState = useActiveRepository();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <PageHeader title={title} description={description} badge={badge} actions={headerActions} />

      {repoState.authLoading ? (
        <Skeleton height="64px" borderRadius="var(--radius-lg)" />
      ) : !repoState.connected ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <EmptyState
            icon={FolderGit2}
            title="Sign in with GitHub to use V2 repository intelligence"
            description="V2 features operate on installation-scoped repositories, authorized snapshots and explicit repository grants. Sign in with your GitHub App account to continue."
          />
          <GithubConnect />
        </div>
      ) : (
        <>
          <RepoSelector state={repoState} />
          {repoState.error ? (
            <ErrorState title="Repositories could not be loaded" message={repoState.error.message} onRetry={() => repoState.refetch()} />
          ) : repoState.isLoading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <Skeleton height="140px" borderRadius="var(--radius-lg)" />
              <Skeleton height="280px" borderRadius="var(--radius-lg)" />
            </div>
          ) : requireRepository && !repoState.repository ? (
            <EmptyState
              icon={FolderGit2}
              title={repoState.repositories.length ? 'Select a repository' : 'No repositories installed yet'}
              description={
                repoState.repositories.length
                  ? 'Choose a repository from the selector above to load its indexed snapshots and intelligence data.'
                  : 'Install the CodeMentorAI GitHub App on a repository, then refresh this list. The installer receives a manager grant for repositories they can access.'
              }
            />
          ) : (
            children(repoState)
          )}
        </>
      )}
    </div>
  );
}

export default V2Page;
