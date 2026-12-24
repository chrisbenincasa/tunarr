# Plan: More Granular Control Over Guide Generation (#1741)

> **Source issue:** [chrisbenincasa/tunarr#1741](https://github.com/chrisbenincasa/tunarr/issues/1741) (filed 2026-03-25)
> **Status:** Design settled (2026-12-18) — ready for implementation in slices

---

## 1. Current State & What Changed Since #1741 Was Filed

Issue #1741 captured three ideas:

1. Option to meld scheduled filler from the slot editor in the same way flex is melded.
2. Channel overrides for all guide/XMLTV settings (e.g., max length, etc.).
3. Longer term: allow templating the XMLTV output (within reason).

### Important codebase delta (PR #1965)

Since #1741 was opened, PR #1965 (`542f5f205`) updated `server/src/services/TvGuideService.ts` (`push()` and `isProgramOffline()`) to **unconditionally** normalize every `content` lineup item with a non-empty `fillerListId` into `type: 'offline'`.

As a result:

- Scheduled filler **already melds like flex** today, up to the hardcoded 30-minute padding cap — **but it is always on and non-configurable**.
- All filler origins (`pre`, `post`, `head`, `tail`, `mid`, `fallback`, and standalone `filler` slots where `fillerType` is `undefined`) are treated identically. Users cannot choose to show standalone filler-slot items (e.g., music videos, shorts, bumpers) as real guide entries, nor can they show filler as a separate placeholder block without melding it into the preceding show.
- Note an edge case in current melding: if `mid`-roll filler exceeds `TVGUIDE_MAXIMUM_PADDING_LENGTH_MS`, the melding overflow branch splits out an `offline` item between two segments of the same program, breaking `isSameProgramSegment` in `server/src/services/tvGuideUtil.ts`.

### Inventory of existing guide/XMLTV knobs

| Setting / Constant                          | Where it lives                         | Current scope             | Used by                                                                  |
| ------------------------------------------- | -------------------------------------- | ------------------------- | ------------------------------------------------------------------------ |
| `programmingHours` (default `12`)           | `types/src/schemas/settingsSchemas.ts` | Global                    | `UpdateXmlTvTask.ts`, `TvGuideService.ts`, `SlotCycleBoundaryService.ts` |
| `useShowPoster` (default `false`)           | `types/src/schemas/settingsSchemas.ts` | Global                    | `XmlTvWriter.ts`                                                         |
| `refreshHours` (default `4`)                | `types/src/schemas/settingsSchemas.ts` | Global (cron)             | `ScheduleJobsStartupTask.ts`                                             |
| `outputPath`                                | `types/src/schemas/settingsSchemas.ts` | Global (server-owned)     | `XmlTvWriter.ts`                                                         |
| `enableImageCache` (default `false`)        | `types/src/schemas/settingsSchemas.ts` | Global (unused in server) | Only persisted in `xmltvSettingsApi.ts`                                  |
| `xmltvCreditImagesEnabled`                  | `types/src/FeatureFlags.ts`            | Global feature flag       | `TvGuideService.ts`, `XmlTvWriter.ts`                                    |
| `TVGUIDE_MAXIMUM_PADDING_LENGTH_MS` (`30m`) | `shared/src/util/constants.ts`         | Hardcoded                 | `TvGuideService.ts`                                                      |
| `TVGUIDE_MAXIMUM_FLEX_DURATION` (`6h`)      | `shared/src/util/constants.ts`         | Hardcoded                 | `TvGuideService.ts`                                                      |
| `stealth`                                   | `server/src/db/schema/Channel.ts`      | Per-channel               | `TvGuideService`, `M3UService`, HDHR                                     |
| `guideFlexTitle`                            | `server/src/db/schema/Channel.ts`      | Per-channel               | `TvGuideService.ts`                                                      |
| `guideMinimumDuration` (ms, default `30s`)  | `server/src/db/schema/Channel.ts`      | Per-channel               | `TvGuideService.ts`                                                      |

---

## 2. Goals & Non-Goals

### Goals

- Promote hardcoded guide-building thresholds (`maxPaddingLengthMs`, `maxFlexDurationMs`), `guideMinimumDurationMs`, and scheduled filler guide behavior into configurable global `XmlTvSettings`.
- Add a clean, extensible per-channel override model (`channel.guideSettings` + nullable `channel.guideMinimumDuration`) where omitted/`null` fields inherit the global XMLTV setting.
- Keep `SlotCycleBoundaryService` (`rebuildEachCycle` channels) aligned with per-channel `programmingHours` overrides.
- Design a safe, bounded XMLTV templating layer (Phase 3) powered by CEL with simple built-in presets, without risking invalid XML or arbitrary code execution.

### Non-Goals

- Per-channel `outputPath` or per-channel `refreshHours` schedules (XMLTV is a single generated file on one cron schedule).
- Raw XML / XSLT / arbitrary JS templating.
- Changing playback or `StreamProgramCalculator` behavior in this issue (dynamic flex precalculation is tracked separately under Section 5).

---

## 3. Phased Implementation Plan

The work splits cleanly into three independently shippable PRs.

### Phase 1: Configurable Global Guide Knobs & Scheduled Filler Modes

Make the hardcoded guide-building rules configurable globally before layering per-channel overrides on top.

#### 1.1 Schema & Settings (`@tunarr/types`, `@tunarr/server`)

Extend `XmlTvSettingsSchema` in `types/src/schemas/settingsSchemas.ts` with backward-compatible `.default()` / `.catch()` values:

```ts
export const ScheduledFillerGuideModeSchema = z.enum(['meld', 'flex', 'show']);
export type ScheduledFillerGuideMode = z.infer<
  typeof ScheduledFillerGuideModeSchema
>;

export const XmlTvSettingsSchema = z.object({
  programmingHours: z.number().default(12),
  refreshHours: z.number().default(4),
  outputPath: z.string().default(''),
  enableImageCache: z.boolean().default(false), // Left untouched
  useShowPoster: z.boolean().default(false).catch(false),
  // Global default for minimum program duration (ms) to appear as its own
  // guide entry rather than being treated as flex. Channels inherit when unset.
  guideMinimumDurationMs: z.number().int().min(0).default(30_000).catch(30_000),
  // Max consecutive flex/filler duration (ms) melded into the preceding program.
  // 0 disables melding into preceding programs.
  maxPaddingLengthMs: z
    .number()
    .int()
    .min(0)
    .default(30 * 60 * 1000)
    .catch(30 * 60 * 1000),
  // Max duration (ms) of a single flex/placeholder guide entry before splitting.
  maxFlexDurationMs: z
    .number()
    .int()
    .min(60_000)
    .default(6 * 60 * 60 * 1000)
    .catch(6 * 60 * 60 * 1000),
  // How slot-attached filler (pre/post/head/tail/fallback — fillerListId set & fillerType defined)
  // is represented in the guide.
  slotFillerGuideMode:
    ScheduledFillerGuideModeSchema.default('meld').catch('meld'),
  // How standalone filler slots (type: 'filler' — fillerListId set & fillerType undefined)
  // are represented in the guide.
  fillerSlotGuideMode:
    ScheduledFillerGuideModeSchema.default('meld').catch('meld'),
});
```

- **Filler modes (applies to pre-scheduled filler from the slot editor only — `{ type: 'content', fillerListId }` — NOT dynamic `type: 'offline'` channel flex):**
  - Discriminator already present on `ContentLineupItem`:
    - `fillerType === 'mid'`: **Mid-roll invariant** — always stays invisible/melded into the enclosing program so mid-roll breaks never split a single show into multiple EPG entries.
    - `isDefined(fillerType)` (`'pre' | 'post' | 'head' | 'tail' | 'fallback'`): controlled by `slotFillerGuideMode`.
    - `isUndefined(fillerType)` (standalone `type: 'filler'` slot): controlled by `fillerSlotGuideMode`.
  - Mode semantics:
    - `'meld'` _(default — matches current post-#1965 behavior)_: normalize to `offline` and meld into the preceding program up to `maxPaddingLengthMs`; overflow becomes a placeholder flex block.
    - `'flex'`: normalize to `offline` (placeholder flex), **without** melding into a preceding non-offline program (adjacent offline/filler items still coalesce up to `maxFlexDurationMs`).
    - `'show'`: keep as its real `content` program in the guide. Still subject to the effective `guideMinimumDuration` (so short bumpers/commercials under the threshold still meld as before, while longer scheduled filler items appear with their own metadata).

#### 1.2 Server changes

- `server/src/api/xmltvSettingsApi.ts`: add `guideMinimumDurationMs`, `maxPaddingLengthMs`, `maxFlexDurationMs`, `slotFillerGuideMode`, and `fillerSlotGuideMode` to `UpdateXmlTvSettingsRequestSchema` (with strict validation) and persist them in `PUT /xmltv-settings`. Leave `enableImageCache` untouched.
- `server/src/services/TvGuideService.ts`:
  - Read `maxPaddingLengthMs`, `maxFlexDurationMs`, `slotFillerGuideMode`, and `fillerSlotGuideMode` instead of `constants.TVGUIDE_MAXIMUM_PADDING_LENGTH_MS` and `constants.TVGUIDE_MAXIMUM_FLEX_DURATION`.
  - Use `xmlTvSettings.guideMinimumDurationMs` as the fallback in `isProgramOffline()` (replacing `constants.DEFAULT_GUIDE_STEALTH_DURATION` once channels can leave `guideMinimumDuration` unset in Phase 2).
  - Ensure `maxPaddingLengthMs === 0` cleanly disables melding offline blocks into preceding content programs (while still coalescing adjacent offline blocks).
- Regenerate OpenAPI spec and web client (`regen-api` skill).

#### 1.3 Web UI

- `web/src/components/settings/xmltv/XmlTvSettingsView.tsx` & `web/src/components/settings/xmltv/xmlTvSettingsForm.ts`:
  - Add controls (seconds for `guideMinimumDurationMs`, minutes for `maxPaddingLengthMs`, hours/minutes for `maxFlexDurationMs`, selects for `slotFillerGuideMode` and `fillerSlotGuideMode`) and include them in `Restore defaults`.

---

### Phase 2: Per-Channel Guide & XMLTV Overrides

Allow any channel to override the global guide/XMLTV settings while inheriting global defaults for unset fields.

#### 2.1 Data Model & Migration

- Update `channel` in `server/src/db/schema/Channel.ts`:
  - Add nullable JSON column `guideSettings: text({ mode: 'json' }).$type<ChannelGuideSettings>()`.
  - Make `guideMinimumDuration: integer()` nullable (currently `notNull()`), so `null` means "inherit `XmlTvSettings.guideMinimumDurationMs`". Existing channels retain their stored integer value; newly created channels default to `null` (inherit global).
- Generate a Drizzle migration via the `new-migration` skill (note: dropping `NOT NULL` on `guide_minimum_duration` triggers a standard Drizzle SQLite table-rebuild migration).
- Define schemas in `types/src/schemas/channelSchema.ts` following the existing lenient-read / strict-write split (`WatermarkSchema` vs `StrictWatermarkSchema`):

```ts
export const ChannelGuideSettingsSchema = z.object({
  programmingHours: z.number().positive().optional().catch(undefined),
  useShowPoster: z.boolean().optional().catch(undefined),
  maxPaddingLengthMs: z.number().int().min(0).optional().catch(undefined),
  maxFlexDurationMs: z.number().int().min(60_000).optional().catch(undefined),
  slotFillerGuideMode:
    ScheduledFillerGuideModeSchema.optional().catch(undefined),
  fillerSlotGuideMode:
    ScheduledFillerGuideModeSchema.optional().catch(undefined),
});

export const StrictChannelGuideSettingsSchema = z.object({
  programmingHours: z.number().int().min(1).max(168).optional(),
  useShowPoster: z.boolean().optional(),
  maxPaddingLengthMs: z.number().int().min(0).optional(),
  maxFlexDurationMs: z.number().int().min(60_000).optional(),
  slotFillerGuideMode: ScheduledFillerGuideModeSchema.optional(),
  fillerSlotGuideMode: ScheduledFillerGuideModeSchema.optional(),
});
```

- `ChannelSchema.guideMinimumDuration` becomes `z.number().nullable()` (and optional/nullable on `SaveableChannelSchema` / `UpdateChannelRequestSchema`).
- Existing top-level `stealth` and `guideFlexTitle` stay in place.
- Omitting a key in `guideSettings` (or sending `guideSettings: null` / `{}`) means "inherit global default".

#### 2.2 Central Resolution Helper

Add a small pure helper `resolveChannelGuideSettings(channel, globalXmlTvSettings)` (e.g., in `server/src/services/tvGuideUtil.ts`):

```ts
export type EffectiveChannelGuideSettings = {
  programmingHours: number;
  useShowPoster: boolean;
  guideMinimumDurationMs: number;
  maxPaddingLengthMs: number;
  maxFlexDurationMs: number;
  slotFillerGuideMode: ScheduledFillerGuideMode;
  fillerSlotGuideMode: ScheduledFillerGuideMode;
};
```

Every server consumer resolves through this one function so inheritance semantics cannot drift.

#### 2.3 Server Wiring

1. **Per-channel guide horizon (`programmingHours`)**:
   - `server/src/tasks/UpdateXmlTvTask.ts` & `server/src/services/TvGuideService.ts`: allow `buildAllChannels` / `buildChannelGuide` to compute each channel's effective duration from `resolveChannelGuideSettings(channel, xmlTvSettings).programmingHours` (still adding the `now.diff(startOfHour)` alignment so end times stay consistent). Keep the explicit `guideDuration` parameter optional for callers/tests that pass a fixed override.
   - `TvGuideService.updateCachedChannel`: use the channel's effective `programmingHours` when recalculating.
   - `server/src/services/scheduling/SlotCycleBoundaryService.ts` (`cycleOptions`): resolve `horizonMs` using `resolveChannelGuideSettings(channel, this.settingsDB.xmlTvSettings()).programmingHours * OneHourMs` so `rebuildEachCycle` channels build enough cycles to cover a longer per-channel guide.
2. **Per-channel melding & filler mode**:
   - `TvGuideService.getChannelPrograms`: resolve effective settings once per channel build and pass them into `push()`, `isProgramOffline()`, and the flex-splitting loop.
3. **Per-channel `useShowPoster`**:
   - `server/src/services/XmlTvWriter.ts` (`makeXmlTvProgram`): pass `channel` (or resolved `EffectiveChannelGuideSettings`) into `makeXmlTvProgram` so `useShowPoster` is evaluated per channel rather than globally.
4. **Channel save & guide invalidation**:
   - `server/src/db/channel/BasicChannelRepository.ts` & `server/src/db/converters/channelConverters.ts`: persist, copy (in `copy` channel creation), and serialize `guideSettings` and nullable `guideMinimumDuration`.
   - `server/src/api/channelsApi.ts` (`PUT /channels/:id`): if `guideSettings` or `guideMinimumDuration` changed, call `guideService.updateCachedChannel(channel.uuid, true)` to recalculate that channel's guide and rewrite XMLTV (no lineup regeneration needed unless `programmingHours` increased on a `rebuildEachCycle` channel, in which case trigger `SlotCycleBoundaryService` or let the boundary task extend it).
   - `TvGuideService.makePlaceholderChannel`: add `guideSettings: null`.

#### 2.4 Web UI

- `web/src/components/channel_config/ChannelEpgConfig.tsx` & `web/src/components/channel_config/EditChannelForm.tsx`:
  - Load global `xmlTvSettings` via `useXmlTvSettings` so each override field clearly shows what it inherits (e.g., `Use global default (12 hours)` / `Use global default (Off)`).
  - Add a "Guide & XMLTV Overrides" section under the channel's **EPG** tab with clearable / inherit-default controls for:
    - Min. Visible Program Duration (`guideMinimumDuration` — nullable, inherits global `guideMinimumDurationMs`)
    - Guide Length (`programmingHours`)
    - Use Show Posters (`useShowPoster`)
    - Max Padding / Melding Length (`maxPaddingLengthMs`)
    - Max Flex Block Duration (`maxFlexDurationMs`)
    - Slot-Attached Filler Mode (`slotFillerGuideMode`)
    - Standalone Filler Slot Mode (`fillerSlotGuideMode`)
  - Include `guideSettings` in `EditChannelTabsProps` under `'epg'` so validation errors route to the EPG tab.

---

### Phase 3: Bounded XMLTV Templating (Longer-Term)

Deliver customizable XMLTV output without exposing raw XML generation or arbitrary code execution.

#### 3.1 Core Design: Field-Level Templates, Not Raw XML

- `@iptv/xmltv` continues to own XML structure, DTD element ordering (`icon` before `episode-num`, `image` last), and escaping.
- Users configure **text templates for specific XMLTV fields**, plus a small set of structured XMLTV toggles for non-text elements.
- Every rendered string passes through the existing XML escaping in `XmlTvWriter`, guaranteeing well-formed XMLTV regardless of user input.

#### 3.2 Structured XMLTV Toggles (covers common asks without templates)

Add optional settings (global in `XmlTvSettings`, overridable in `ChannelGuideSettings`):

- `previouslyShown`: `'always' | 'never'` (default `'always'`, matching current hardcoded `<previously-shown/>` in `XmlTvWriter.ts`).
- `includeCredits` / `includeGenres` / `includeKeywords` (all default `true`) — useful for clients that choke on large XMLTV payloads.

#### 3.3 Field Templates (CEL + Simple Built-In Presets)

Allow optional CEL expressions (returning `string`) for:

- `programme.title`
- `programme.subTitle`
- `programme.desc`
- `channel.displayName` (or per-program-type overrides if users want separate expressions for `episode` / `movie` / `track` / `flex` without writing nested ternaries)

**Engine (`@marcbachmann/cel-js`):**

- Reuse the already-installed `@marcbachmann/cel-js` (same stack as `server/src/services/CelEvaluationService.ts`).
- Compile each CEL expression **once** per `XmlTvWriter.write()` call into a reusable evaluator so serializing thousands of programmes does not regress the event-loop batching in `XmlTvWriter.ts`.
- Restrict the CEL environment to pure string/boolean/numeric evaluation on a whitelisted read-only context object (no side effects, bounded expression length, strict string return type).

**Simple presets for non-CEL users:**

- Ship a curated set of named presets in the UI dropdown (each backed by a readable CEL expression), e.g.:
  - **Default** (built-in Tunarr formatting)
  - **Title with Year** (e.g., `Movie (1999)`)
  - **Show + Episode Code** (e.g., `S01E02 - Episode Title` in `subTitle`, or `Show (S01E02)` in `title`)
  - **Artist - Track** (for music channels)
  - **Custom (CEL)** — opens the CEL expression editor pre-populated with the selected preset's expression so users can tweak rather than write from scratch.

**Whitelisted read-only CEL context:**

- `channel`: `{ name, number, groupTitle, guideFlexTitle }`
- `program`: `{ type, title, summary, plot, year, originalAirDate, rating, durationMinutes, genres }`
- `show`: `{ title, year, rating }` (empty strings / `0` when not an episode)
- `season`: `{ number, paddedNumber, title }`
- `episode`: `{ number, paddedNumber, code }` (`code` = e.g. `S01E02`)
- `album` / `artist`: `{ title, name, year }`
- `guide`: `{ isPaused }`

#### 3.4 Validation, Safety & Preview

- Compile and type-check every CEL expression (must evaluate to `string`) at API save time -> HTTP 400 with CEL parse/type error messages.
- Enforce a reasonable expression length limit (e.g., 1,000 chars per field) and fall back cleanly to default formatting if an expression evaluates to empty/error for `title` (since XMLTV `<title>` is required), logging once per write.
- Provide a preview endpoint (`POST /api/xmltv-settings/preview-template`) evaluated against representative sample items (episode, movie, track, flex) so users see rendered output immediately in the settings UI before saving.

---

## 4. Verification Plan

- **Phase 1 tests:**
  - `TvGuideService.test.ts`: test `maxPaddingLengthMs` (custom value + `0` disables melding), `maxFlexDurationMs` (custom split boundary), `slotFillerGuideMode` vs `fillerSlotGuideMode` (`'meld'`, `'flex'`, `'show'`, plus mid-roll invariant), and global `guideMinimumDurationMs` fallback.
  - `xmltvSettingsApi` tests: strict validation and partial `PUT` preservation.
  - `XmlTvSettingsPage.test.tsx`: form render, dirty tracking, restore defaults.
- **Phase 2 tests:**
  - `resolveChannelGuideSettings` unit tests (inheritance, explicit override, `0` / `false` falsy overrides not falling back to global, nullable `guideMinimumDuration` inheriting global).
  - `TvGuideService.test.ts`: per-channel `programmingHours`, `guideMinimumDuration`, `maxPaddingLengthMs`, `maxFlexDurationMs`, `slotFillerGuideMode`, `fillerSlotGuideMode`.
  - `XmlTvWriter.test.ts`: per-channel `useShowPoster` override alongside a channel inheriting global `useShowPoster`.
  - `SlotCycleBoundaryService.test.ts`: `rebuildEachCycle` channel respects overridden `programmingHours`.
  - `channelWriteValidation.test.ts`: `StrictChannelGuideSettingsSchema` rejects invalid values and accepts `null`/`undefined`.
  - `channelsApi` test: updating `guideSettings` or `guideMinimumDuration` triggers guide recalculation and XMLTV rewrite.
- **Phase 3 tests:**
  - CEL template compiler/evaluator unit tests (all built-in presets, custom CEL expressions, missing fields, XML special characters `<>&"'`, invalid/non-string CEL rejected, empty title fallback).
  - `XmlTvWriter.test.ts`: rendered output validates DTD child order and escaping.
- Run `pnpm preflight` before opening each PR.

---

## 5. Prerequisites for Precalculated Dynamic Flex (Future / Separate Track)

Dynamic channel flex (`type: 'offline'` in `lineup.items`) is currently picked at stream time by `server/src/services/scheduling/FillerPickerV2.ts`, so it cannot appear as concrete programs in the guide without the following prerequisites:

1. **Persistent `channelSeed` on `Channel`** (separate from lineup-only `scheduleSeed`):
   - Auto-generated on channel creation (and rotatable on demand), present for both manual and slot-scheduled channels.
   - Passed into `FillerPickerV2` (e.g., seeded from `(channelSeed, gapStartTimeMs)`) instead of the global unseeded `random`.
2. **In-memory "future play history" buffer (merged with real `ProgramPlayHistoryDB`)**:
   - As upcoming `offline` gaps across the guide horizon are resolved in chronological order, each picked filler clip is appended to a per-channel in-memory buffer with its scheduled future timestamp (`{ programUuid, fillerListId, playedAt }`).
   - `FillerPickerV2.pickFiller` takes the union of **real past play history** (`ProgramPlayHistoryDB`) + **buffered future picks prior to the current gap's timestamp**, so `fillerRepeatCooldown` and per-list `cooldown` work seamlessly across consecutive gaps in the guide.
3. **Shared consumption by `StreamProgramCalculator` (and `etv_next` callbacks)**:
   - At stream time, `StreamProgramCalculator` reads the pre-resolved filler sequence from that buffer (seeking into the active clip on mid-gap tune-in) rather than re-running `FillerPickerV2` with `remainingDuration`. This guarantees 100% guide/stream parity even when earlier gaps went unwatched.
   - Real plays continue writing to `ProgramPlayHistoryDB`; buffer entries in the past age out as time advances.
4. **Invalidation & restart semantics**:
   - Invalidate future buffer entries (`> now`) whenever a channel's lineup, filler collections, or filler cooldowns change.
   - Decide whether an in-memory-only buffer is sufficient (rebuilt deterministically on restart from `channelSeed` + `ProgramPlayHistoryDB`, with minor drift possible only for unwatched gaps prior to restart) or whether the resolved window should be persisted.

---

## 6. Settled Design Decisions (2026-12-18)

1. **Scheduled filler granularity:** Split into `slotFillerGuideMode` (slot-attached `pre`/`post`/`head`/`tail`/`fallback`) and `fillerSlotGuideMode` (standalone `type: 'filler'` slots), both global + per-channel overridable. Mid-roll filler always stays invisible/melded.
2. **`guideMinimumDuration`:** Add global default `guideMinimumDurationMs` in `XmlTvSettings` and make `channel.guideMinimumDuration` nullable so channels inherit when unset.
3. **Phase 3 template syntax:** CEL expressions via `@marcbachmann/cel-js`, paired with curated built-in presets for users who don't want to write CEL.
4. **`enableImageCache`:** Left untouched.
