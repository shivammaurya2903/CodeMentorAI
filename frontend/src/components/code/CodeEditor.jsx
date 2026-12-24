import React from 'react';
import { Code2 } from 'lucide-react';
import { CodeViewer } from './CodeViewer';

/**
 * Backwards-compatible wrapper around the Monaco-based CodeViewer for editable
 * snippets (AI Code Review, Learning exercises, etc.).
 */
export function CodeEditor({
  value = '',
  onChange,
  placeholder = 'Paste your code here...',
  rows = 16,
  language = 'javascript',
  height = null,
  filename = '',
}) {
  const computedHeight = height || `${Math.max(300, Math.min(560, rows * 24 + 48))}px`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
        <Code2 size={14} style={{ color: 'var(--primary)' }} />
        <span>{filename || `snippet.${language}`}</span>
        {placeholder && <span style={{ color: 'var(--text-dim)' }}>— {placeholder}</span>}
      </div>
      <CodeViewer
        code={value}
        language={language}
        filename={filename || `snippet.${language}`}
        height={computedHeight}
        readOnly={false}
        onChange={(next) => onChange?.(next)}
      />
    </div>
  );
}

export default CodeEditor;
