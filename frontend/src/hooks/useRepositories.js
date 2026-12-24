import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { useGithubAuth } from '../context/GithubAuthContext';

export function useRepositoriesQuery() {
  const { connected, loading: authLoading } = useGithubAuth();
  const query = useQuery({
    queryKey: ['v2', 'repositories'],
    queryFn: async () => {
      const data = await api.get('/api/v1/repositories');
      return Array.isArray(data?.repositories) ? data.repositories : [];
    },
    enabled: connected && !authLoading,
    retry: 0,
  });
  return { ...query, repositories: query.data || [], authLoading, connected };
}

export default useRepositoriesQuery;
