import React, { useEffect } from 'react';
import { NavLink, useSearchParams } from 'react-router-dom';
import { X, Github, LogOut } from 'lucide-react';
import { useGithubAuth } from '../../context/GithubAuthContext';
import { getSelectedRepo, withRepo } from '../../utils/repoSelection';
import { V2_NAV_ITEMS } from '../../config/navigation';
import { Button, IconButton } from '../ui/Button';
import { Badge } from '../ui/Card';

export function MobileNavigation({ isOpen, onClose }) {
  const { connected, user, connectGitHub, logout } = useGithubAuth();
  const [searchParams] = useSearchParams();
  const activeRepo = searchParams.get('repo') || getSelectedRepo();

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.8)',
        backdropFilter: 'blur(6px)',
        zIndex: 'var(--z-drawer)',
        display: 'flex',
      }}
      onClick={onClose}
      role="presentation"
    >
      <div
        style={{
          width: '320px',
          maxWidth: '88vw',
          backgroundColor: 'var(--surface-elevated)',
          height: '100%',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          borderRight: '1px solid var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
          overflowY: 'auto',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ width: '36px', height: '36px', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-inverse)', fontWeight: 'var(--fw-extrabold)', fontSize: '1.1rem' }}>
                CM
              </div>
              <span style={{ fontWeight: 'var(--fw-bold)', fontSize: 'var(--text-lg)', color: 'var(--text)' }}>
                CodeMentor AI
              </span>
            </div>
            <IconButton icon={X} title="Close Navigation" onClick={onClose} size="md" />
          </div>

          <nav aria-label="Mobile navigation" style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            {V2_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={withRepo(item.to, activeRepo)}
                  end={item.end}
                  onClick={onClose}
                  style={({ isActive }) => ({
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.85rem',
                    padding: '0.7rem 0.9rem',
                    borderRadius: 'var(--radius-md)',
                    color: isActive ? 'var(--primary)' : 'var(--text-muted)',
                    backgroundColor: isActive ? 'var(--primary-subtle)' : 'transparent',
                    fontWeight: isActive ? 'var(--fw-semibold)' : 'var(--fw-medium)',
                    fontSize: 'var(--text-base)',
                    textDecoration: 'none',
                    minHeight: '44px',
                  })}
                >
                  <Icon size={19} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div style={{ paddingTop: '1.25rem', borderTop: '1px solid var(--border)', marginTop: '1rem' }}>
          {connected ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                {(user?.avatarUrl || user?.avatar_url) ? (
                  <img src={user.avatarUrl || user.avatar_url} alt={user.login || 'GitHub User'} style={{ width: '36px', height: '36px', borderRadius: '50%', border: '1px solid var(--border)', objectFit: 'cover' }} />
                ) : (
                  <div style={{ width: '36px', height: '36px', borderRadius: '50%', backgroundColor: 'var(--primary)', color: 'var(--text-inverse)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: 'var(--text-sm)' }}>
                    {user?.login?.charAt(0)?.toUpperCase() || 'GH'}
                  </div>
                )}
                <div>
                  <div style={{ fontWeight: 'var(--fw-semibold)', color: 'var(--text)', fontSize: 'var(--text-base)' }}>
                    {user?.login ? `@${user.login}` : (user?.name || 'Connected')}
                  </div>
                  <Badge variant="success" size="sm">Signed in</Badge>
                </div>
              </div>
              <Button variant="dangerSubtle" size="md" icon={LogOut} onClick={logout} fullWidth>
                Sign out
              </Button>
            </div>
          ) : (
            <Button variant="primary" size="lg" icon={Github} onClick={connectGitHub} fullWidth>
              Sign in with GitHub
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
