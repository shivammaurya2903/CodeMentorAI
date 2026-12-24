import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { githubService } from '../services/githubService';
import { api } from '../services/api';

const GithubAuthContext = createContext({
  connected: false,
  setConnected: () => {},
  user: null,
  loading: true,
  error: null,
  refreshStatus: async () => false,
  login: () => {},
  connectGitHub: () => {},
  logout: async () => {},
  setUserProfile: () => {},
});

function normalizeUser(profile = {}) {
  return {
    login: profile.login || '',
    name: profile.name || profile.login || 'GitHub User',
    avatarUrl: profile.avatarUrl || profile.avatar_url || '',
    avatar_url: profile.avatar_url || profile.avatarUrl || '',
    bio: profile.bio || '',
    html_url: profile.html_url || profile.htmlUrl || '',
    ...profile,
  };
}

function readCachedUser() {
  try {
    const cached = localStorage.getItem('github_user_cache');
    return cached ? JSON.parse(cached) : null;
  } catch {
    return null;
  }
}

export function GithubAuthProvider({ children }) {
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState(readCachedUser);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const logout = useCallback(async () => {
    try {
      await api.post('/api/v1/auth/logout');
    } catch {
      try { await api.post('/api/github/logout'); } catch { void 0; }
    } finally {
      setConnected(false);
      setUser(null);
      setError(null);
      localStorage.removeItem('gh_connected');
      localStorage.removeItem('github_connected_cache');
      localStorage.removeItem('github_user_cache');
      localStorage.removeItem('ai_chat_history');
      if (typeof document !== 'undefined') {
        document.cookie = 'gh_connected=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('codementor:auth-logout'));
      }
    }
  }, []);

  const login = useCallback(() => {
    githubService.connectGitHub();
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get('/api/v1/auth/me');
      const isConnected = Boolean(res?.authenticated && res?.user);
      setConnected(isConnected);
      if (isConnected) {
        const normalizedUser = normalizeUser(res.user);
        setUser(normalizedUser);
        localStorage.setItem('github_user_cache', JSON.stringify(normalizedUser));
      } else {
        // Legacy fallback
        try {
          const legacy = await api.get('/api/github/status');
          const legacyConnected = !!(legacy && (legacy.connected === true || legacy.connected === 'true' || legacy.connected === 1));
          setConnected(legacyConnected);
          if (legacyConnected) {
            const profile = await api.get('/api/github/user');
            const normalizedUser = normalizeUser(profile);
            setUser(normalizedUser);
            localStorage.setItem('github_user_cache', JSON.stringify(normalizedUser));
          } else {
            localStorage.removeItem('github_user_cache');
            setUser(null);
          }
          return legacyConnected;
        } catch {
          localStorage.removeItem('github_user_cache');
          setUser(null);
        }
      }
      return isConnected;
    } catch (err) {
      console.error('AUTH STATUS ERROR:', err);
      setError(err.message);
      setConnected(false);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  const setUserProfile = useCallback((profile) => {
    if (profile) {
      const normalizedUser = normalizeUser(profile);
      setUser(normalizedUser);
      setConnected(true);
      localStorage.setItem('github_user_cache', JSON.stringify(normalizedUser));
    } else {
      setUser(null);
      setConnected(false);
      localStorage.removeItem('github_user_cache');
    }
  }, []);

  return (
    <GithubAuthContext.Provider value={{ connected, setConnected, user, loading, error, refreshStatus, login, connectGitHub: login, logout, setUserProfile }}>
      {children}
    </GithubAuthContext.Provider>
  );
}

export function useGithubAuth() {
  const context = useContext(GithubAuthContext);
  if (!context) throw new Error('useGithubAuth must be used within a GithubAuthProvider');
  return context;
}
