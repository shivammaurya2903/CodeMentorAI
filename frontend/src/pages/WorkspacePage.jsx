import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FolderGit2,
  ArrowLeft,
  RefreshCw,
  Sparkles,
  FileCode,
  Search,
  Bot,
  CheckCircle2,
  GitBranch,
  Shield,
  Wrench,
  Boxes,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useGithubAuth } from '../context/GithubAuthContext';
import { useActiveRepository } from '../hooks/useActiveRepository';
import { v2 } from '../services/v2';
import { getLanguageFromPath } from '../utils/language';
import { GithubConnect } from '../components/github/GithubConnect';
import { FileTree } from '../components/github/FileTree';
import { CodeViewer } from '../components/code/CodeViewer';
import { Button } from '../components/ui/Button';
import { Card, Badge } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import useWorkspaceStore from '../store/useWorkspaceStore';

const PAGE_SIZE = 8;

function errorText(error) {
  if (!error) return 'Unknown error';
  const code = error.code || error.data?.code;
  const state = error.state || error.data?.state;
  const base = error.message || 'Request failed';
  return `${base}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

export function WorkspacePage() {
  const [, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { connected, loading: authLoading } = useGithubAuth();
  const repoState = useActiveRepository();
  const { repositories, repository, setRepository, isLoading } = repoState;
  const { setSnapshotId } = useWorkspaceStore();

  const [repoFilter, setRepoFilter] = useState('');
  const [page, setPage] = useState(0);
  const [ref, setRef] = useState('');
  const [tree, setTree] = useState(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState(null);
  const [fileFilter, setFileFilter] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [fileLoading, setFileLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [indexing, setIndexing] = useState(false);
  const [snapshot, setSnapshot] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState(null);
  const [searchError, setSearchError] = useState(null);

  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState(null);

  useEffect(() => {
    if (repository) {
      setRef(repository.defaultBranch || 'main');
      setTree(null);
      setSelectedFile('');
      setFileContent('');
      setAnalysis(null);
      setSearchResults(null);
      setSnapshot(repository.latestSnapshot || null);
      setTreeError(null);
    }
  }, [repository?.id]);

  useEffect(() => {
    if (!repository) return;
    let active = true;
    setTreeLoading(true);
    setTreeError(null);
    v2.repositories.tree(repository.id, { ref: ref || repository.defaultBranch })
      .then((data) => {
        if (!active) return;
        setTree(data);
      })
      .catch((error) => {
        if (!active) return;
        setTreeError(error);
      })
      .finally(() => {
        if (active) setTreeLoading(false);
      });
    return () => { active = false; };
  }, [repository?.id, ref]);

  const filteredRepos = useMemo(() => {
    const query = repoFilter.trim().toLowerCase();
    return repositories.filter((repo) => !query || repo.fullName.toLowerCase().includes(query) || String(repo.language || '').toLowerCase().includes(query));
  }, [repositories, repoFilter]);
  const pageCount = Math.max(1, Math.ceil(filteredRepos.length / PAGE_SIZE));
  const pagedRepos = filteredRepos.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  useEffect(() => { if (page >= pageCount) setPage(0); }, [page, pageCount]);

  const filteredFiles = useMemo(() => {
    const files = tree?.files || [];
    const query = fileFilter.trim().toLowerCase();
    if (!query) return files;
    return files.filter((file) => file.path.toLowerCase().includes(query));
  }, [tree, fileFilter]);

  const handleSelectRepo = (repoId) => {
    setRepository(repoId);
    const next = new URLSearchParams();
    next.set('repo', repoId);
    setSearchParams(next, { replace: true });
  };

  const handleBack = () => {
    const next = new URLSearchParams();
    setSearchParams(next, { replace: true });
    useWorkspaceStore.setState({ repositoryId: null, repositoryFullName: null, snapshotId: null });
  };

  const handleIndex = async () => {
    if (!repository) return;
    setIndexing(true);
    setNotice(null);
    try {
      const result = await v2.repositories.index(repository.id, { ref: ref || repository.defaultBranch });
      setSnapshot(result);
      if (result.snapshotId) setSnapshotId(result.snapshotId);
      await queryClient.invalidateQueries({ queryKey: ['v2', 'repositories'] });
      setNotice({
        variant: result.truncated ? 'warning' : 'success',
        title: 'Repository indexed',
        message: `Snapshot ${String(result.commitSha || '').slice(0, 10)} indexed ${result.filesProcessed ?? 0} of ${result.filesTotal ?? 0} files (skipped ${result.filesSkipped ?? 0}, failed ${result.filesFailed ?? 0}). ${result.truncated ? `Truncated: ${result.reason || 'limits reached'}` : ''}`,
      });
    } catch (error) {
      setNotice({ variant: 'danger', title: 'Indexing failed', message: errorText(error) });
    } finally {
      setIndexing(false);
    }
  };

  const handleSelectFile = async (path) => {
    if (!repository || !path) return;
    setSelectedFile(path);
    setFileLoading(true);
    setFileContent('');
    setAnalysis(null);
    setAnalysisError(null);
    try {
      const data = await v2.repositories.file(repository.id, { path, ref: ref || repository.defaultBranch });
      setFileContent(data.content || '');
    } catch (error) {
      setFileContent('');
      setNotice({ variant: 'danger', title: 'File content unavailable', message: errorText(error) });
    } finally {
      setFileLoading(false);
    }
  };

  const handleSearch = async (event) => {
    event.preventDefault();
    if (!repository || !searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    setSearchResults(null);
    try {
      const result = await v2.repositories.search(repository.id, { query: searchQuery.trim(), maxResults: 25 });
      setSearchResults(result);
    } catch (error) {
      setSearchError(errorText(error));
    } finally {
      setSearching(false);
    }
  };

  const handleReviewFile = async (type) => {
    if (!selectedFile || !fileContent) return;
    setAnalyzing(true);
    setAnalysisError(null);
    setAnalysis(null);
    try {
      const body = { code: fileContent, language: getLanguageFromPath(selectedFile), filePath: selectedFile };
      const result = type === 'explain' ? await v2.analysis.explain(body) : await v2.analysis.review(body);
      setAnalysis({ type, ...result });
    } catch (error) {
      setAnalysisError(errorText(error));
    } finally {
      setAnalyzing(false);
    }
  };

  if (authLoading) {
    return <Skeleton height="320px" borderRadius="var(--radius-xl)" />;
  }

  if (!connected) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <PageHeader title="Repository Workbench" description="Browse installation-scoped repositories, immutable snapshots, files and server-built context." />
        <GithubConnect />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <Skeleton height="80px" borderRadius="var(--radius-lg)" />
        <Skeleton height="320px" borderRadius="var(--radius-lg)" />
      </div>
    );
  }

  if (!repository) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <PageHeader
          title="Repository Workbench"
          description="Select an authorized repository to browse files, inspect indexed snapshot coverage and review code."
          actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => repoState.refetch()}>Refresh</Button>}
        />
        {repoState.error && <ErrorState title="Repository list unavailable" message={errorText(repoState.error)} />}
        {repositories.length === 0 ? (
          <EmptyState
            icon={FolderGit2}
            title="No repositories available"
            description="Install the CodeMentorAI GitHub App on a repository or ask a manager to grant you access. Repository access is verified server-side on every request."
          />
        ) : (
          <Card style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <input
              type="search"
              value={repoFilter}
              onChange={(event) => { setRepoFilter(event.target.value); setPage(0); }}
              placeholder="Filter repositories by name or language…"
              aria-label="Filter repositories"
              style={{ padding: '0.6rem 0.85rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)' }}
            />
            {pagedRepos.map((repo) => (
              <div key={repo.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', padding: '0.85rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--text)' }}>{repo.fullName}</strong>
                    <Badge variant={repo.private ? 'warning' : 'neutral'} size="sm">{repo.private ? 'Private' : 'Public'}</Badge>
                    {repo.role && <Badge variant="info" size="sm">{repo.role}</Badge>}
                  </div>
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                    {repo.language || 'Unknown language'} · branch {repo.defaultBranch}
                    {repo.latestSnapshot ? ` · snapshot ${repo.latestSnapshot.commitSha?.slice(0, 7)} (${repo.latestSnapshot.status})` : ' · not indexed'}
                  </span>
                </div>
                <Button variant="primary" size="sm" onClick={() => handleSelectRepo(repo.id)}>Open repository</Button>
              </div>
            ))}
            {pageCount > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</Button>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Page {page + 1} of {pageCount}</span>
                <Button variant="secondary" size="sm" disabled={page >= pageCount - 1} onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}>Next</Button>
              </div>
            )}
          </Card>
        )}
      </div>
    );
  }

  const coverage = snapshot || repoState.repository?.latestSnapshot || null;
  const displaySnapshot = snapshot?.snapshotId ? snapshot : coverage;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <PageHeader
        title={repository.fullName}
        description="Browse files at a branch/commit ref, run AI review on a file, and inspect snapshot coverage. Repository content is fetched through the server-side GitHub App installation."
        badge={<Badge variant="primary" size="sm" icon={FolderGit2}>{repository.role || 'GRANTEE'}</Badge>}
        actions={
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Button variant="secondary" size="sm" icon={ArrowLeft} onClick={handleBack}>Repositories</Button>
            <Button variant="primary" size="sm" icon={Sparkles} isLoading={indexing} onClick={handleIndex}>Index repository</Button>
          </div>
        }
      />

      {notice && <InlineNotice variant={notice.variant} title={notice.title} onDismiss={() => setNotice(null)}>{notice.message}</InlineNotice>}

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <GitBranch size={16} style={{ color: 'var(--primary)' }} />
        <input
          aria-label="Git ref"
          value={ref}
          onChange={(event) => setRef(event.target.value)}
          placeholder="Branch, tag or commit SHA"
          style={{ padding: '0.45rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', minWidth: '220px', fontSize: 'var(--text-sm)' }}
        />
        <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={treeLoading} onClick={() => setRef((value) => value.trim() || repository.defaultBranch)}>Load ref</Button>
        {tree?.commitSha && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>commit {tree.commitSha.slice(0, 10)} {tree.truncated ? '· tree truncated' : ''}</span>}
      </div>

      {treeError && <ErrorState title="Repository tree unavailable" message={errorText(treeError)} onRetry={() => setRef((value) => value.trim() || repository.defaultBranch)} />}

      {displaySnapshot && (
        <Card style={{ padding: '0.85rem 1rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', fontSize: 'var(--text-sm)' }}>
          <strong style={{ color: 'var(--text)' }}>Indexed snapshot</strong>
          {displaySnapshot.commitSha && <span>commit <code>{String(displaySnapshot.commitSha).slice(0, 10)}</code></span>}
          {displaySnapshot.status && <Badge variant={displaySnapshot.truncated ? 'warning' : 'success'} size="sm">{displaySnapshot.status}</Badge>}
          <span>processed {displaySnapshot.filesProcessed ?? 0}/{displaySnapshot.filesTotal ?? 0}</span>
          <span>skipped {displaySnapshot.filesSkipped ?? 0}</span>
          <span>failed {displaySnapshot.filesFailed ?? 0}</span>
          <span>unsupported {displaySnapshot.filesUnsupported ?? 0}</span>
          {displaySnapshot.truncated && <span style={{ color: 'var(--warning)' }}>truncated: {displaySnapshot.reason || 'limit reached'}</span>}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: '0.5rem' }}>
            <Badge variant="neutral" size="sm">excerpt-only analysis</Badge>
          </span>
        </Card>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 300px) minmax(0, 1fr)', gap: '1rem', alignItems: 'start' }} className="c-workspace-grid">
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', padding: '1rem', maxHeight: '720px', overflowY: 'auto' }}>
          <form onSubmit={handleSearch} style={{ display: 'flex', gap: '0.35rem' }}>
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search indexed files/symbols…"
              aria-label="Search repository index"
              style={{ flex: 1, padding: '0.5rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
            />
            <Button type="submit" variant="primary" size="sm" icon={Search} isLoading={searching} />
          </form>

          {searchError && <InlineNotice variant="warning" title="Search unavailable">{searchError}</InlineNotice>}
          {searchResults && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', padding: '0.5rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
              <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--text-muted)' }}>
                SEARCH RESULTS ({searchResults.results?.length || 0}) — snapshot {String(searchResults.commitSha || '').slice(0, 7)}
              </div>
              {(searchResults.results || []).map((result, index) => (
                <button
                  key={`${result.filePath}-${index}`}
                  type="button"
                  onClick={() => handleSelectFile(result.filePath)}
                  style={{ textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--primary)', fontSize: 'var(--text-sm)', padding: '0.25rem 0', wordBreak: 'break-all' }}
                >
                  {result.filePath}{result.line ? `:${result.line}` : ''} <span style={{ color: 'var(--text-dim)' }}>({result.type})</span>
                </button>
              ))}
              {(searchResults.results || []).length === 0 && <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>No indexed matches found.</span>}
            </div>
          )}

          <input
            type="search"
            value={fileFilter}
            onChange={(event) => setFileFilter(event.target.value)}
            placeholder={`Filter ${tree?.files?.length ?? 0} files…`}
            aria-label="Filter files"
            style={{ padding: '0.45rem 0.65rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
          />

          {treeLoading ? (
            <Skeleton height="260px" />
          ) : tree ? (
            <FileTree files={filteredFiles} activeFile={selectedFile} onSelectFile={handleSelectFile} />
          ) : (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Load a ref to list repository files.</span>
          )}
        </Card>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minWidth: 0 }}>
          {selectedFile ? (
            <>
              <Card style={{ padding: '0.75rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
                  <FileCode size={18} style={{ color: 'var(--primary)' }} />
                  <code style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{selectedFile}</code>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <Button variant="primary" size="sm" icon={Sparkles} isLoading={analyzing} onClick={() => handleReviewFile('review')}>AI review</Button>
                  <Button variant="secondary" size="sm" icon={Bot} isLoading={analyzing} onClick={() => handleReviewFile('explain')}>Explain</Button>
                </div>
              </Card>

              {fileLoading ? <Skeleton height="420px" borderRadius="var(--radius-lg)" /> : (
                <CodeViewer code={fileContent} filename={selectedFile} language={getLanguageFromPath(selectedFile)} height="440px" readOnly />
              )}

              {analysisError && <InlineNotice variant="warning" title="AI request was not completed">{analysisError}</InlineNotice>}

              {analysis && (
                <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--text)' }}>{analysis.type === 'explain' ? 'Code explanation' : 'AI code review'}</strong>
                    <Badge variant={analysis.state === 'completed' ? 'success' : analysis.state === 'partial' ? 'warning' : 'danger'} size="sm">
                      state: {analysis.state || 'unknown'}
                    </Badge>
                    {analysis.meta?.provider && <Badge variant="neutral" size="sm">{analysis.meta.provider} / {analysis.meta.model}</Badge>}
                    {analysis.meta?.budget?.truncated && <Badge variant="warning" size="sm">input truncated</Badge>}
                  </div>
                  {analysis.type === 'explain' ? (
                    <>
                      <p style={{ whiteSpace: 'pre-wrap', color: 'var(--text)' }}>{analysis.explanation || 'No explanation returned.'}</p>
                      {Array.isArray(analysis.key_concepts) && analysis.key_concepts.length > 0 && (
                        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                          {analysis.key_concepts.map((concept) => <Badge key={concept} variant="info" size="sm">{concept}</Badge>)}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                        <span>Score: <strong style={{ color: 'var(--text)' }}>{typeof analysis.score === 'number' ? analysis.score : 'not provided'}</strong></span>
                        <span>Issues: <strong style={{ color: 'var(--text)' }}>{analysis.issues?.length ?? 0}</strong></span>
                        {analysis.validation?.droppedIssues > 0 && <span>Dropped malformed: {analysis.validation.droppedIssues}</span>}
                        {analysis.validation?.invalidLineNumbers > 0 && <span>Unverified lines removed: {analysis.validation.invalidLineNumbers}</span>}
                      </div>
                      <p style={{ color: 'var(--text)' }}>{analysis.summary}</p>
                      {(analysis.issues || []).map((issue) => (
                        <div key={issue.id || `${issue.type}-${issue.line}-${issue.description}`} style={{ padding: '0.75rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.35rem' }}>
                            <Badge variant={issue.severity === 'critical' || issue.severity === 'high' ? 'danger' : issue.severity === 'medium' ? 'warning' : 'neutral'} size="sm">{issue.severity}</Badge>
                            <Badge variant="neutral" size="sm">{issue.type}</Badge>
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-dim)' }}>
                              {issue.line ? `line ${issue.line}${issue.lineVerified ? ' (verified)' : ''}` : 'line not verified'} · confidence {issue.confidence} · {issue.validationStatus || 'NOT_VALIDATED'}
                            </span>
                          </div>
                          <p style={{ color: 'var(--text)' }}>{issue.description}</p>
                          {issue.impact && <p style={{ fontSize: 'var(--text-sm)' }}>Impact: {issue.impact}</p>}
                          {issue.fix && <p style={{ fontSize: 'var(--text-sm)' }}>Suggested fix: <code>{issue.fix}</code></p>}
                        </div>
                      ))}
                      {analysis.refactored_code && (
                        <CodeViewer code={analysis.refactored_code} filename={`refactored-${selectedFile}`} height="280px" readOnly />
                      )}
                    </>
                  )}
                </Card>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <EmptyState
                icon={FileCode}
                title="Select a file to inspect"
                description="Choose a file from the tree or search results. Files are fetched at the selected ref through the installation-scoped GitHub client."
              />
              <Card style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>Next steps for this repository:</span>
                <Button variant="secondary" size="sm" icon={CheckCircle2} onClick={() => setSelectedFile('')}>Indexed snapshot {displaySnapshot ? 'ready' : 'not created'}</Button>
                <Button variant="secondary" size="sm" icon={Shield} onClick={() => { window.location.href = `/security?repo=${repository.id}`; }}>Security Center</Button>
                <Button variant="secondary" size="sm" icon={Boxes} onClick={() => { window.location.href = `/architecture?repo=${repository.id}`; }}>Architecture</Button>
                <Button variant="secondary" size="sm" icon={Wrench} onClick={() => { window.location.href = `/fixes?repo=${repository.id}`; }}>Fixes</Button>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
