import React from 'react';
import { NavLink, useSearchParams } from 'react-router-dom';
import { Github, Sun, Moon, LogOut } from 'lucide-react';
import { useGithubAuth } from '../../context/GithubAuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getSelectedRepo, withRepo } from '../../utils/repoSelection';
import { V2_NAV_ITEMS } from '../../config/navigation';
import { Badge } from '../ui/Card';
import { Button } from '../ui/Button';

export function Sidebar({ collapsed = false }) {
  const { connected, user, connectGitHub, logout } = useGithubAuth();
  const { theme, toggleTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const activeRepo = searchParams.get('repo') || getSelectedRepo();

  return (
    <aside
      style={{
        width: collapsed ? '72px' : '260px',
        backgroundColor: 'var(--surface)',
        borderRight: '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '1rem 0.75rem',
        transition: 'width var(--transition-normal)',
        height: '100vh',
        position: 'sticky',
        top: 0,
        zIndex: 'var(--z-header)',
        flexShrink: 0,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', padding: '0.4rem 0.75rem', marginBottom: '1rem' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--text-inverse)',
              fontWeight: 'var(--fw-extrabold)',
              fontSize: '1.15rem',
              boxShadow: 'var(--shadow-glow)',
              flexShrink: 0,
            }}
          >
            CM
          </div>
          {!collapsed && (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontWeight: 'var(--fw-bold)', fontSize: 'var(--text-lg)', color: 'var(--text)', letterSpacing: '-0.02em' }}>
                CodeMentor AI
              </span>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)', fontWeight: 500 }}>
                V2 Engineering Platform
              </span>
            </div>
          )}
        </div>

        <nav aria-label="Primary navigation" style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', overflowY: 'auto', paddingRight: '2px' }}>
          {V2_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={withRepo(item.to, activeRepo)}
                end={item.end}
                title={collapsed ? item.label : undefined}
                style={({ isActive }) => ({
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  padding: '0.55rem 0.75rem',
                  borderRadius: 'var(--radius-md)',
                  color: isActive ? 'var(--primary)' : 'var(--text-muted)',
                  backgroundColor: isActive ? 'var(--primary-subtle)' : 'transparent',
                  fontWeight: isActive ? 'var(--fw-semibold)' : 'var(--fw-medium)',
                  fontSize: 'var(--text-sm)',
                  transition: 'all var(--transition-fast)',
                  borderLeft: isActive ? '3px solid var(--primary)' : '3px solid transparent',
                  textDecoration: 'none',
                  minHeight: '34px',
                  flexShrink: 0,
                })}
              >
                <Icon size={17} style={{ flexShrink: 0 }} />
                {!collapsed && <span>{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
        <button
          type="button"
          onClick={toggleTheme}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.55rem 0.75rem',
            borderRadius: 'var(--radius-md)',
            color: 'var(--text)',
            backgroundColor: 'var(--surface-hover)',
            border: '1px solid var(--border)',
            cursor: 'pointer',
            fontSize: 'var(--text-sm)',
            fontWeight: 'var(--fw-medium)',
            width: '100%',
          }}
          title="Toggle Dark/Light Theme"
        >
          {theme === 'dark' ? <Sun size={16} style={{ color: 'var(--warning)' }} /> : <Moon size={16} style={{ color: 'var(--accent)' }} />}
          {!collapsed && <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>}
        </button>

        <div style={{ padding: '0.75rem', borderRadius: 'var(--radius-lg)', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border-strong)' }}>
          {connected ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                {(user?.avatarUrl || user?.avatar_url) ? (
                  <img
                    src={user.avatarUrl || user.avatar_url}
                    alt={user.login || 'GitHub User'}
                    style={{ width: '30px', height: '30px', borderRadius: '50%', border: '1px solid var(--border-strong)', objectFit: 'cover' }}
                  />
                ) : (
                  <div style={{ width: '30px', height: '30px', borderRadius: '50%', backgroundColor: 'var(--primary)', color: 'var(--text-inverse)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: 'var(--text-xs)' }}>
                    {user?.login?.charAt(0)?.toUpperCase() || 'GH'}
                  </div>
                )}
                {!collapsed && (
                  <div style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', flex: 1 }}>
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--fw-semibold)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {user?.login ? `@${user.login}` : (user?.name || 'Connected')}
                    </div>
                    <Badge variant="success" size="sm">Signed in</Badge>
                  </div>
                )}
              </div>
              {!collapsed && (
                <button
                  type="button"
                  onClick={logout}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: 'var(--text-sm)', color: 'var(--danger)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500 }}
                >
                  <LogOut size={14} /> Sign out
                </button>
              )}
            </div>
          ) : (
            <Button onClick={connectGitHub} variant="secondary" size="sm" icon={Github} fullWidth>
              {!collapsed ? 'Sign in with GitHub' : ''}
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
}
