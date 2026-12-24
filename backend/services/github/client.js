const config = require('../../config');
const { AppError } = require('../../lib/errors');
const { mintAppJwt, getInstallationToken, ensureAppConfigured } = require('./tokenService');

let _Octokit = null;
async function getOctokitClass() {
  if (_Octokit) return _Octokit;
  const mod = await import('@octokit/rest');
  _Octokit = mod.Octokit;
  return _Octokit;
}

async function appOctokit() {
  ensureAppConfigured();
  const Octokit = await getOctokitClass();
  return new Octokit({ auth: await mintAppJwt() });
}

async function installationOctokit(installationId) {
  const token = await getInstallationToken(installationId);
  const Octokit = await getOctokitClass();
  return new Octokit({ auth: token });
}

async function getInstallation(installationId) {
  const octokit = await appOctokit();
  const { data } = await octokit.rest.apps.getInstallation({ installation_id: Number(installationId) });
  return data;
}

async function listInstallationRepos(installationId) {
  const octokit = await installationOctokit(installationId);
  const repos = await octokit.paginate(octokit.rest.apps.listReposAccessibleToInstallation, { per_page: 100 });
  return repos;
}

async function getRepository(installationId, owner, repo) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.repos.get({ owner, repo });
  return data;
}

async function getRepositoryTree(installationId, owner, repo, ref) {
  const octokit = await installationOctokit(installationId);
  const { data: repository } = await octokit.rest.repos.get({ owner, repo });
  const resolvedRef = ref || repository.default_branch;
  const { data: refData } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${resolvedRef}` }).catch(async () => {
    // allow commit SHA / non-head refs
    const { data } = await octokit.rest.repos.getCommit({ owner, repo, ref: resolvedRef });
    return { data: { object: { sha: data.sha } } };
  });
  const commitSha = refData?.object?.sha;
  if (!commitSha) throw new AppError('Could not resolve repository ref', 400, 'INVALID_REF');
  const { data: commit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: commitSha });
  const treeSha = commit.tree.sha;
  const { data: tree } = await octokit.rest.git.getTree({ owner, repo, tree_sha: treeSha, recursive: '1' });
  return {
    repository,
    ref: resolvedRef,
    commitSha,
    treeSha,
    truncated: Boolean(tree.truncated),
    tree: tree.tree || [],
  };
}

async function getBlobBuffer(installationId, owner, repo, fileSha) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.git.getBlob({ owner, repo, file_sha: fileSha });
  if (data.encoding === 'base64') return Buffer.from(data.content || '', 'base64');
  return Buffer.from(data.content || '', 'utf8');
}

async function getFileAtRef(installationId, owner, repo, path, ref) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.repos.getContent({ owner, repo, path, ref });
  if (Array.isArray(data)) throw new AppError('Path is a directory', 400, 'PATH_IS_DIRECTORY');
  if (data.encoding === 'base64') return Buffer.from(data.content || '', 'base64').toString('utf8');
  return data.content || '';
}

async function listPullRequests(installationId, owner, repo, state = 'open') {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.pulls.list({ owner, repo, state, per_page: 30, sort: 'updated', direction: 'desc' });
  return data;
}

async function getPullRequest(installationId, owner, repo, pullNumber) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.pulls.get({ owner, repo, pull_number: Number(pullNumber) });
  return data;
}

async function listPullRequestFiles(installationId, owner, repo, pullNumber) {
  const octokit = await installationOctokit(installationId);
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, { owner, repo, pull_number: Number(pullNumber), per_page: 100 });
  return files;
}

async function createPullRequestComment(installationId, owner, repo, pullNumber, body) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.issues.createComment({ owner, repo, issue_number: Number(pullNumber), body });
  return data;
}

async function createPullRequestReview(installationId, owner, repo, pullNumber, { body, comments = [], event = 'COMMENT' }) {
  const octokit = await installationOctokit(installationId);
  const { data } = await octokit.rest.pulls.createReview({
    owner,
    repo,
    pull_number: Number(pullNumber),
    body,
    comments,
    event,
  });
  return data;
}

/**
 * Create a new branch containing one changed/added file and open a pull request.
 * The caller must have already validated the repository-relative path and
 * confirmed explicit user approval.
 */
async function createFixPullRequest(installationId, owner, repo, options = {}) {
  const { baseBranch, newBranch, filePath, content, commitMessage, title, body } = options;
  const octokit = await installationOctokit(installationId);
  const { data: baseRef } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${baseBranch}` });
  const baseCommitSha = baseRef.object.sha;
  const { data: baseCommit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: baseCommitSha });

  // Check whether the file exists on the base commit so the tree entry updates it correctly.
  let existingBlobSha = null;
  try {
    const { data: existing } = await octokit.rest.repos.getContent({ owner, repo, path: filePath, ref: baseCommitSha });
    if (existing && !Array.isArray(existing)) existingBlobSha = existing.sha;
  } catch {
    existingBlobSha = null;
  }

  const { data: blob } = await octokit.rest.git.createBlob({ owner, repo, content, encoding: 'utf8' });
  const { data: tree } = await octokit.rest.git.createTree({
    owner,
    repo,
    base_tree: baseCommit.tree.sha,
    tree: [{ path: filePath, mode: '100644', type: 'blob', sha: blob.sha }],
  });
  const { data: commit } = await octokit.rest.git.createCommit({
    owner,
    repo,
    message: commitMessage,
    tree: tree.sha,
    parents: [baseCommitSha],
  });
  try {
    await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${newBranch}`, sha: commit.sha });
  } catch (error) {
    if (error?.status !== 422) throw error;
    const { data: existingRef } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${newBranch}` });
    await octokit.rest.git.updateRef({ owner, repo, ref: `heads/${newBranch}`, sha: commit.sha, force: false, expectedSha: existingRef.object.sha }).catch(() => {});
  }
  const { data: pull } = await octokit.rest.pulls.create({
    owner,
    repo,
    title,
    body,
    head: newBranch,
    base: baseBranch,
  });
  return {
    number: pull.number,
    url: pull.html_url,
    branch: newBranch,
    commitSha: commit.sha,
    replacedExistingFile: Boolean(existingBlobSha),
  };
}

module.exports = {
  appOctokit,
  installationOctokit,
  getInstallation,
  listInstallationRepos,
  listInstallationRepositories: listInstallationRepos,
  getRepository,
  getRepositoryTree,
  getBlobBuffer,
  getFileAtRef,
  listPullRequests,
  getPullRequest,
  listPullRequestFiles,
  createPullRequestComment,
  createPullRequestReview,
  createFixPullRequest,
};
