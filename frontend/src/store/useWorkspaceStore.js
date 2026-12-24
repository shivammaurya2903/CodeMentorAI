import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Shared workspace selection. Stores the V2 repository identifier (cuid) and
 * display name so every V2 page operates on the same repository/snapshot.
 */
export const useWorkspaceStore = create(
  persist(
    (set) => ({
      repositoryId: null,
      repositoryFullName: null,
      repositoryRole: null,
      snapshotId: null,
      setRepository: (repo) => set({
        repositoryId: repo?.id || null,
        repositoryFullName: repo?.fullName || repo?.full_name || null,
        repositoryRole: repo?.role || null,
        snapshotId: repo?.latestSnapshot?.id || null,
      }),
      setSnapshotId: (snapshotId) => set({ snapshotId: snapshotId || null }),
      clearRepository: () => set({ repositoryId: null, repositoryFullName: null, repositoryRole: null, snapshotId: null }),
    }),
    {
      name: 'codementor_workspace_v2',
      partialize: (state) => ({
        repositoryId: state.repositoryId,
        repositoryFullName: state.repositoryFullName,
        repositoryRole: state.repositoryRole,
        snapshotId: state.snapshotId,
      }),
    }
  )
);

export default useWorkspaceStore;
