import React, { useState } from 'react';
import { Sparkles, Code, MessageSquareText } from 'lucide-react';
import { CodeViewer } from '../components/code/CodeViewer';
import { PageHeader } from '../components/ui/PageHeader';
import { Badge, Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

const SAMPLE_CODE = `export function findUser(users, id) {
  for (let i = 0; i < users.length; i++) {
    if (users[i].id === id) return users[i];
  }
  return null;
}`;

const LANGUAGES = ['javascript', 'typescript', 'python', 'java', 'go', 'sql', 'html', 'css', 'json'];

function errorText(error) {
  const code = error?.code || error?.data?.code;
  const state = error?.state || error?.data?.state;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

export function ReviewPage() {
  const [code, setCode] = useState(SAMPLE_CODE);
  const [language, setLanguage] = useState('javascript');
  const [filePath, setFilePath] = useState('src/findUser.js');
  const [mode, setMode] = useState('review');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  const run = async () => {
    if (!code.trim()) {
      setError('Enter code before running analysis.');
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const payload = { code, language, filePath: filePath || `snippet.${language}` };
      const data = mode === 'explain' ? await v2.analysis.explain(payload) : await v2.analysis.review(payload);
      setResult({ kind: mode, ...data });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <PageHeader
        title="AI Code Review"
        description="Send a snippet to the policy-controlled AI gateway. Every response carries an explicit state; scores, lines and patches are only shown when actually returned and validated."
        badge={<Badge variant="info" size="sm" icon={Sparkles}>Validated AI responses</Badge>}
      />

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
            Language
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              style={{ padding: '0.45rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
            >
              {LANGUAGES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: 'var(--text-xs)', color: 'var(--text-muted)', flex: 1, minWidth: '220px' }}>
            File path
            <input
              value={filePath}
              onChange={(event) => setFilePath(event.target.value)}
              placeholder="src/app.js"
              style={{ padding: '0.45rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
            />
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', alignSelf: 'flex-end' }}>
            <Button variant={mode === 'review' ? 'primary' : 'secondary'} size="sm" icon={Sparkles} onClick={() => setMode('review')}>Review</Button>
            <Button variant={mode === 'explain' ? 'primary' : 'secondary'} size="sm" icon={MessageSquareText} onClick={() => setMode('explain')}>Explain</Button>
          </div>
        </div>

        <CodeViewer code={code} language={language} filename={filePath || `snippet.${language}`} height="380px" readOnly={false} onChange={setCode} />

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="primary" size="md" icon={Code} isLoading={loading} onClick={run}>
            {mode === 'explain' ? 'Explain code' : 'Run AI review'}
          </Button>
        </div>
      </Card>

      {error && <InlineNotice variant="warning" title="AI request was not completed">{error}</InlineNotice>}

      {result && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <strong style={{ color: 'var(--text)', fontSize: 'var(--text-lg)' }}>{result.kind === 'explain' ? 'Explanation' : 'Review result'}</strong>
            <Badge variant={result.state === 'completed' ? 'success' : result.state === 'partial' ? 'warning' : 'danger'} size="sm">
              state: {result.state || 'unknown'}
            </Badge>
            {result.meta?.provider && <Badge variant="neutral" size="sm">{result.meta.provider} / {result.meta.model}</Badge>}
            {result.meta?.policyVersion && <Badge variant="neutral" size="sm">policy v{result.meta.policyVersion}</Badge>}
            {result.meta?.budget?.truncated && <Badge variant="warning" size="sm">input truncated to budget</Badge>}
          </div>

          {result.validation && (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
              Schema {result.validation.schema} · valid: {String(result.validation.valid)}
              {result.validation.droppedIssues > 0 ? ` · dropped issues: ${result.validation.droppedIssues}` : ''}
              {result.validation.invalidLineNumbers > 0 ? ` · unverified lines removed: ${result.validation.invalidLineNumbers}` : ''}
              {result.validation.errors?.length ? ` · notes: ${result.validation.errors.join('; ')}` : ''}
            </div>
          )}

          {result.kind === 'explain' ? (
            <>
              <p style={{ whiteSpace: 'pre-wrap', color: 'var(--text)' }}>{result.explanation || 'No explanation returned.'}</p>
              {Array.isArray(result.key_concepts) && result.key_concepts.length > 0 && (
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {result.key_concepts.map((concept) => <Badge key={concept} variant="info" size="sm">{concept}</Badge>)}
                </div>
              )}
              {result.improvements && <p style={{ color: 'var(--text-muted)' }}>Improvements: {result.improvements}</p>}
            </>
          ) : (
            <>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                <span>Overall score: <strong style={{ color: 'var(--text)' }}>{typeof result.score === 'number' ? result.score : 'not returned'}</strong></span>
                {Object.entries(result.scores || {}).map(([key, value]) => (
                  <span key={key}>{key}: <strong style={{ color: 'var(--text)' }}>{typeof value === 'number' ? value : '—'}</strong></span>
                ))}
              </div>
              <p style={{ color: 'var(--text)' }}>{result.summary}</p>
              {(result.issues || []).length === 0 ? (
                <InlineNotice variant="info" title="No structured issues returned">
                  An empty issue list is only what the model returned for this snippet; it is not a guarantee that the code is defect-free.
                </InlineNotice>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                  {result.issues.map((issue) => (
                    <div key={issue.id || `${issue.type}-${issue.line}-${issue.description}`} style={{ padding: '0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.4rem' }}>
                        <Badge variant={['critical', 'high'].includes(issue.severity) ? 'danger' : issue.severity === 'medium' ? 'warning' : 'neutral'} size="sm">{issue.severity}</Badge>
                        <Badge variant="neutral" size="sm">{issue.type}</Badge>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                          {issue.line ? `line ${issue.line}${issue.lineVerified ? ' (verified in code)' : ''}` : 'line not verified'} · confidence {issue.confidence} · {issue.validationStatus || 'NOT_VALIDATED'}
                        </span>
                      </div>
                      <p style={{ color: 'var(--text)' }}>{issue.description}</p>
                      {issue.impact && <p style={{ fontSize: 'var(--text-sm)' }}>Impact: {issue.impact}</p>}
                      {issue.fix && <p style={{ fontSize: 'var(--text-sm)' }}>Suggested fix: <code>{issue.fix}</code></p>}
                    </div>
                  ))}
                </div>
              )}
              {Array.isArray(result.improvements) && result.improvements.length > 0 && (
                <div>
                  <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>Improvements</strong>
                  <ul style={{ paddingLeft: '1.2rem', color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginTop: '0.35rem' }}>
                    {result.improvements.map((item, index) => <li key={index}>{item}</li>)}
                  </ul>
                </div>
              )}
              {result.refactored_code && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>Refactored code (unverified — not applied)</strong>
                  <CodeViewer code={result.refactored_code} filename={`refactored-${filePath || language}`} height="300px" readOnly />
                </div>
              )}
            </>
          )}
        </Card>
      )}
    </div>
  );
}
