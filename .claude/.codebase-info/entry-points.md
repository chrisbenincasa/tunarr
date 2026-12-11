# Entry Points

*Last Updated: 2026-11-24*

## Process start

| File | Role |
|------|------|
| `server/src/index.ts` | yargs CLI root. Loads env, sets global options, registers commands from `cli/commands.ts` |
| `server/src/cli/RunServerCommand.ts` | Default command. Boots the HTTP server |
| `server/src/bootstrap.ts` | Initializes DB directory, migrations, and container before the server starts |
| `server/src/App.ts`, `server/src/Server.ts` | Fastify app construction and listen |
| `server/src/cli/StartWorkerCommand.ts` | Starts a worker process. The pool lives in `services/TunarrWorkerPool.ts` |
| `server/src/services/StartupService.ts` + `services/startup/` | One-time startup tasks after boot |

## CLI (`pnpm tunarr <cmd>` from `server/`)

- `cli/database/` — list, migrate up/down, migrate to latest
- `cli/settings/` — view and update settings
- `cli/runFixerCommand.ts` — run a fixer from `tasks/fixers/`
- `cli/GenerateOpenApiCommand.ts` — writes the OpenAPI spec used by `web/src/generated/`

`server/src/commands/` holds internal command objects (materialize lineup, regenerate lineup,
force scan). They are called from services and APIs, not from the CLI.

## HTTP

- `server/src/api/index.ts` registers every `*Api.ts` route file.
- Streaming routes are in `api/streamApi.ts`: `/stream/channels/:id`, `/stream/channels/:id.ts`,
  `/stream/channels/:id/radio.ts`, `/stream/channels/:id/:sessionType/:file`,
  `/stream/channels/:id/item-stream.ts`.
- ErsatzTV next routes are in `api/etvApi.ts`: the worker's `/etv/playout-item` callback,
  channel diagnostics, and transcode config compatibility and hardware checks. See
  [etv-next.md](./etv-next.md).
- HDHomeRun emulation is in `api/hdhrApi.ts`. Debug-only routes are in `api/debug/`.

## Background work

- `server/src/tasks/TaskRegistry.ts` registers tasks. `ScheduledTask.ts` handles cron timing.
- Notable tasks: `ScanLibrariesTask`, `UpdateXmlTvTask`, `RefreshMediaSourceLibraryTask`,
  `ReconcileProgramDurationsTask`, `SubtitleExtractorTask`, `OnDemandChannelStateTask`,
  `SlotCycleBoundaryTask`.
- `services/startup/ScheduleJobsStartupTask.ts` schedules the recurring tasks at boot.
  `PruneFfmpegLogsTask` runs there hourly and keeps the newest `fileLogRetentionCount` ffmpeg
  report and error log files in the logs directory.
- `services/libraryScanSchedule.ts` schedules `ScanLibrariesTask`, `SyncCollectionsTask`, and
  `SyncCustomShowsTask` on one cron from the global `scanSchedule` setting (off, interval, days, or
  cron). It runs at boot and again on `PUT /api/settings/media-source`, so changes apply without a restart.
- `tasks/fixers/` holds one-shot data repair jobs.
- `Task2.run` and `MediaSourceScanCoordinator` scans record themselves in `util/activeWork.ts`.
  `util/eventLoopStallMonitor.ts`, started by `Server.runServer`, logs a warning for each event loop
  stall of at least `TUNARR_EVENT_LOOP_STALL_THRESHOLD_MS` (default 1000) and names that work.

## Web

- `web/src/main.tsx` → `web/src/App.tsx`. Router is built in `web/src/router.ts` from the
  generated `routeTree.gen.ts`.
- Route folders under `web/src/routes/`: `channels_`, `guide`, `library`, `media_`,
  `media_sources_`, `search`, `settings`, `system`, `welcome`.
  `/media_sources` redirects to `/settings/sources`. Library pages under
  `/media_sources/$id/libraries/$libraryId` still resolve.
- `App.tsx` `Root` wraps every route in `components/shell/AppShellContainer.tsx`: top bar, sub-tabs,
  phone bottom bar, and the ⌘K palette (`CommandPaletteContainer.tsx`). The nav tree is
  `components/shell/useShellNav.tsx`, so a new section is one entry there. The views live in
  `components/ui/patterns/AppShell/`, and `web/.oxlintrc.json` bans `AppBar`/`Drawer`/
  `BottomNavigation` outside `components/ui/`.
