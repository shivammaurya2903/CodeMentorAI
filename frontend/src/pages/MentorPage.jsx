import React, { useEffect, useState } from 'react';
import { MessageSquareText, Plus, RefreshCw, Trash2, Send } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

const MODES = ['beginner', 'developer', 'senior', 'interview', 'debugging', 'security', 'performance', 'practical'];

function errorText(error) {
  const code = error?.code || error?.data?.code;
  const state = error?.state || error?.data?.state;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

export function MentorPage() {
  return (
    <V2Page
      title="AI Mentor"
      description="Durable, server-grounded chat. The server builds repository context from authorized snapshots (never from client-supplied code) and exposes citations, commit provenance and budgets."
      badge={<Badge variant="info" size="sm" icon={MessageSquareText}>Server-built context only</Badge>}
      requireRepository={false}
    >
      {(repoState) => <MentorBody repoState={repoState} />}
    </V2Page>
  );
}

function MentorBody({ repoState }) {
  const repository = repoState.repository;
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [mode, setMode] = useState('developer');
  const [scope, setScope] = useState('general');
  const [selectedFile, setSelectedFile] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState(null);
  const [lastMeta, setLastMeta] = useState(null);

  const loadSessions = async () => {
    setSessionsLoading(true);
    try {
      const data = await v2.chat.sessions(repository?.id);
      setSessions(data.sessions || []);
    } catch (error) {
      setNotice({ variant: 'warning', title: 'Sessions unavailable', message: errorText(error) });
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    setActiveSession(null);
    setLastMeta(null);
    setScope(repository ? 'repo' : 'general');
    loadSessions();
  }, [repository?.id]);

  const createSession = async () => {
    try {
      const data = await v2.chat.createSession({ repositoryId: repository?.id || null, mode });
      setActiveSession({ ...data.session, messages: data.session.messages || [] });
      setLastMeta({ limits: data.limits });
      await loadSessions();
      setNotice(null);
    } catch (error) {
      setNotice({ variant: 'warning', title: 'Session could not be created', message: errorText(error) });
    }
  };

  const openSession = async (id) => {
    setSessionLoading(true);
    setNotice(null);
    setLastMeta(null);
    try {
      const data = await v2.chat.session(id);
      setActiveSession(data.session);
      setMode(data.session.mode || 'developer');
    } catch (error) {
      setNotice({ variant: 'warning', title: 'Session unavailable', message: errorText(error) });
    } finally {
      setSessionLoading(false);
    }
  };

  const deleteSession = async (id) => {
    if (!window.confirm('Delete this chat session and hide its messages? This cannot be undone from the UI.')) return;
    try {
      await v2.chat.deleteSession(id);
      if (activeSession?.id === id) setActiveSession(null);
      await loadSessions();
    } catch (error) {
      setNotice({ variant: 'danger', title: 'Delete failed', message: errorText(error) });
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    if (!activeSession) {
      setNotice({ variant: 'warning', title: 'No session selected', message: 'Create or open a chat session first.' });
      return;
    }
    if (!message.trim()) return;
    setSending(true);
    setNotice(null);
    try {
      const data = await v2.chat.send(activeSession.id, {
        message: message.trim(),
        scope,
        ...(scope === 'file' ? { selectedFile: selectedFile.trim() } : {}),
      });
      setMessage('');
      setActiveSession((prev) => (prev ? { ...prev, messages: data.messages || prev.messages } : prev));
      setLastMeta({
        citations: data.citations || [],
        contextUsed: data.contextUsed,
        provenance: data.provenance,
        limits: data.limits,
        snapshotId: data.snapshotId,
        commitSha: data.commitSha,
      });
      await loadSessions();
    } catch (error) {
      setNotice({ variant: 'warning', title: 'Message was not answered', message: errorText(error) });
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 300px) minmax(0, 1fr)', gap: '1rem', alignItems: 'start' }}>
      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '740px', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ color: 'var(--text)' }}>Chat sessions</strong>
          <Button variant="ghost" size="sm" icon={RefreshCw} isLoading={sessionsLoading} onClick={loadSessions} />
        </div>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value)}
            aria-label="Session mode"
            style={{ flex: 1, padding: '0.4rem 0.5rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
          >
            {MODES.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <Button variant="primary" size="sm" icon={Plus} onClick={createSession}>New</Button>
        </div>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
          {repository ? `Scope target: ${repository.fullName}` : 'No repository selected — general knowledge mode only.'}
        </span>
        {sessions.length === 0 && !sessionsLoading && (
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No chat sessions yet.</span>
        )}
        {sessions.map((session) => (
          <div key={session.id} style={{ display: 'flex', gap: '0.3rem', alignItems: 'stretch' }}>
            <button
              type="button"
              onClick={() => openSession(session.id)}
              style={{
                flex: 1,
                textAlign: 'left',
                cursor: 'pointer',
                padding: '0.55rem',
                borderRadius: 'var(--radius-md)',
                border: activeSession?.id === session.id ? '1px solid var(--primary)' : '1px solid var(--border)',
                backgroundColor: activeSession?.id === session.id ? 'var(--primary-subtle)' : 'var(--surface-subtle)',
                color: 'var(--text)',
              }}
            >
              <div style={{ fontSize: 'var(--text-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{session.title}</div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                {session.messageCount ?? 0} messages · {session.mode} · {new Date(session.updatedAt).toLocaleDateString()}
              </div>
            </button>
            <Button variant="ghost" size="sm" icon={Trash2} title="Delete session" onClick={() => deleteSession(session.id)} />
          </div>
        ))}
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minWidth: 0 }}>
        {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

        {!activeSession ? (
          <EmptyState icon={MessageSquareText} title="Select or create a chat session" description="Sessions are persisted per user with their repository binding. Multi-turn history is stored in MySQL and redacted before reaching any AI provider." />
        ) : (
          <>
            <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <strong style={{ color: 'var(--text)' }}>{activeSession.title || 'New chat'}</strong>
                <Badge variant="neutral" size="sm">mode: {activeSession.mode}</Badge>
                {activeSession.repositoryId && <Badge variant="info" size="sm">repository-bound</Badge>}
                <Button variant="ghost" size="sm" icon={RefreshCw} isLoading={sessionLoading} onClick={() => openSession(activeSession.id)}>Reload</Button>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  value={scope}
                  onChange={(event) => setScope(event.target.value)}
                  aria-label="Context scope"
                  style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
                >
                  <option value="general">General knowledge (no repo context)</option>
                  <option value="repo" disabled={!activeSession.repositoryId}>Repository overview + retrieved snippets</option>
                  <option value="file" disabled={!activeSession.repositoryId}>Selected file</option>
                </select>
                {scope === 'file' && (
                  <input
                    value={selectedFile}
                    onChange={(event) => setSelectedFile(event.target.value)}
                    placeholder="Indexed file path, e.g. src/app.js"
                    aria-label="Selected file path"
                    style={{ flex: 1, minWidth: '200px', padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
                  />
                )}
              </div>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                Client-supplied code/context fields are rejected by the server. The server retrieves redacted excerpts from the latest authorized snapshot and records the commit SHA with each answer.
              </span>
            </Card>

            <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', minHeight: '260px' }}>
              {(activeSession.messages || []).length === 0 ? (
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No messages yet. Ask about the repository or a general engineering concept.</span>
              ) : (
                (activeSession.messages || []).map((msg) => (
                  <div
                    key={msg.id}
                    style={{
                      alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '92%',
                      padding: '0.7rem 0.9rem',
                      borderRadius: 'var(--radius-lg)',
                      backgroundColor: msg.role === 'user' ? 'var(--primary)' : 'var(--surface-subtle)',
                      color: msg.role === 'user' ? 'var(--text-inverse)' : 'var(--text)',
                      border: msg.role === 'user' ? 'none' : '1px solid var(--border)',
                      whiteSpace: 'pre-wrap',
                      fontSize: 'var(--text-sm)',
                      lineHeight: 1.6,
                    }}
                  >
                    {msg.content}
                    {Array.isArray(msg.citations) && msg.citations.length > 0 && (
                      <div style={{ marginTop: '0.45rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                        Citations: {msg.citations.map((c) => `${c.filePath}${c.lineStart ? `:${c.lineStart}` : ''}`).join(', ')}
                      </div>
                    )}
                  </div>
                ))
              )}

              {lastMeta && (
                <div style={{ padding: '0.65rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <div>
                    Provenance: state <strong style={{ color: 'var(--text)' }}>{lastMeta.provenance?.state || 'unknown'}</strong>
                    {lastMeta.provenance?.provider ? ` · ${lastMeta.provenance.provider}/${lastMeta.provenance.model}` : ''}
                    {lastMeta.commitSha ? ` · commit ${String(lastMeta.commitSha).slice(0, 10)}` : ''}
                    {lastMeta.limits ? ` · turns ${lastMeta.limits.usedTurns}/${lastMeta.limits.maxTurns}` : ''}
                  </div>
                  {lastMeta.contextUsed && <div>{lastMeta.contextUsed.label}</div>}
                  {lastMeta.citations?.length > 0 && (
                    <div>Citations: {lastMeta.citations.map((c) => `${c.filePath}${c.lineStart ? `:${c.lineStart}` : ''}`).join(', ')}</div>
                  )}
                </div>
              )}
            </Card>

            <form onSubmit={sendMessage} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    sendMessage(event);
                  }
                }}
                rows={2}
                placeholder="Ask a repository-grounded question… (Enter to send, Shift+Enter for newline)"
                aria-label="Message"
                style={{ flex: 1, padding: '0.6rem 0.75rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', resize: 'vertical' }}
              />
              <Button type="submit" variant="primary" size="md" icon={Send} isLoading={sending} disabled={!message.trim()}>Send</Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default MentorPage;
