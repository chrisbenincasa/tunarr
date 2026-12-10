---
name: pr
description: Create a pull request targeting the correct branch per project conventions
allowed-tools: Bash(git log:*), Bash(git diff:*), Bash(git status:*), Bash(git branch:*), Bash(git push:*), Bash(gh pr create:*), Bash(gh pr view:*), Bash(pnpm preflight:*)
---

## Context

Gather this first:

- Current branch: `git branch --show-current`
- Commits ahead of main: `git log --oneline origin/main..HEAD`
- Commits ahead of dev: `git log --oneline origin/dev..HEAD`
- Changed files: `git diff --name-only origin/main..HEAD`
- Git status: `git status --short`

## Your task

Create a pull request following Tunarr's branching conventions:

**Branch targeting rules:**

Tunarr uses CalVer, so a release number says when it shipped, not what changed. Small and medium features ship on stable as soon as they're ready, and `dev` holds only work that needs several prereleases before it's ready.

- Target `main` by default. This covers fixes, `chore`, `build`, `ci`, `docs`, `refactor`, `test`, and small to medium `feat` work.
- A database migration does not by itself send a PR to `dev`. Target the branch the change would go to without it.
- Target `dev` only for large features that will likely need many prerelease iterations before they debut on stable. Examples are infinite schedules and remote streaming sources. Signs of this kind of work:
  - it spans many PRs or lands in stages
  - it changes core subsystems like scheduling, streaming, or the media source model
  - it would be half-finished or unstable if released on its own
- If the branch was cut from `dev`, target `dev`. The branch sits on `dev` when "Commits ahead of main" lists commits that "Commits ahead of dev" does not. A PR from it to `main` would pull unreleased `dev` work into stable. If the change belongs on `main`, tell the user to rebase onto `main` instead.
- If a `feat` PR's size is unclear, ask the user which branch to target before proceeding.

**Steps:**
1. Determine the correct target branch using the rules above
2. If there are uncommitted changes, stop and tell the user to commit first
3. Run `pnpm preflight` and confirm every gate passes (oxlint, Prettier, commitlint, server typecheck, web build, and full tests). Git worktrees skip Husky pre-commit hooks, so do not assume committed files are formatted or linted. If any gate fails, stop and fix it before pushing.
4. Push the current branch to origin if not already pushed
5. Draft a PR title and body based on the commits and diff:
   - Title: concise, follows conventional commit style
   - Body: read `.github/pull_request_template.md` and fill in every section, as `AGENTS.md` requires. Put what changed and why under "What this changes", link the approved design issue or write "Not needed" under "Design issue", name yourself and say what you did under "AI use", and put a test plan checklist under "Testing".
   - If the PR fully fixes an issue, add a line `Closes-on-release: #N`. The release workflow closes the issue when a stable release ships the PR. Don't use `Fixes #N` or `Closes #N`, because those close the issue at merge, before the fix ships. If the PR is only part of the fix, write `Refs #N` instead.
6. Create the PR with `gh pr create` targeting the correct branch
7. Return the PR URL

If the user gave a title or description hint, use it.
