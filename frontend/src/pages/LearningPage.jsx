import React, { useEffect, useState } from 'react';
import { GraduationCap, RefreshCw, Trash2, Play, CheckCircle2 } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { CodeEditor } from '../components/code/CodeEditor';
import { Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}`;
}

export function LearningPage() {
  return (
    <V2Page
      title="Developer Learning"
      description="Opt-in Developer Error DNA and practice exercises derived only from confirmed findings in repositories you can access. Learning data is user-scoped and deletable."
      badge={<Badge variant="info" size="sm" icon={GraduationCap}>Opt-in analytics</Badge>}
      requireRepository={false}
    >
      {() => <LearningBody />}
    </V2Page>
  );
}

function LearningBody() {
  const [optIn, setOptIn] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [profile, setProfile] = useState(null);
  const [patterns, setPatterns] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [exercises, setExercises] = useState([]);
  const [selectedExercise, setSelectedExercise] = useState(null);
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const prefs = await v2.learning.preferences();
      setOptIn(Boolean(prefs.learningOptIn));
      setPreferencesLoaded(true);
      const [profileData, exerciseData, taskData] = await Promise.all([
        v2.learning.profile().catch(() => null),
        v2.learning.exercises().catch(() => ({ exercises: [] })),
        v2.learning.tasks().catch(() => ({ tasks: [] })),
      ]);
      setProfile(profileData);
      setExercises(exerciseData.exercises || []);
      setTasks(taskData.tasks || []);
      if (prefs.learningOptIn) {
        const patternData = await v2.learning.patterns().catch(() => ({ patterns: [] }));
        setPatterns(patternData.patterns || []);
      } else {
        setPatterns([]);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const toggleOptIn = async () => {
    setNotice(null);
    try {
      const result = await v2.learning.setPreferences(!optIn);
      setOptIn(Boolean(result.learningOptIn));
      setNotice({ variant: 'success', title: result.learningOptIn ? 'Learning analytics enabled' : 'Learning analytics disabled', message: result.learningOptIn ? 'Confirmed findings can now be grouped into recurring mistake patterns.' : 'No further pattern derivation will occur. Existing data remains until you delete it.' });
      await load();
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Preference update failed', message: errorText(err) });
    }
  };

  const derivePatterns = async () => {
    setNotice(null);
    try {
      const result = await v2.learning.derivePatterns();
      setNotice({ variant: 'success', title: 'Patterns derived', message: `Scanned ${result.scannedFindings} confirmed finding(s) and created ${result.created?.length || 0} association(s).` });
      await load();
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Derivation not completed', message: errorText(err) });
    }
  };

  const deleteAllData = async () => {
    if (!window.confirm('Delete all Developer Error DNA patterns and learning tasks and disable learning analytics? This cannot be undone.')) return;
    try {
      const result = await v2.learning.deleteData();
      setNotice({ variant: 'success', title: 'Learning data deleted', message: `Deleted ${result.deletedPatterns} pattern(s) and ${result.deletedTasks} task(s).` });
      await load();
    } catch (err) {
      setNotice({ variant: 'danger', title: 'Deletion failed', message: errorText(err) });
    }
  };

  const dismissPattern = async (id) => {
    try {
      await v2.learning.dismissPattern(id);
      await load();
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Pattern could not be dismissed', message: errorText(err) });
    }
  };

  const deletePattern = async (id) => {
    if (!window.confirm('Delete this pattern?')) return;
    try {
      await v2.learning.deletePattern(id);
      await load();
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Pattern could not be deleted', message: errorText(err) });
    }
  };

  const openExercise = async (id) => {
    setSubmitResult(null);
    try {
      const data = await v2.learning.exercise(id);
      setSelectedExercise(data.exercise);
      setCode(data.exercise.starterCode || '');
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Exercise unavailable', message: errorText(err) });
    }
  };

  const submitExercise = async () => {
    if (!selectedExercise) return;
    setSubmitting(true);
    setSubmitResult(null);
    try {
      const result = await v2.learning.submitExercise(selectedExercise.id, code);
      setSubmitResult(result);
      await load();
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Submission not accepted', message: errorText(err) });
    } finally {
      setSubmitting(false);
    }
  };

  const updateTask = async (id, status) => {
    try {
      await v2.learning.updateTask(id, status);
      await load();
    } catch (err) {
      setNotice({ variant: 'warning', title: 'Task update failed', message: errorText(err) });
    }
  };

  if (loading && !preferencesLoaded) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}><Skeleton height="120px" /><Skeleton height="320px" /></div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}
      {error && <InlineNotice variant="warning" title="Learning data unavailable">{error}</InlineNotice>}

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <strong style={{ color: 'var(--text)' }}>Learning analytics</strong>
          <Badge variant={optIn ? 'success' : 'neutral'} size="sm">{optIn ? 'opted in' : 'opted out'}</Badge>
          <Button variant={optIn ? 'secondary' : 'primary'} size="sm" onClick={toggleOptIn}>{optIn ? 'Disable analytics' : 'Enable analytics'}</Button>
          {optIn && <Button variant="secondary" size="sm" icon={Play} onClick={derivePatterns}>Derive patterns from confirmed findings</Button>}
          <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load}>Refresh</Button>
          <Button variant="dangerSubtle" size="sm" icon={Trash2} onClick={deleteAllData}>Delete my learning data</Button>
        </div>
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          Only findings you explicitly confirmed (acknowledged or resolved) in repositories you can access are grouped into recurring mistake patterns. No personal characteristics are inferred.
        </p>
      </Card>

      {profile && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <strong style={{ color: 'var(--text)' }}>Skills profile</strong>
          {!profile.learningOptIn ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{profile.note}</span>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                {(profile.skills || []).map((skill) => (
                  <div key={skill.area} style={{ padding: '0.65rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center' }}>
                      <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}>{skill.label}</span>
                      <Badge variant={skill.level === 'advanced' ? 'success' : skill.level === 'intermediate' ? 'info' : 'warning'} size="sm">{skill.level}</Badge>
                    </div>
                    <div style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, color: 'var(--text)' }}>{skill.score}</div>
                    <div style={{ height: '6px', borderRadius: 'var(--radius-full)', backgroundColor: 'var(--surface-hover)', overflow: 'hidden', marginTop: '0.35rem' }}>
                      <div style={{ height: '100%', width: `${skill.score}%`, backgroundColor: 'var(--primary)' }} />
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)', marginTop: '0.3rem' }}>
                      findings {skill.evidence?.confirmedFindings ?? 0} · patterns {skill.evidence?.activePatterns ?? 0} · exercises {skill.evidence?.completedExercises ?? 0}
                    </div>
                  </div>
                ))}
              </div>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>{profile.note}</div>
              {(profile.recommendations || []).map((rec, index) => <span key={index} style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>• {rec}</span>)}
            </>
          )}
        </Card>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem' }}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          <strong style={{ color: 'var(--text)' }}>Developer Error DNA ({patterns.length})</strong>
          {!optIn ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Enable learning analytics to derive recurring mistake patterns.</span>
          ) : patterns.length === 0 ? (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No active patterns yet. Confirm findings in the Security Center, then derive patterns.</span>
          ) : patterns.map((pattern) => (
            <div key={pattern.id} style={{ padding: '0.6rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <Badge variant="neutral" size="sm">{pattern.category}</Badge>
                <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>{pattern.concept}</strong>
                <Badge variant="info" size="sm">×{pattern.occurrences}</Badge>
              </div>
              <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem' }}>
                <Button variant="secondary" size="sm" onClick={() => dismissPattern(pattern.id)}>Resolve</Button>
                <Button variant="ghost" size="sm" icon={Trash2} onClick={() => deletePattern(pattern.id)}>Delete</Button>
              </div>
            </div>
          ))}
        </Card>

        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          <strong style={{ color: 'var(--text)' }}>Learning tasks ({tasks.length})</strong>
          {tasks.length === 0 ? <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No learning tasks yet.</span> : tasks.map((task) => (
            <div key={task.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center', padding: '0.55rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
              <div>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text)' }}>{task.title}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>{task.type} · <Badge variant={task.status === 'COMPLETED' ? 'success' : 'neutral'} size="sm">{task.status}</Badge></div>
              </div>
              {task.status !== 'COMPLETED' && (
                <Button variant="secondary" size="sm" icon={CheckCircle2} onClick={() => updateTask(task.id, 'COMPLETED')}>Complete</Button>
              )}
            </div>
          ))}
        </Card>
      </div>

      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <strong style={{ color: 'var(--text)' }}>Practice exercises</strong>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {exercises.map((exercise) => (
            <Button key={exercise.id} variant={selectedExercise?.id === exercise.id ? 'primary' : 'secondary'} size="sm" onClick={() => openExercise(exercise.id)}>
              {exercise.title}
            </Button>
          ))}
        </div>
        {selectedExercise && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <strong style={{ color: 'var(--text)' }}>{selectedExercise.title}</strong>
              <Badge variant="neutral" size="sm">{selectedExercise.difficulty}</Badge>
            </div>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{selectedExercise.concept}</p>
            {selectedExercise.personalizedFor && (
              <InlineNotice variant="info" title="Personalized recommendation">
                {selectedExercise.recommendation}
              </InlineNotice>
            )}
            <ul style={{ paddingLeft: '1.2rem', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
              {(selectedExercise.goals || []).map((goal) => <li key={goal}>{goal}</li>)}
            </ul>
            <CodeEditor value={code} onChange={setCode} language="javascript" filename="exercise.js" placeholder="Write your solution…" />
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <Button variant="primary" size="sm" isLoading={submitting} onClick={submitExercise}>Run deterministic checks</Button>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>Checks inspect the submitted code statically; they do not execute untrusted code in the API process.</span>
            </div>
            {submitResult && (
              <InlineNotice variant={submitResult.passed ? 'success' : 'warning'} title={submitResult.passed ? 'Checks passed' : 'Checks need more work'}>
                {(submitResult.checks || []).map((check) => `${check.name}: ${check.passed ? 'passed' : 'failed'}`).join(' · ')}. {submitResult.feedback}
              </InlineNotice>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

export default LearningPage;
