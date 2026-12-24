import React, { useEffect, useState } from 'react';
import { GitPullRequest, RefreshCw, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { V2Page } from '../components/layout/V2Page';
import { Card, Badge } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/EmptyState';
import { InlineNotice } from '../components/ui/InlineNotice';
import { v2 } from '../services/v2';

function errorText(error) {
  const code = error?.code || error?.data?.code;
  const state = error?.state || error?.data?.state;
  return `${error?.message || 'Request failed'}${code ? ` (${code})` : ''}${state ? ` [state: ${state}]` : ''}`;
}

function severityVariant(severity) {
  if (['blocking', 'critical', 'high'].includes(String(severity).toLowerCase())) return 'danger';
  if (['medium', 'suggestion'].includes(String(severity).toLowerCase())) return 'warning';
  return 'neutral';
}

export function PullRequestReviewPage() {
  return (
    <V2Page
      title="Pull Request Review"
      description="Read-only AI and deterministic review of changed files. Posting comments or submitting a review requires explicit approval and GitHub write permissions."
      badge={<Badge variant="info" size="sm" icon={GitPullRequest}>Approval-gated</Badge>}
    >
      {(repoState) => <PullRequestReviewBody repository={repoState.repository} />}
    </V2Page>
  );
}

function PullRequestReviewBody({ repository }) {
  const [pulls, setPulls] = useState([]);
  const [pullsLoading, setPullsLoading] = useState(false);
  const [pullsError, setPullsError] = useState(null);
  const [selectedNumber, setSelectedNumber] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [review, setReview] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [approvedToPost, setApprovedToPost] = useState(false);
  const [postEvent, setPostEvent] = useState('COMMENT');
  const [posting, setPosting] = useState(false);
  const [postResult, setPostResult] = useState(null);
  const [postError, setPostError] = useState(null);

  const loadPulls = async () => {
    setPullsLoading(true);
    setPullsError(null);
    try {
      const data = await v2.pullRequests.list(repository.id);
      setPulls(data.pullRequests || []);
    } catch (error) {
      setPullsError(errorText(error));
    } finally {
      setPullsLoading(false);
    }
  };

  const loadReviews = async () => {
    try {
      const data = await v2.pullRequests.reviews(repository.id);
      setReviews(data.reviews || []);
    } catch {
      setReviews([]);
    }
  };

  useEffect(() => {
    setSelectedNumber(null);
    setDetail(null);
    setReview(null);
    setPostResult(null);
    loadPulls();
    loadReviews();
  }, [repository.id]);

  const openPull = async (number) => {
    setSelectedNumber(number);
    setDetail(null);
    setDetailError(null);
    setReview(null);
    setPostResult(null);
    setPostError(null);
    setApprovedToPost(false);
    setDetailLoading(true);
    try {
      const data = await v2.pullRequests.detail(repository.id, number);
      setDetail(data.pullRequest);
      const prior = (await v2.pullRequests.reviews(repository.id).catch(() => ({ reviews: [] }))).reviews || [];
      setReviews(prior);
      const latestForPr = prior.find((item) => item.prNumber === number);
      if (latestForPr) {
        setReview({ review: latestForPr, posting: { posted: false, approvalRequired: true }, restored: true });
      }
    } catch (error) {
      setDetailError(errorText(error));
    } finally {
      setDetailLoading(false);
    }
  };

  const runReview = async () => {
    if (!selectedNumber) return;
    setReviewing(true);
    setReviewError(null);
    setPostResult(null);
    setPostError(null);
    try {
      const data = await v2.pullRequests.review(selectedNumber, { repositoryId: repository.id, useAi: true });
      setReview(data);
      await loadReviews();
    } catch (error) {
      setReviewError(errorText(error));
    } finally {
      setReviewing(false);
    }
  };

  const postReview = async () => {
    if (!review?.review?.id || !selectedNumber) return;
    setPosting(true);
    setPostError(null);
    setPostResult(null);
    try {
      const data = await v2.pullRequests.postComments(repository.id, selectedNumber, {
        reviewId: review.review.id,
        approved: true,
        confirm: 'POST_REVIEW_TO_GITHUB',
        event: postEvent,
      });
      setPostResult(data);
      setReview((prev) => (prev ? { ...prev, review: data.review } : prev));
      await loadReviews();
    } catch (error) {
      setPostError(errorText(error));
    } finally {
      setPosting(false);
    }
  };

  const comments = Array.isArray(review?.review?.comments)
    ? review.review.comments
    : Array.isArray(review?.review?.comments?.items)
      ? review.review.comments.items
      : [];
  const aiInfo = review?.review?.comments?.aiReview || null;
  const storedReview = review?.review || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>Open pull requests</strong>
          <Button variant="secondary" size="sm" icon={RefreshCw} isLoading={pullsLoading} onClick={loadPulls}>Refresh</Button>
        </div>
        {pullsError && <InlineNotice variant="warning" title="Pull requests unavailable">{pullsError}</InlineNotice>}
        {pullsLoading && <Skeleton height="80px" />}
        {!pullsLoading && !pullsError && pulls.length === 0 && (
          <EmptyState icon={GitPullRequest} title="No open pull requests" description="No open pull requests were returned by the GitHub App installation for this repository." />
        )}
        {pulls.map((pull) => (
          <button
            key={pull.number}
            type="button"
            onClick={() => openPull(pull.number)}
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              padding: '0.75rem',
              borderRadius: 'var(--radius-md)',
              border: selectedNumber === pull.number ? '1px solid var(--primary)' : '1px solid var(--border)',
              backgroundColor: selectedNumber === pull.number ? 'var(--primary-subtle)' : 'var(--surface-subtle)',
              color: 'var(--text)',
            }}
          >
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <Badge variant="neutral" size="sm">#{pull.number}</Badge>
              <strong>{pull.title}</strong>
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
              @{pull.author || 'unknown'} · {pull.headRef} → {pull.baseRef} · updated {pull.updatedAt ? new Date(pull.updatedAt).toLocaleString() : 'unknown'}
            </div>
          </button>
        ))}
      </Card>

      {selectedNumber && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {detailLoading && <Skeleton height="120px" />}
          {detailError && <ErrorState title="Pull request unavailable" message={detailError} />}
          {detail && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                  <strong style={{ color: 'var(--text)', fontSize: 'var(--text-lg)' }}>#{detail.number} {detail.title}</strong>
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                    {detail.files?.length || 0} changed file(s) · base {String(detail.baseSha || '').slice(0, 8)} → head {String(detail.headSha || '').slice(0, 8)}
                  </div>
                </div>
                <Button variant="primary" size="sm" icon={ShieldCheck} isLoading={reviewing} onClick={runReview}>
                  Run review
                </Button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {(detail.files || []).map((file) => (
                  <div key={file.filename} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-sm)', backgroundColor: 'var(--surface-subtle)', fontSize: 'var(--text-sm)' }}>
                    <code style={{ color: 'var(--text)' }}>{file.filename}</code>
                    <span style={{ color: 'var(--text-muted)' }}>+{file.additions} / -{file.deletions} ({file.status})</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      )}

      {reviewError && <InlineNotice variant="warning" title="Review was not completed">{reviewError}</InlineNotice>}

      {review && storedReview && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <strong style={{ color: 'var(--text)', fontSize: 'var(--text-lg)' }}>Review result</strong>
            <Badge variant={storedReview.status === 'SUBMITTED' ? 'success' : 'info'} size="sm">status: {storedReview.status}</Badge>
            {aiInfo && <Badge variant={aiInfo.state === 'completed' ? 'success' : aiInfo.state === 'partial' ? 'warning' : 'neutral'} size="sm">AI: {aiInfo.state}{aiInfo.reason ? ` (${aiInfo.reason})` : ''}</Badge>}
            {review.restored && <Badge variant="neutral" size="sm">loaded from history</Badge>}
          </div>
          <p style={{ color: 'var(--text)' }}>{storedReview.summary}</p>
          {aiInfo?.validation && (
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              AI schema {aiInfo.validation.schema} · valid {String(aiInfo.validation.valid)}
              {aiInfo.validation.droppedComments ? ` · dropped ${aiInfo.validation.droppedComments} comment(s) outside the changed files` : ''}
            </div>
          )}

          {comments.length === 0 ? (
            <InlineNotice variant="info" title="No review comments">
              Neither the deterministic checks nor the AI returned comments for these changes. This is not a guarantee of correctness.
            </InlineNotice>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {comments.map((comment, index) => (
                <div key={comment.id || index} style={{ padding: '0.7rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--surface-subtle)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.3rem' }}>
                    <Badge variant={severityVariant(comment.severity)} size="sm">{comment.severity}</Badge>
                    <Badge variant="neutral" size="sm">{comment.category || 'review'}</Badge>
                    <Badge variant="neutral" size="sm">source: {comment.source || 'ai'}</Badge>
                    <code style={{ fontSize: 'var(--text-xs)', color: 'var(--primary)' }}>{comment.filePath}{comment.line ? `:${comment.line}` : ''}</code>
                  </div>
                  <p style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>{comment.body}</p>
                </div>
              ))}
            </div>
          )}

          {storedReview.status !== 'SUBMITTED' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
              <strong style={{ color: 'var(--text)', fontSize: 'var(--text-sm)' }}>Approve posting to GitHub</strong>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                Nothing is posted automatically. Submitting sends the summary and inline comments (where a verified line is available) to GitHub as {postEvent.replace('_', ' ').toLowerCase()}.
              </p>
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: 'var(--text-sm)', color: 'var(--text)' }}>
                  <input type="checkbox" checked={approvedToPost} onChange={(event) => setApprovedToPost(event.target.checked)} />
                  I reviewed these comments and approve posting them to GitHub
                </label>
                <select
                  value={postEvent}
                  onChange={(event) => setPostEvent(event.target.value)}
                  aria-label="Review event"
                  style={{ padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-strong)', backgroundColor: 'var(--surface-subtle)', color: 'var(--text)', fontSize: 'var(--text-sm)' }}
                >
                  <option value="COMMENT">Comment</option>
                  <option value="REQUEST_CHANGES">Request changes</option>
                  <option value="APPROVE">Approve</option>
                </select>
                <Button variant="primary" size="sm" icon={CheckCircle2} disabled={!approvedToPost} isLoading={posting} onClick={postReview}>
                  Post to GitHub
                </Button>
              </div>
              {postError && <InlineNotice variant="warning" title="Posting not completed">{postError}</InlineNotice>}
              {postResult?.posted?.posted && (
                <InlineNotice variant="success" title="Review submitted to GitHub">
                  GitHub review id {postResult.posted.githubReviewId || 'unknown'} · {postResult.posted.inlineComments} inline comment(s).
                </InlineNotice>
              )}
            </div>
          ) : (
            <InlineNotice variant="success" title="Review already submitted">
              This review was submitted to GitHub. Existing review rows are never re-posted automatically.
            </InlineNotice>
          )}
        </Card>
      )}

      {reviews.length > 0 && (
        <Card style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <strong style={{ color: 'var(--text)' }}>Review history</strong>
          {reviews.map((item) => (
            <div key={item.id} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
              <Badge variant={item.status === 'SUBMITTED' ? 'success' : item.status === 'FAILED' ? 'danger' : 'neutral'} size="sm">{item.status}</Badge>
              <span>PR #{item.prNumber}</span>
              <span>{new Date(item.createdAt).toLocaleString()}</span>
              <span>{item.summary?.slice(0, 120)}</span>
            </div>
          ))}
        </Card>
      )}
    </div>
  );
}

export default PullRequestReviewPage;
