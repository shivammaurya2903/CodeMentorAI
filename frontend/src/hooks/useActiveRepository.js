import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import useWorkspaceStore from '../store/useWorkspaceStore';
import { useRepositoriesQuery } from './useRepositories';

/**
 * Resolve the active V2 repository from (in order):
 * 1) ?repo= URL parameter (cuid or owner/name)
 * 2) persisted workspace store selection
 * 3) single accessible repository (auto-selected)
 */
export function useActiveRepository() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { repositoryId, repositoryFullName, setRepository } = useWorkspaceStore();
  const { repositories, isLoading, error, refetch, connected, authLoading } = useRepositoriesQuery();

  const repoParam = searchParams.get('repo');

  const activeRepo = useMemo(() => {
    if (repositories.length === 0) return null;
    if (repoParam) {
      const byParam = repositories.find((repo) => repo.id === repoParam || repo.fullName === repoParam || repo.name === repoParam);
      if (byParam) return byParam;
    }
    if (repositoryId) {
      const byId = repositories.find((repo) => repo.id === repositoryId);
      if (byId) return byId;
    }
    if (repositoryFullName) {
      const byName = repositories.find((repo) => repo.fullName === repositoryFullName);
      if (byName) return byName;
    }
    if (repositories.length === 1) return repositories[0];
    return null;
  }, [repositories, repoParam, repositoryId, repositoryFullName]);

  useEffect(() => {
    if (!activeRepo) return;
    if (repositoryId !== activeRepo.id || repositoryFullName !== activeRepo.fullName) {
      setRepository(activeRepo);
    }
  }, [activeRepo, repositoryId, repositoryFullName, setRepository]);

  const selectRepository = useCallback((repoIdOrFullName) => {
    const repo = repositories.find((item) => item.id === repoIdOrFullName || item.fullName === repoIdOrFullName);
    if (!repo) return;
    setRepository(repo);
    const next = new URLSearchParams(searchParams);
    next.set('repo', repo.id);
    setSearchParams(next, { replace: true });
  }, [repositories, searchParams, setSearchParams, setRepository]);

  return {
    repositories,
    repository: activeRepo,
    setRepository: selectRepository,
    isLoading: authLoading || isLoading,
    error,
    refetch,
    connected,
    authLoading,
  };
}

export default useActiveRepository;
