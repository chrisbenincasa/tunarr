# Issue #2430: Troubleshooter subtitle selection disagrees with StreamSelector

> **Status (12/14/2026):** Fix implemented on branch `investigate/2430`. Both remaining divergences from the Nov 7 triage brief are fixed and covered by unit tests. Next step: open PR targeting `main`.

## Report

- Filed by maintainer (`chrisbenincasa`) on 2026-11-05 during review of #1874; narrowed on 2026-11-07 after #1876 landed `evaluateStreamSelectionChain` in `TroubleshootService`.
- Two remaining divergences: (1) programs with no audio streams get no subtitle evaluation, and (2) passthrough channels (`remux` or HLS Direct v2) are traced without `{ preferTextBased: true }` and without reporting which path was traced.

## Verdict

- **Real — still present on `origin/main` (`bfa36c263`).** No PR or commit since #1876 / #2181 has addressed the two remaining items.

## Root cause

1. **No audio streams (`server/src/services/TroubleshootService.ts:521-613`):**
   `traceStreamSelection` guards evaluation with `if (isNonEmptyArray(audioStreams) && mediaSourceId !== null)` (line 521) and otherwise sets `trace.subtitleReason = 'No audio streams available'` (line 612) without evaluating the chain or calling `evaluateSubtitleSelectionChain`. In playback, passthrough calls `StreamSelector.selectSubtitleStream` (`server/src/ffmpeg/FfmpegStreamFactory.ts:643`), which evaluates subtitles even without audio. (Note: transcode playback in `FfmpegStreamFactory.ts:529-602` also currently skips subtitle selection when `audioDetails` is absent.)
2. **Passthrough hint and traced path (`server/src/services/TroubleshootService.ts:285-292,540-547`):**
   `traceStreamSelection` does not receive `transcodeConfig` or `channel.streamMode` and calls `evaluateStreamSelectionChain` with no `hints` argument. Playback computes `isPassthrough` inline (`server/src/ffmpeg/FfmpegStreamFactory.ts:332-333`) and passes `hints: { preferTextBased: true }` on passthrough (`FfmpegStreamFactory.ts:648`), which allows unextracted embedded text subtitles to be picked. `StreamSelectionTraceSchema` (`types/src/schemas/troubleshootSchemas.ts:77-84`) has no path field and `web/src/pages/system/TroubleshootPage.tsx:752-885` displays none.

## Updates since the Nov 7 brief

- **#2181 (`738878d7b`) already merged** and does _not_ hard-code `{ preferTextBased: true }` in `StreamSelectionPreviewService.ts:147-151`; it uses `{ allowUnextracted: true }`. Only its comment ("Troubleshoot traces a transcode session") will need a minor tweak once Troubleshoot also traces passthrough.
- **`troubleshootEtvNext` (`server/src/services/TroubleshootService.ts:647`)** calls `traceStreamSelection`, so the brief's note that etv-next returns before the trace is slightly outdated (though keeping etv-next out of scope still makes sense).

## Evidence

- Inspected `origin/main` (`bfa36c263`, 2026-12-14) for `TroubleshootService.ts`, `FfmpegStreamFactory.ts`, `StreamSelectionPreviewService.ts`, `troubleshootSchemas.ts`, and `TroubleshootPage.tsx`.
- Ran `vitest run src/services/TroubleshootService.test.ts` (3/3 passed; existing test at line 149 asserts the transcode-only unextracted-subtitle behavior).

## Draft reply

Confirmed still present on `main` (`bfa36c263`). Both items in the Nov 7 triage brief remain unaddressed:

- `TroubleshootService.traceStreamSelection` still skips subtitle evaluation with `"No audio streams available"` when `audioStreams` is empty (`TroubleshootService.ts:521,612`).
- It still passes no `hints` to `evaluateStreamSelectionChain` (`TroubleshootService.ts:540-547`), `isPassthrough` is still inline in `FfmpegStreamFactory.ts:332-333`, and `StreamSelectionTraceSchema` / `TroubleshootPage` don't report the traced path yet.

One small update to the checklist: #2181 merged using `{ allowUnextracted: true }` in `StreamSelectionPreviewService.ts:151` (not `{ preferTextBased: true }`), so that item only needs a comment update once Troubleshoot supports passthrough.
