// @ts-check

// Lets PR authors hand a PR back for review. Outside contributors can't edit
// labels, so a `/ready` comment removes `changes requested` for them.
// See "During review" in docs/dev/contributing.md.
//
// Runs under pull_request_target and issue_comment and never checks out PR
// code. Everything it reads comes from the event payload and the GitHub API.

const CHANGES_REQUESTED = 'changes requested';
const HINT_MARKER = '<!-- review-labels-ready-hint -->';
const WRITE_ACCESS = ['OWNER', 'MEMBER', 'COLLABORATOR'];

function isReadyCommand(body) {
  return /^\/ready(\s|$)/.test(body.trim());
}

// The PR author and anyone with write access may mark a PR ready.
function canMarkReady(comment, issue) {
  return (
    WRITE_ACCESS.includes(comment.author_association) || comment.user.login === issue.user.login
  );
}

// Authors with write access remove the label themselves, so they get no hint.
function needsHint(pr) {
  return pr.user.type !== 'Bot' && !WRITE_ACCESS.includes(pr.author_association);
}

function hintBody() {
  return [
    HINT_MARKER,
    'When you have addressed the review, comment `/ready` on this PR. That removes the `changes requested` label and puts the PR back in the review queue.',
    '',
    'Pushing commits does not remove the label, because a push may hold only part of the fixes.',
  ].join('\n');
}

// Runs on an issue comment. Removes `changes requested` when the PR author or
// a maintainer comments `/ready`.
async function markReady({ github, context, core }) {
  const { owner, repo } = context.repo;
  const { comment, issue } = context.payload;
  if (!issue?.pull_request || !comment || !isReadyCommand(comment.body ?? '')) return;
  if (!canMarkReady(comment, issue)) {
    core.info(`Ignoring /ready from ${comment.user.login}, who is not the author of #${issue.number}.`);
    return;
  }

  const labeled = issue.labels.some(
    (l) => (typeof l === 'string' ? l : l.name) === CHANGES_REQUESTED,
  );
  if (labeled) {
    try {
      await github.rest.issues.removeLabel({
        owner,
        repo,
        issue_number: issue.number,
        name: CHANGES_REQUESTED,
      });
    } catch (e) {
      // Someone else removed the label after the comment was posted.
      if (e.status !== 404) throw e;
    }
  }
  await github.rest.reactions.createForIssueComment({
    owner,
    repo,
    comment_id: comment.id,
    content: '+1',
  });
}

// Runs when a PR is labeled. The first time an outside contributor's PR gets
// `changes requested`, tells them about `/ready`.
async function postReadyHint({ github, context, core }) {
  const { owner, repo } = context.repo;
  const { pull_request: pr, label } = context.payload;
  if (!pr || label?.name !== CHANGES_REQUESTED || !needsHint(pr)) return;

  const comments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: pr.number,
    per_page: 100,
  });
  if (comments.some((c) => c.body?.includes(HINT_MARKER))) {
    core.info(`#${pr.number} already has the /ready hint.`);
    return;
  }
  await github.rest.issues.createComment({
    owner,
    repo,
    issue_number: pr.number,
    body: hintBody(),
  });
}

module.exports = {
  markReady,
  postReadyHint,
  isReadyCommand,
  canMarkReady,
  needsHint,
  HINT_MARKER,
};
