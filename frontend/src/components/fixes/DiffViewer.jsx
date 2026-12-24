import React, { useId, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Download, X, FileCode, XCircle } from 'lucide-react';
import { Button, IconButton } from '../ui/Button';
import { Badge } from '../ui/Card';
import { useDialogFocus } from '../../hooks/useDialogFocus';

function verificationPresentation(changeRequest = {}) {
  const validation = changeRequest.validation || {};
  const verification = changeRequest.verification || {};
  const statusText = String(changeRequest.verificationStatus || '');
  const failed = verification.status === 'failed'
    || validation.status === 'FAILED'
    || /validation failed/i.test(statusText)
    || /not applied/i.test(statusText)
    || changeRequest.changed === false;
  const unsupported = validation.status === 'UNSUPPORTED' || verification.state === 'unsupported';
  const fullyVerified = verification.fullyVerified === true || verification.status === 'tests_passed' || /tests? passed/i.test(statusText);
  const syntaxOnly = !failed && !fullyVerified && (validation.status === 'PASSED' || validation.valid === true || verification.state === 'syntax_validated' || /syntax/i.test(statusText));

  if (failed) {
    return {
      variant: 'danger',
      Icon: XCircle,
      label: statusText && /validation failed|not applied/i.test(statusText) ? statusText : 'Verification failed or patch unchanged',
      detail: verification.message || validation.message || 'This proposal is not a successful fix.',
    };
  }
  if (fullyVerified) {
    return {
      variant: 'success',
      Icon: CheckCircle2,
      label: statusText || 'Automated checks passed',
      detail: verification.note || 'Configured automated checks passed. Human review is still required before merging.',
    };
  }
  if (unsupported) {
    return {
      variant: 'neutral',
      Icon: AlertTriangle,
      label: statusText || 'Unsupported format — no syntax check run',
      detail: validation.message || 'No syntax validation was executed for this file type.',
    };
  }
  if (syntaxOnly) {
    return {
      variant: 'warning',
      Icon: AlertTriangle,
      label: statusText || 'Static syntax check passed — tests not run',
      detail: verification.note || 'A syntax check alone is not a fully verified fix.',
    };
  }
  return {
    variant: 'warning',
    Icon: AlertTriangle,
    label: statusText || 'Not validated',
    detail: 'No automated check has confirmed this patch yet.',
  };
}

export function DiffViewer({ changeRequest, onApply, onReject, onClose }) {
  const [copied, setCopied] = useState(false);
  const dialogRef = useDialogFocus(Boolean(changeRequest), onClose);
  const titleId = useId();

  if (!changeRequest) return null;

  const { filePath, proposedCode = '', diff = '', reason, risk } = changeRequest;
  const presentation = verificationPresentation(changeRequest);
  const { Icon: VerificationIcon } = presentation;
  const toneColor = presentation.variant === 'success' ? 'var(--success)'
    : presentation.variant === 'danger' ? 'var(--danger)'
      : presentation.variant === 'neutral' ? 'var(--text-muted)'
        : 'var(--warning)';
  const badgeVariant = presentation.variant === 'success' ? 'success'
    : presentation.variant === 'danger' ? 'danger'
      : presentation.variant === 'neutral' ? 'neutral'
        : 'warning';

  const handleCopy = () => {
    if (!proposedCode) return;
    navigator.clipboard?.writeText(proposedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([proposedCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = String(filePath || 'patch').split('/').pop() || 'patch.js';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const diffLines = String(diff || '').split('\n');

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(9, 13, 22, 0.82)',
        backdropFilter: 'blur(6px)',
        zIndex: 'var(--z-modal)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.5rem',
      }}
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{
          backgroundColor: 'var(--surface-elevated)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius-xl)',
          width: '100%',
          maxWidth: '920px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: 'var(--shadow-lg)',
          overflow: 'hidden',
          animation: 'fadeIn 200ms ease-out',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div style={{ padding: '1.1rem 1.5rem', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'var(--surface)', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <FileCode size={22} style={{ color: 'var(--primary)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <h3 id={titleId} style={{ fontSize: 'var(--text-lg)', fontWeight: 700, margin: 0, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {changeRequest.changed === false ? 'Unchanged Patch' : 'Proposed Code Patch'}: {filePath}
              </h3>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', margin: 0, marginTop: '0.15rem' }}>{reason}</p>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)', margin: 0, marginTop: '0.25rem' }}>
                Preview only. No changes are pushed to GitHub automatically.
              </p>
            </div>
          </div>
          <IconButton icon={X} title="Close Diff Viewer" onClick={onClose} size="sm" />
        </div>

        <div style={{ padding: '0.8rem 1.5rem', backgroundColor: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', maxWidth: '70%' }}>
            <VerificationIcon size={18} style={{ color: toneColor, flexShrink: 0, marginTop: '2px' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
              <span style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>
                Verification: <strong style={{ color: toneColor }}>{presentation.label}</strong>
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>{presentation.detail}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <Badge variant={badgeVariant} size="sm">Risk: {risk || 'unknown'}</Badge>
          </div>
        </div>

        <div style={{ padding: '1rem 1.25rem', overflowY: 'auto', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', backgroundColor: '#0a0e17', color: '#c9d1d9', flex: 1, lineHeight: 1.65 }}>
          {diffLines.length === 0 || !diff ? (
            <span style={{ color: '#8b949e' }}>No diff was generated.</span>
          ) : diffLines.map((line, index) => {
            let bgColor = 'transparent';
            let textColor = '#c9d1d9';
            if (line.startsWith('+') && !line.startsWith('+++')) { bgColor = 'rgba(46, 160, 67, 0.18)'; textColor = '#7ee787'; }
            else if (line.startsWith('-') && !line.startsWith('---')) { bgColor = 'rgba(248, 81, 73, 0.18)'; textColor = '#ff7b72'; }
            else if (line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) { textColor = '#79c0ff'; }
            return <div key={index} style={{ backgroundColor: bgColor, color: textColor, padding: '0.1rem 0.5rem', whiteSpace: 'pre-wrap' }}>{line || ' '}</div>;
          })}
        </div>

        <div style={{ padding: '1rem 1.5rem', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'var(--surface)', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            <Button variant="secondary" size="sm" icon={Copy} onClick={handleCopy} disabled={!proposedCode}>{copied ? 'Copied!' : 'Copy proposed code'}</Button>
            <Button variant="secondary" size="sm" icon={Download} onClick={handleDownload} disabled={!proposedCode}>Download patch</Button>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem' }}>
            {onReject && <Button variant="dangerSubtle" size="md" onClick={onReject}>Reject patch</Button>}
            {onApply && (
              <Button variant="primary" size="md" icon={CheckCircle2} disabled={!proposedCode || changeRequest.changed === false} onClick={() => onApply(proposedCode)}>
                Copy into preview
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default DiffViewer;
