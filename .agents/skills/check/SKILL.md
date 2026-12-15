---
name: check
description: Run formatting, lint, commitlint, typechecking, web build, and tests across all packages
allowed-tools: Bash(pnpm preflight:*), Bash(pnpm turbo:*), Bash(pnpm lint-changed:*), Bash(pnpm exec prettier:*)
---

## Your task

Run the full CI presubmit suite for the monorepo via `pnpm preflight`, which executes:

1. **Lint branch changes** — `pnpm lint-changed --branch`
2. **Check Prettier formatting** — `pnpm exec prettier --check .`
3. **Check commit messages** — `commitlint` against the base branch
4. **Typecheck server** — `pnpm turbo typecheck --filter=@tunarr/server`
5. **Build web** — `pnpm turbo build --filter=@tunarr/web`
6. **Run all tests** — `pnpm turbo test -- run`

After `pnpm preflight` completes, summarize:
- Any lint errors or warnings
- Any Prettier formatting issues (list offending files)
- Any commitlint errors
- Any type or build errors (package, file, line)
- Any test failures (suite, test name, error)
- Overall pass/fail status

If everything is clean, say so clearly. Do not attempt to fix errors unless the user asks.
