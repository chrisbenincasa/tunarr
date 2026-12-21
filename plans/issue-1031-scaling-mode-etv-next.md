# Issue #1031: Video Scaling Mode (`crop` / `scale_and_pad` / `stretch`) on `etv-next`

**Issue:** https://github.com/chrisbenincasa/tunarr/issues/1031  
**Date:** 2026-12-15  
**Scope:** Wire `scalingMode` end-to-end in Tunarr for the ErsatzTV next (`etv_next`) backend. Deliberately out of scope: parity in Tunarr's legacy FFmpeg pipeline builders (which are slated for removal).

---

## Background

The pinned `etv-next` channel config schema (`https://ersatztv.org/channel/version/0.1.5`) already supports `normalization.video.scaling_mode` in `server/src/stream/etv/schema/channel_config.json` (and generated Zod schema `server/src/stream/etv/generated/channelConfig.ts`):

- `scale_and_pad` _(default)_ — Scale to fit inside the frame and pad the rest with black.
- `crop` — Scale to cover the frame and crop the overflow (e.g. 16:9 → 4:3 or 2.39:1 → 16:9 without bars).
- `stretch` — Scale to fill the frame, ignoring the aspect ratio.

This is a channel-level setting in `channel_config.json` (not per-item in `playout.json`). Tunarr's `EtvNextChannelConfigMapper` currently omits `scaling_mode`, so `etv-next` always falls back to `scale_and_pad`.

---

## Design Decisions

1. **Attach to `TranscodeConfig`:** `TranscodeConfig` already owns `resolution`, `videoFormat`, `deinterlaceVideo`, and `normalizeFrameRate`, and `EtvNextChannelConfigMapper.toChannelConfig` builds `channel.json` solely from `TranscodeConfigOrm` + global `FfmpegSettings`. Keeping `scalingMode` on `TranscodeConfig` lets users define reusable profiles (e.g. "4:3 Crop", "1080p Crop") and keeps mapping and compatibility notices unified.
2. **Expose all three upstream modes:** `scale_and_pad` (default), `crop`, and `stretch`. Including `stretch` alongside `crop` adds zero extra complexity since `etv-next` already implements all three.
3. **No legacy FFmpeg pipeline parity:** Channels using Tunarr's legacy FFmpeg pipeline will continue to scale-and-pad regardless of `scalingMode`. The Scaling Mode selector stays visible in the transcode config form with helper text noting that `crop` and `stretch` require the ErsatzTV next backend, and the Channel Transcoding page warns if a legacy-pipeline channel is assigned a config using `crop` or `stretch`.

---

## Implementation Steps

### 1. Database Schema & Migration

- **`server/src/db/schema/TranscodeConfig.ts`**
  - Define `TranscodeVideoScalingModes = ['scale_and_pad', 'crop', 'stretch'] as const`, its union type `TranscodeVideoScalingMode`, and const object if matching sibling enums.
  - Add column to `transcode_config`:
    ```ts
    scalingMode: text({ enum: TranscodeVideoScalingModes })
      .notNull()
      .default('scale_and_pad'),
    ```
  - Add a `check('transcode_config_scaling_mode_check', inArray(table.scalingMode, table.scalingMode.enumValues).inlineParams())` constraint to match the other enum columns.
  - Add `'scalingMode'` to `TranscodeConfigColumns`.
  - Set `scalingMode: 'scale_and_pad'` in `defaultTranscodeConfig` and `defaultTranscodeConfigLegacy`.
- **Drizzle migration**
  - Generate the migration via the `new-migration` workflow (`ALTER TABLE transcode_config ADD COLUMN scaling_mode text DEFAULT 'scale_and_pad' NOT NULL`).
- **`server/src/db/converters/transcodeConfigConverters.ts`**
  - `transcodeConfigOrmToDto` spreads `...config`; verify `scalingMode` passes through with the exact DTO type (no nullability mismatch since the column is `NOT NULL`).

### 2. Shared Types & API Client

- **`types/src/schemas/transcodeConfigSchemas.ts`**
  - Add `SupportedTranscodeVideoScalingModes = ['scale_and_pad', 'crop', 'stretch'] as const`.
  - Add `scalingMode: z.enum(SupportedTranscodeVideoScalingModes).default('scale_and_pad')` to `TranscodeConfigSchema`.
- **`types/src/TranscodeConfig.ts`**
  - Export `SupportedTranscodeVideoScalingMode = TupleToUnion<typeof SupportedTranscodeVideoScalingModes>`.
