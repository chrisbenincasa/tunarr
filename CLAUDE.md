# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Follow the contribution policy for AI agents in @AGENTS.md.

## Project

Tunarr creates live TV channels from local media and Plex, Jellyfin, or Emby servers. It is a TypeScript monorepo (pnpm workspaces, Turbo) with four main packages: `server`, `web`, `types` (shared types and Zod schemas), and `shared` (shared utilities).

For architecture and file locations, start at `.claude/.codebase-info/INDEX.md`.

## Code Style

- Never cast types using `as any`
- Never use inline `import()` type annotations — use top-level `import type` statements instead
- All edits must pass oxlint and be Prettier-formatted. Before considering work complete, run `pnpm lint-changed` (oxlint only) and `pnpm exec prettier --write <files>` on the files you changed. Avoid `pnpm fmt`, because it rewrites the whole repo.
- **Nullability checks**: Use truthiness for objects and arrays (`if (fade && fade.periodMins > 0)`, `if (!channel)`). For strings, use `isNonEmptyString` (it narrows the type and treats `''` as missing). Compare explicitly (`=== undefined`, `=== null`) only when a falsy value is valid data, such as a number that can be `0`.
- **Returning nothing**: Write `return;`, not `return undefined;`.
- **No unguarded non-null assertions (`!`)**: Narrow the type first with a conditional check or early return, or throw an error that explains the invariant.
- **Switching over a union**: List every member as its own `case` and leave out `default`. The `typescript/switch-exhaustiveness-check` rule treats any `default` as exhaustive, so a `default` hides the missing case when the union grows. A `never` assertion inside a `default` does not fix that.
- **Import aliases**: `@/` maps to `src/` in `server` and `web`.

## Codebase Conventions

- **Database**: The server uses both Kysely (legacy) and Drizzle, exposed by `DBAccess` as `db` and `drizzle`. Write new queries in Drizzle. Every schema change needs a migration. Use the `new-migration` skill, because running `drizzle-kit generate` alone does not register it.
- **Dependency injection**: Server services use Inversify. Mark classes `@injectable()`, inject with `@inject(KEYS.ServiceName)` (keys in `server/src/types/inject.ts`), and bind them in the domain's `*Module.ts`.
- **API changes**: Routes live in `server/src/api/` and validate with Zod. After changing a route or a `@tunarr/types` schema, use the `regen-api` skill. Never hand-edit `web/src/generated/` or `routeTree.gen.ts`.
- **Slot schedules**: Time slots and random slots are being deprecated in favor of infinite schedules (`architecture/infinite-schedules/README.md`, "Deprecation plan"). A PR that adds or changes classic slot-scheduler behavior must add a row to `architecture/infinite-schedules/parity-checklist.md`.
- **Behavior changes**: Update the relevant documentation and check for unintended side effects.

## Commands

Use **pnpm** for all dependency management, never npm or yarn.

```bash
pnpm turbo dev                     # Backend on :8000, frontend on :5173/web
pnpm turbo build                   # Build all packages, dependencies first
pnpm turbo typecheck
pnpm turbo test
cd server && pnpm test path/to/test.ts   # Single test file
pnpm preflight --quick             # Checks to run before every push (see AGENTS.md)
pnpm preflight                     # The same, plus the web build and all tests
pnpm docker-test                   # Run the working tree in Docker (see docker/test/)
cd server && pnpm tunarr           # CLI commands (see src/cli/commands.ts)
```

- To check a single package directly, run its own `pnpm typecheck` or `pnpm build`. In `server` and `web`, never run a bare `tsc` without `-p tsconfig.build.json`, because the default `tsconfig.json` pulls in test files the build excludes.
- `pnpm typecheck` does not cover `server/tests/`. After changes there, run `pnpm exec tsc --noEmit -p tsconfig.test.json` inside `server`.

## Testing

- **Every code change ships with unit tests.** A bug fix adds a test that fails without the fix. If the logic sits in a private method or behind heavy dependencies, move it into a small exported function and test that.
- Tests use Vitest and sit next to the code as `*.test.ts` or `*.test.tsx`.
- New web routes must be added to `e2e/tests/routes.ts`. The Playwright route sweep in `e2e/` is local only; see `.claude/.codebase-info/testing.md` for how to run it.

## Branches and Releases

- `main` creates stable releases and is the default target, including for small to medium features and database migrations.
- `dev` creates prereleases. It is reserved for large features that need many prerelease iterations, such as infinite schedules or remote streaming sources.
- Releases use CalVer (`YYYY.M.PATCH`). Feature releases get an announcement post in `docs/blog/posts/<version>/` (see "Release Announcements" in `docs/dev/contributing.md`).

## Plans

- Write all plans, designs, and audits to `plans/` at the repo root, never `.claude/plans/`. Name them `<topic>.md`, with a `-YYYY-MM-DD` suffix for point-in-time reports.
- Write issue investigations (whether a bug is real and why) to `plans/investigations/issue-<n>-<slug>-YYYY-MM-DD.md`. A design that follows from one goes in `plans/`.
- Every plan carries a dated status line under its H1: `> **Status (MM/DD/YYYY):** <state, evidence, next step>`. Update it when the plan's state changes.
- Move a plan to `plans/complete/` when everything it delivers is on `main`, or to `plans/obsolete/` when it is superseded or moot.

## PR Review Labels

The maintainer cannot approve their own PRs on GitHub, so review agents record their verdict with a label: `approved` (ready to merge) or `changes requested` (needs another pass).

- A reviewer sets exactly one label, removes the other, and leaves a comment with the findings: `gh pr edit <n> --add-label approved --remove-label "changes requested"` or the reverse.
- Whoever pushes new commits to an `approved` PR removes the label, because nobody has reviewed the new code.
- An author who has addressed the findings removes `changes requested`. Outside contributors can't edit labels, so they comment `/ready` and a workflow removes it.
- Only merge a PR that is labeled `approved` and has passing CI.
