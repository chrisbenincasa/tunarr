# Docs screenshot refresh

> **Status (12/07/2026):** Implemented on branch `docs/screenshot-refresh`, uncommitted. `pnpm docs:screenshots` passes 26 shot tests from an empty database. Next: maintainer review, then commit and open a docs PR to `main`.

## Goal

- Replace every outdated Tunarr UI screenshot in `docs/` and `README.md`
- Make the next sweep one command

## Decisions

| Question                             | Decision                                                      |
| ------------------------------------ | ------------------------------------------------------------- |
| Plex and Jellyfin client screenshots | Skip. List the stale ones in the PR for a manual recapture    |
| Capture tool                         | Checked in under `e2e/docs-screenshots/`                      |
| Prose that no longer matches the UI  | Fix it in the same PR                                         |
| Unreferenced images                  | Delete them                                                   |
| Theme and width                      | Dark theme, 1440px viewport, matching the release-post recipe |

## Design

- `e2e/docs-screenshots/media.ts` generates demo clips with public-domain titles, NFO metadata, and posters
- `e2e/docs-screenshots/seed.ts` builds the demo dataset through the API
- `e2e/docs-screenshots/screenshots.spec.ts` captures one image per shot, written straight to `docs/assets/`
- `e2e/playwright.docs.config.ts` runs it against its own data directory (`e2e/.data-docs`)
- `pnpm docs:screenshots` in `e2e/` runs the whole thing

## Out of scope

- Plex and Jellyfin client screenshots (`docs/configure/clients/`)
- `docs/assets/docker-desktop.webp`
- Blog post images, which record what a release looked like

## Results

- 38 Tunarr screenshots regenerated, plus the two README images in `design/`
- 19 images deleted: 13 that no page referenced, and 6 merged or dropped while rewriting pages
- Prose updated on 14 pages to match the current UI

## Follow-ups

- Plex and Jellyfin client screenshots in `docs/configure/clients/` need a manual recapture
- UI copy bug: the **Auto Deinterlace Video** helper text describes watermarks
- Accessibility: the **Filler List** select on the channel Flex tab has no accessible name
