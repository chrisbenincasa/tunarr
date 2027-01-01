#!/usr/bin/env bash
#
# Run every gate CI runs, in one command, before pushing.
#
# CI is spread over two workflows and no single local command covers them, so
# it is easy to run `turbo build`, see green, and still fail the PR. The gates
# and where they live:
#
#   main.yml        pnpm exec prettier --check .
#                   turbo typecheck --filter=@tunarr/server
#                   turbo build --filter=@tunarr/web
#                   turbo test -- run
#   commitlint.yml  conventional-commit check on every commit in the PR
#
# Lingui catalogs are not a PR gate: lingui-extract.yml refreshes them after
# merge, and `turbo bundle` extracts before building.
#
# oxlint is deliberately included even though CI never runs it: it is enforced
# only by the pre-commit hook, so a commit made with `--no-verify` reaches the
# PR unlinted.
#
# Both oxlint (`--branch`) and Prettier (`--check .`) check already-committed
# branch changes as well as working-tree edits, so running `pnpm preflight`
# right before `git push` catches everything CI will check.
#
# The test gate runs one package at a time with at most PREFLIGHT_MAX_WORKERS
# (default 4) Vitest workers. Several agent sessions often run preflight at
# once, and Vitest's default of one worker per core lets two or three runs
# starve each other into timeouts.
set -uo pipefail

cd "$(git rev-parse --show-toplevel)"

usage() {
  cat <<'USAGE'
Usage: preflight [--quick]

  (default)  run every gate CI runs, plus oxlint
  --quick    skip the web bundle and the test suite (the two slow gates);
             typecheck and lint still run

  PREFLIGHT_MAX_WORKERS  Vitest workers for the test gate (default 4)
USAGE
}

quick=0
for arg in "$@"; do
  case "$arg" in
    --quick) quick=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "preflight: unknown argument '$arg'" >&2; usage >&2; exit 2 ;;
  esac
done

names=()
results=()
failed=0

record() {
  names+=("$1")
  results+=("$2")
  if [ "$2" != "pass" ]; then failed=1; fi
}

run_gate() {
  local name="$1"; shift
  printf '\n\033[1m==> %s\033[0m\n' "$name"
  if "$@"; then
    record "$name" pass
  else
    record "$name" FAIL
  fi
}

skip_gate() {
  names+=("$1")
  results+=("skipped")
}

# commitlint reads the range CI would read: this branch since it forked from the
# base. With no commits yet there is nothing to check, which is a pass.
gate_commitlint() {
  local base merge_base candidate
  for candidate in "${PREFLIGHT_BASE_REF:-}" origin/main main; do
    if [ -n "$candidate" ] && git rev-parse --verify --quiet "$candidate" >/dev/null 2>&1; then
      base="$candidate"
      break
    fi
  done
  if [ -z "${base:-}" ]; then
    echo "preflight: no base ref found, skipping commitlint"
    return 0
  fi
  merge_base="$(git merge-base "$base" HEAD 2>/dev/null)" || return 0
  if [ "$merge_base" = "$(git rev-parse HEAD)" ]; then
    echo "preflight: no commits since $base, nothing to lint"
    return 0
  fi
  pnpm exec commitlint --from "$merge_base" --to HEAD
}

# Vitest 4's BrowserPool ignores the CLI --maxWorkers flag on projects and
# falls back to min(12, cpus - 1) Chromium tabs, while VITEST_MAX_WORKERS is
# applied inside per-project config resolution. turbo forwards it via
# passThroughEnv in turbo.json.
gate_test() {
  local max_workers="${PREFLIGHT_MAX_WORKERS:-4}"
  VITEST_MAX_WORKERS="$max_workers" pnpm turbo test --concurrency=1 -- run
}

# Run oxlint across uncommitted + committed branch files first, then verify
# Prettier formatting across the repo (matching CI's `prettier --check .`, which
# also covers non-TypeScript files and catches any edits made by `oxlint --fix`).
run_gate "oxlint (branch)"     pnpm lint-changed --branch
run_gate "prettier (check)"    pnpm exec prettier --check .

run_gate "commitlint"          gate_commitlint
run_gate "typecheck (server)"  pnpm turbo typecheck --filter=@tunarr/server

if [ "$quick" -eq 1 ]; then
  skip_gate "build (web)"
  skip_gate "test"
else
  run_gate "build (web)" pnpm turbo build --filter=@tunarr/web
  run_gate "test"        gate_test
fi

printf '\n\033[1m==> preflight summary\033[0m\n'
for i in "${!names[@]}"; do
  case "${results[$i]}" in
    pass)    printf '  \033[32m%-8s\033[0m %s\n' "pass" "${names[$i]}" ;;
    FAIL)    printf '  \033[31m%-8s\033[0m %s\n' "FAIL" "${names[$i]}" ;;
    *)       printf '  %-8s %s\n' "${results[$i]}" "${names[$i]}" ;;
  esac
done

if [ "$failed" -ne 0 ]; then
  echo
  echo "preflight: not ready to push."
  exit 1
fi

if [ "$quick" -eq 1 ]; then
  echo
  echo "preflight: passed, but --quick skipped the web bundle and the tests."
fi