- **Regenerate OpenAPI & web client**
  - Run the `regen-api` workflow so `web/src/generated/types.gen.ts` and SDK hooks include `scalingMode`.

### 3. `etv-next` Config Mapping

- **`server/src/stream/etv/EtvNextChannelConfigMapper.ts`**
  - Import `ScalingMode` and `ScalingModeSchema` from `./generated/channelConfig.ts`.
  - Derive `supportedScalingModes = new Set<string>(ScalingModeSchema.options)` and `isSupportedScalingMode`, matching `videoFormat`, `audioFormat`, and `accel`.
  - Narrow `transcodeConfig.scalingMode` in `checkSupport` (pushing an `UnsupportedSetting` if a future Tunarr mode has no upstream counterpart, and returning `scalingMode` in `SupportedCodecs` / validated struct).
  - Always emit `scaling_mode: scalingMode` inside `normalization.video` in `toChannelConfig` (including `scale_and_pad`), so `channel.json` is explicit regardless of upstream defaults.
  - Both `EtvNextSession.ts` and `EtvNextTroubleshootRunner.ts` already build `channel.json` via `toChannelConfig`, so no session changes are required.

### 4. Web UI

- **`web/src/components/settings/ffmpeg/defaultNewTranscodeConfig.ts`**
  - Add `scalingMode: 'scale_and_pad'`.
- **`web/src/components/settings/ffmpeg/TranscodeConfigVideoSettingsForm.tsx`**
  - Add a **Scaling Mode** `BasicSelectInput` directly below the `Resolution` field with options:
    - `scale_and_pad` — _Scale and Pad_ (default)
    - `crop` — _Crop to Fill_
    - `stretch` — _Stretch_
  - Add concise helper text explaining each mode and noting that `crop` and `stretch` require the ErsatzTV next backend.
- **`web/src/components/settings/ffmpeg/TranscodeConfigsTable.tsx`**
  - Add a **Scaling Mode** column displaying the human-readable mode label (_Scale and Pad_, _Crop to Fill_, _Stretch_) so users maintaining padded and cropped profiles at the same resolution can distinguish them at a glance.
- **`web/src/components/channel_config/ChannelTranscodingConfig.tsx`**
  - When a channel is _not_ routed through ErsatzTV next (neither `etvNextEnabledGlobally` nor `useEtvNext`) and its selected `TranscodeConfig` has `scalingMode !== 'scale_and_pad'`, display a warning `Alert` noting that non-default scaling modes require the ErsatzTV next backend and the channel will fall back to scale-and-pad.
- **Test / story fixtures**
  - Update any fixtures constructing a full `TranscodeConfig` or `TranscodeConfigOrm`:
    - `web/src/components/settings/ffmpeg/TranscodeConfigsTable.test.tsx`
    - `web/src/components/channels/channelStoryFixtures.ts` (if applicable)
    - `server/src/stream/etv/EtvNextChannelConfigMapper.test.ts`
    - `server/src/stream/etv/EtvNextSession.test.ts`
    - `server/src/stream/etv/EtvNextTroubleshootRunner.test.ts`
    - `server/src/stream/etv/EtvNextOfflineSoundtrack.local.test.ts`
    - `server/src/ffmpeg/FfmpegPlaybackParamsCalculator.test.ts`
    - `server/src/ffmpeg/FfmpegStreamFactory.test.ts`
    - `server/scripts/etv-smoke.ts` and `server/scripts/etv-smoke-ext.ts`

---

## Verification

1. **Unit & contract tests**
   - Add test cases in `server/src/stream/etv/EtvNextChannelConfigMapper.test.ts` verifying `scale_and_pad`, `crop`, and `stretch` map to `normalization.video.scaling_mode`.
   - Run the full `check` workflow (typecheck, lint, unit tests across `types`, `shared`, `server`, `web`, including `zodContractAudit.test.ts` and `TranscodeConfig.test.ts`).
2. **End-to-end stream check (`stream-repro`)**
   - Boot a throwaway server with `--backend etv_next`, a 4:3 transcode config (`640x480` or `1440x1080`) with `scalingMode: 'crop'`, and a 16:9 synthetic clip.
   - Verify the generated `channel.json` contains `"scaling_mode": "crop"`, inspect the logged FFmpeg filtergraph to confirm scale + crop (no pad), and confirm the captured segments match the target dimensions with no errors.
