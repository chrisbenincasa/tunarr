# Testing

*Last Updated: 2026-12-21*

- Vitest everywhere. Tests sit next to the code as `*.test.ts`.
- `server` runs tests with type-checking: `vitest --typecheck.tsconfig tsconfig.test.json --run`.
  `pnpm test:local` uses `server/vitest.local.config.ts`.
- Coverage uses `@vitest/coverage-v8`, which is installed in `server` and `shared` but not `web`.

## Web tests (`web/vitest.config.ts`)

- Two Vitest projects. `pnpm test` runs both; pick one with `--project unit` or `--project storybook`.
- `unit` runs `*.test.ts(x)` in jsdom with `src/test/setup.ts`.
- `src/test/utils.tsx` holds the component-test helpers:
  - `renderWithProviders` mounts a component inside the app's providers and returns a `user`.
  - `seededQueryClient` prefills the query cache, so suspense hooks render without fetching.
  - `withinRow` scopes queries to the table row that contains a given text.
- `src/test/routerMock.tsx` stubs `@tanstack/react-router`. Load it with
  `vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'))`. Links render as
  anchors, and navigate calls land in `navigateMock`.
- To stub API mutations, override the generated `*Mutation` factories with `vi.mock` on
  `@/generated/@tanstack/react-query.gen.ts`. The table tests (for example
  `web/src/components/settings/ffmpeg/TranscodeConfigsTable.test.tsx`) show the pattern.
- `storybook` runs every `*.stories.tsx` as a test in headless Chromium, through
  `@storybook/addon-vitest` and `@vitest/browser-playwright`. It needs a Playwright Chromium install.
- `@storybook/addon-a11y` runs axe on each story. `a11y.test: 'todo'` in `web/.storybook/preview.tsx`
  makes violations warnings, not failures.
- Storybook config is in `web/.storybook/` (`main.ts`, `preview.tsx`, `StoryProviders.tsx`).

## Server integration tests (`server/tests/`)

- `server/tests/testServer.ts` exports `initTestApp`, which boots the real Fastify app against a
  temp directory database.
- `server/tests/support/seed.ts` seeds data. `support/probe.ts` fires concurrent HTTP probes
  at the test app to measure latency under load.
- Contract tests: `channelWriteContract.test.ts`, `lineupResponseEquivalence.test.ts`,
  `channelProgrammingValidation.test.ts`, `settingsPartialUpdate.test.ts`.
- Perf check: `tests/perf/slotSaveLag.test.ts`.

## Unit-test helpers

- `server/src/testing/` holds shared fakes (`fakes/`), FFmpeg test helpers (`ffmpeg/`), custom
  matchers, and `testDbFactory.ts` for unit tests.
- There are no recorded Plex, Jellyfin, or Emby response fixtures in the repo, so client tests
  mock the HTTP layer.

## E2E route sweep (`e2e/`)

- Playwright suite that visits every web route against a seeded server. Local only; CI does not run it yet.
- Run with `cd e2e && pnpm e2e`. First time only: `pnpm e2e:install-browsers`. Needs `ffmpeg` on the
  PATH and the Meilisearch binary (`cd server && pnpm install-meilisearch`).
- Uses its own ports (server 18000, search 17700, web 15173), so it can run beside `pnpm turbo dev`.
- The fixture is rebuilt on every run: generated test clips, three local media sources, three channels,
  a custom show, a filler list, and a smart collection (`e2e/fixture/seed.ts`).
- A route fails on uncaught exceptions, `console.error` output (including React warnings), 5xx API
  responses, or the error page.
- New routes must be added to `e2e/tests/routes.ts`; a coverage test compares it against `routeTree.gen.ts`.
- Pre-existing warnings are listed per route in `e2e/tests/knownIssues.ts`. Remove an entry when its
  cause is fixed.
