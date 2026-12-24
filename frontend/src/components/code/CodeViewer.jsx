import React, { useState } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { Copy, Check, FileCode } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

// Use the locally bundled Monaco build instead of a remote CDN.
loader.config({ monaco });

const MONACO_LANGUAGE_MAP = {
  javascript: 'javascript',
  jsx: 'javascript',
  typescript: 'typescript',
  tsx: 'typescript',
  python: 'python',
  java: 'java',
  go: 'go',
  ruby: 'ruby',
  php: 'php',
  csharp: 'csharp',
  sql: 'sql',
  html: 'html',
  css: 'css',
  scss: 'scss',
  json: 'json',
  markdown: 'markdown',
  yaml: 'yaml',
  shell: 'shell',
  cpp: 'cpp',
  c: 'c',
  rust: 'rust',
  dockerfile: 'dockerfile',
  text: 'plaintext',
  plaintext: 'plaintext',
};

function resolveMonacoLanguage(language, filename) {
  const fromName = String(filename || '').split('.').pop().toLowerCase();
  const candidate = MONACO_LANGUAGE_MAP[fromName] || MONACO_LANGUAGE_MAP[String(language || '').toLowerCase()] || 'plaintext';
  return candidate;
}

export function CodeViewer({
  code = '',
  language = 'text',
  filename = '',
  height = '440px',
  readOnly = true,
  onChange = null,
}) {
  const [copied, setCopied] = useState(false);
  const { theme } = useTheme();
  const monacoLanguage = resolveMonacoLanguage(language, filename);

  const handleCopy = () => {
    if (!code) return;
    navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      style={{
        backgroundColor: 'var(--bg-subtle)',
        border: '1px solid var(--border-strong)',
        borderRadius: 'var(--radius-lg)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.6rem 1rem',
          backgroundColor: 'var(--surface)',
          borderBottom: '1px solid var(--border)',
          fontSize: 'var(--text-sm)',
          color: 'var(--text-muted)',
          gap: '0.75rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
          <FileCode size={16} style={{ color: 'var(--primary)', flexShrink: 0 }} />
          <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 'var(--fw-semibold)', color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {filename || `snippet.${language}`}
          </span>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
            {readOnly ? 'read-only' : 'editable'} · {monacoLanguage}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.35rem',
            background: 'none',
            border: 'none',
            color: copied ? 'var(--success)' : 'var(--text-muted)',
            cursor: 'pointer',
            fontSize: 'var(--text-sm)',
            fontWeight: 500,
            padding: '0.2rem 0.5rem',
            borderRadius: 'var(--radius-sm)',
            flexShrink: 0,
          }}
          title="Copy file content"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div style={{ height, width: '100%' }}>
        <Editor
          height={height}
          language={monacoLanguage}
          theme={theme === 'light' ? 'light' : 'vs-dark'}
          path={filename || `snippet-${monacoLanguage}`}
          value={code}
          onChange={(value) => onChange?.(value ?? '')}
          loading={
            <div style={{ padding: '1rem', color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
              Loading editor…
            </div>
          }
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: "var(--font-mono), Consolas, monospace",
            lineHeight: 20,
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            automaticLayout: true,
            renderLineHighlight: 'line',
            padding: { top: 10, bottom: 10 },
            scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
          }}
        />
      </div>
    </div>
  );
}

export default CodeViewer;
