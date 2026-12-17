import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle, X } from 'lucide-react';

const NOTICE_VARIANTS = {
  info: {
    icon: Info,
    color: 'var(--primary)',
    background: 'var(--primary-subtle)',
    border: 'var(--primary-border)',
  },
  success: {
    icon: CheckCircle2,
    color: 'var(--success)',
    background: 'var(--success-subtle)',
    border: 'var(--success-border)',
  },
  warning: {
    icon: AlertTriangle,
    color: 'var(--warning)',
    background: 'var(--warning-subtle)',
    border: 'rgba(245, 158, 11, 0.35)',
  },
  danger: {
    icon: XCircle,
    color: 'var(--danger)',
    background: 'var(--danger-subtle)',
    border: 'rgba(239, 68, 68, 0.35)',
  },
};

export function InlineNotice({ variant = 'info', title, children, onDismiss, role }) {
  const config = NOTICE_VARIANTS[variant] || NOTICE_VARIANTS.info;
  const Icon = config.icon;

  return (
    <div
      role={role || (variant === 'danger' ? 'alert' : 'status')}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.75rem',
        padding: '0.85rem 1rem',
        backgroundColor: config.background,
        border: `1px solid ${config.border}`,
        borderRadius: 'var(--radius-lg)',
        color: 'var(--text)',
        lineHeight: 'var(--lh-normal)',
      }}
    >
      <Icon size={20} style={{ color: config.color, flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        {title && (
          <strong style={{ color: config.color, fontSize: 'var(--text-base)', fontWeight: 'var(--fw-semibold)' }}>
            {title}
          </strong>
        )}
        {children && (
          <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)' }}>
            {children}
          </div>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notice"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.25rem',
            background: 'transparent',
            border: 'none',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--text-muted)',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
