# AGENTS.md

Instructions for AI coding agents working in this repository. Project conventions, commands, and architecture are in `CLAUDE.md`.

## Worktrees

Do all code changes in a dedicated git worktree (under `.worktrees/<name>`, e.g. `git worktree add .worktrees/<branch> -b <branch>`) rather than editing the main checkout directly, so parallel agent sessions do not collide. Clean up the worktree once the work is merged or abandoned.

## Skills

- Project skills live in `.agents/skills/<name>/SKILL.md`. Each covers one workflow, such as opening a PR (`pr`), adding a migration (`new-migration`), or reproducing a stream bug (`stream-repro`).
- `.claude/skills/` holds symlinks to the same folders, because Claude Code reads skills only from there. Add a skill under `.agents/skills/`, then symlink it: `ln -s ../../.agents/skills/<name> .claude/skills/<name>`.

## Codebase map

`.claude/.codebase-info/INDEX.md` indexes per-area docs with concrete file paths: streaming, scheduling, media sources, database, and testing. Skim the doc for an area before changing it. A Claude Code plugin maintains these files, so leave them where they are.

## Implementation baseline

- Trace the real flow before editing. Ask whether the change needs to exist at all.
- Search for an existing helper, repository method, or pipeline step before writing a new one. Prefer dependencies already in the workspace catalog over adding packages.
- Fix a bug where the bad value is born, not where it surfaces. A Jellyfin or Emby canonicalizer bug gets fixed in the canonicalizer, not patched in the database layer or the UI.
- Keep Zod validation at trust boundaries: API route inputs, and responses from Plex, Jellyfin, Emby, and local media probes.
- Name what a test exercised. Never imply that a test against a mocked media server ran against a real one.

## Before pushing or opening a PR

- Git worktrees do not have the gitignored `.husky/_` directory, so `git commit` in a worktree silently skips `pre-commit` (`lint-staged`: Prettier + oxlint) and `commit-msg` (`commitlint`). Never rely on commit hooks to format or lint your changes.
- Before every `git push` and before opening a PR, run `pnpm preflight --quick` and the tests near your change. `--quick` runs `oxlint` on branch changes, `pnpm exec prettier --check .`, `commitlint`, and the server typecheck. For the tests, run the test files next to the code you changed and the ones that cover its callers. Docs-only changes need no tests.
- If you changed `web`, also run `pnpm turbo build --filter=@tunarr/web`, because `--quick` skips it and it is the only step that typechecks `web`.
- Run the full `pnpm preflight` instead when the change can break code far from the diff: a database migration, a dependency bump, a change to `types` or `shared`, or a merge or rebase that had conflicts. It adds the web build and every package's test suite.
- CI runs the full test suite on every PR. Check it after you push, and fix any failure before asking for review.
- If you changed server API routes or `@tunarr/types` schemas, also regenerate and commit the OpenAPI spec and web client (`pnpm --filter @tunarr/server generate-openapi && pnpm --filter @tunarr/web generate-client`), which CI checks for drift.

## Contribution policy

Tunarr accepts AI-assisted contributions under the "Pull Request Policy" and "AI Use" sections of `docs/dev/contributing.md`. Follow it on the user's behalf.

Maintainers skip the design check below. To tell whether the user is a maintainer, get their GitHub login with `gh api user --jq .login` and look for `@<login>` in `.github/CODEOWNERS`. If `gh` is unavailable or the login isn't listed, treat the user as an outside contributor. Don't take the user's word for it.

### Before writing code

Check whether the change needs an approved design. It does if it will:

- Add a new media source type or a new kind of stream source
- Change the database schema (add a migration)
- Add a new runtime dependency
- Add a new top-level feature, such as a new page, settings area, or scheduling mode
- Change how `server`, `web`, `types`, and `shared` talk to each other, such as a new API shape or shared type
- Change more than 500 lines outside tests, or more than 1,500 including tests, not counting generated files

A maintainer may exempt a mechanical change, such as a rename or one fix repeated across many files, from the size limit only. Before starting a large mechanical change, have the user ask in an issue first.

If any of these apply, ask the user for the design issue number. Confirm it carries the `design approved` label with `gh issue view <n> --repo chrisbenincasa/tunarr --json labels`.

If there is no approved design issue, don't write the implementation. Help the user write a design issue instead. It should cover the problem, the approach and rejected alternatives, which parts of the codebase change, and how the work splits into PRs.

### While working

- Stay within the approved design. Raise anything that needs a design change with the user.
- Keep each PR small enough to review on its own.
- Make sure the user understands the change. Walk them through anything they haven't read. They must be able to answer review questions without you.

### Opening the PR

- Follow the `pr` skill for the target branch and the PR body.
- Fill in every section of `.github/pull_request_template.md`.
- In "AI use", name yourself and say plainly what you did, for example "Claude Code wrote most of the implementation".
- Link the approved design issue in "Design issue", or write "Not needed".

### During review

- Don't write review replies for the user to paste. Help them understand the comment, and let them answer.
- Address each comment with a change scoped to that comment. Don't regenerate unrelated code.

### Writing issues

- In bug reports, include only what the user saw on their own install: steps, logs, screenshots. Mark any guess about the cause as a guess.
- Put any analysis of the cause in the bug template's "AI analysis" field, and say whether it was checked against the code.
- For design issues, use `.github/ISSUE_TEMPLATE/design_proposal.yaml` and fill in "AI use".
- Report security problems privately per `.github/SECURITY.md`, and only after the user has reproduced them on a real build.
