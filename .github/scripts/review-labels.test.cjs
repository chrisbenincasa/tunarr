// Run with: node --test .github/scripts/review-labels.test.cjs

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  markReady,
  postReadyHint,
  isReadyCommand,
  canMarkReady,
  needsHint,
  HINT_MARKER,
} = require('./review-labels.cjs');

const author = { login: 'vipp0', type: 'User' };
const stranger = { login: 'someone', type: 'User' };

function fakeGithub({ existingComments = [], removeLabelStatus } = {}) {
  const calls = { removeLabel: [], reactions: [], createComment: [] };
  const github = {
    paginate: async (fn, params) => fn(params),
    rest: {
      issues: {
        removeLabel: async (params) => {
          calls.removeLabel.push(params);
          if (removeLabelStatus) throw Object.assign(new Error('fail'), { status: removeLabelStatus });
        },
        listComments: async () => existingComments,
        createComment: async (params) => calls.createComment.push(params),
      },
      reactions: {
        createForIssueComment: async (params) => calls.reactions.push(params),
      },
    },
  };
  return { github, calls };
}

const core = { info: () => {} };
const repo = { owner: 'chrisbenincasa', repo: 'tunarr' };

function commentContext({ body = '/ready', user = author, association = 'CONTRIBUTOR', labels } = {}) {
  return {
    repo,
    payload: {
      comment: { id: 99, body, user, author_association: association },
      issue: {
        number: 2607,
        user: author,
        pull_request: {},
        labels: labels ?? [{ name: 'changes requested' }],
      },
    },
  };
}

function labelContext({ label = 'changes requested', user = author, association = 'CONTRIBUTOR' } = {}) {
  return {
    repo,
    payload: {
      label: { name: label },
      pull_request: { number: 2607, user, author_association: association },
    },
  };
}

test('isReadyCommand matches /ready alone or followed by text', () => {
  assert.equal(isReadyCommand('/ready'), true);
  assert.equal(isReadyCommand('  /ready\n'), true);
  assert.equal(isReadyCommand('/ready for another look'), true);
  assert.equal(isReadyCommand('/readyish'), false);
  assert.equal(isReadyCommand('I am /ready'), false);
});

test('canMarkReady allows the PR author and write access only', () => {
  const issue = { user: author };
  assert.equal(canMarkReady({ user: author, author_association: 'CONTRIBUTOR' }, issue), true);
  assert.equal(canMarkReady({ user: stranger, author_association: 'MEMBER' }, issue), true);
  assert.equal(canMarkReady({ user: stranger, author_association: 'CONTRIBUTOR' }, issue), false);
});

test('needsHint skips bots and authors with write access', () => {
  assert.equal(needsHint({ user: author, author_association: 'CONTRIBUTOR' }), true);
  assert.equal(needsHint({ user: author, author_association: 'FIRST_TIME_CONTRIBUTOR' }), true);
  assert.equal(needsHint({ user: author, author_association: 'OWNER' }), false);
  assert.equal(needsHint({ user: { login: 'renovate[bot]', type: 'Bot' }, author_association: 'NONE' }), false);
});

test('/ready from the author removes changes requested and reacts', async () => {
  const { github, calls } = fakeGithub();
  await markReady({ github, context: commentContext(), core });
  assert.deepEqual(calls.removeLabel, [{ ...repo, issue_number: 2607, name: 'changes requested' }]);
  assert.deepEqual(calls.reactions, [{ ...repo, comment_id: 99, content: '+1' }]);
});

test('/ready from someone else does nothing', async () => {
  const { github, calls } = fakeGithub();
  await markReady({ github, context: commentContext({ user: stranger }), core });
  assert.equal(calls.removeLabel.length, 0);
  assert.equal(calls.reactions.length, 0);
});

test('/ready without the label only reacts', async () => {
  const { github, calls } = fakeGithub();
  await markReady({ github, context: commentContext({ labels: [{ name: 'approved' }] }), core });
  assert.equal(calls.removeLabel.length, 0);
  assert.equal(calls.reactions.length, 1);
});

test('/ready tolerates the label being removed concurrently', async () => {
  const { github, calls } = fakeGithub({ removeLabelStatus: 404 });
  await markReady({ github, context: commentContext(), core });
  assert.equal(calls.reactions.length, 1);
});

test('/ready surfaces other label errors', async () => {
  const { github } = fakeGithub({ removeLabelStatus: 403 });
  await assert.rejects(markReady({ github, context: commentContext(), core }));
});

test('comments that are not /ready do nothing', async () => {
  const { github, calls } = fakeGithub();
  await markReady({ github, context: commentContext({ body: 'thanks!' }), core });
  assert.equal(calls.removeLabel.length + calls.reactions.length, 0);
});

test('changes requested on a contributor PR posts the hint once', async () => {
  const { github, calls } = fakeGithub();
  await postReadyHint({ github, context: labelContext(), core });
  assert.equal(calls.createComment.length, 1);
  assert.match(calls.createComment[0].body, /`\/ready`/);
  assert.ok(calls.createComment[0].body.startsWith(HINT_MARKER));
});

test('the hint is not repeated on later review rounds', async () => {
  const { github, calls } = fakeGithub({ existingComments: [{ body: `${HINT_MARKER}\nold hint` }] });
  await postReadyHint({ github, context: labelContext(), core });
  assert.equal(calls.createComment.length, 0);
});

test('no hint for other labels or maintainer PRs', async () => {
  const { github, calls } = fakeGithub();
  await postReadyHint({ github, context: labelContext({ label: 'approved' }), core });
  await postReadyHint({ github, context: labelContext({ association: 'OWNER' }), core });
  assert.equal(calls.createComment.length, 0);
});
