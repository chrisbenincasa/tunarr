# Stream Selection

Most media files carry more than one audio track and several subtitle tracks. **Stream selection profiles** decide which audio track plays and which subtitle track, if any, is shown.

Manage profiles under **Profiles > Stream Selection**.

## Concepts

A **profile** is an ordered list of **rules**. Each rule has:

- a **condition**, which decides whether the rule applies to the program being played
- an **audio action**, which picks the audio track
- a **subtitle action**, which picks a subtitle track or turns subtitles off

Rules are checked from top to bottom, and **the first rule whose condition matches wins**. Its actions are final: if a rule matches but its actions can't find a suitable track (for example, it asks for Japanese audio and the file has none), Tunarr uses the file's default audio track and shows no subtitles. It does not move on to the next rule.

Put specific rules first and a catch-all rule (condition `true`) last.

## Where profiles apply

A profile can be assigned to:

- a **channel**, under **Channels > Edit > Streaming > Audio & Subtitles**
- a **filler list**, on the filler list's edit page
- a **playlist**, on the playlist's edit page

When a program plays, Tunarr looks for a profile in this order:

1. **Source** — the playlist the program was scheduled from, or the filler list it is playing from. A filler list's profile applies only when the program plays *as filler*. The same episode scheduled normally uses the channel's profile.
2. **Channel** — the channel's profile.
3. **Default** — the profile marked as the default.
4. **Built-in** — the locked *Tunarr Default* profile.

If a profile has **no rule whose condition matches**, Tunarr moves on to the next profile in the list. This lets a filler list or playlist profile hold only a few special cases, while the channel's profile handles everything else.

A channel's fallback clip (see [Flex](channels/flex.md)) always uses the channel's profile.

## The default and built-in profiles

Tunarr ships with a locked **Tunarr Default** profile. It picks the file's default audio track and shows no subtitles. It can't be edited or deleted, but you can view it, duplicate it, and assign it.

One profile is marked as the **default**. It applies to everything that has no profile of its own. Change it with the **Default profile** selector on the profiles page, or the star button on a profile's row. If you delete the default profile, the built-in profile becomes the default.

## Upgrading from earlier versions

Earlier versions chose streams using two separate settings: a global list of preferred audio languages under **Settings > FFmpeg**, and an **Enable Subtitles** switch plus subtitle language preferences on each channel.

Releases **v2026.11.2 through v2026.12.1** automatically converted these legacy settings into profiles on upgrade:

- **Migrated Defaults** holds your preferred audio languages, with subtitles off, and becomes the default profile. If you have no preferred audio languages, or already chose a default profile, Tunarr skips it.
- For every distinct combination of subtitle preferences among channels that had subtitles enabled, Tunarr creates one profile named after its languages (for example, *Migrated: eng, spa subtitles*), and assigns it to those channels. A channel whose subtitle languages are all set to **None** gets no profile, so it uses the default and shows no subtitles.

When upgrading through those releases, playback should be unchanged with one exception. The old settings could give each subtitle language its own filter, such as forced-only German but any English. A migrated profile applies the top-priority language's filter, and its image-based and external options, to every language in the list. If your languages used different filters, check the migrated profile and split it into one rule per language if needed. The old settings are no longer shown. Subtitles are now controlled entirely by the profile, so to turn subtitles off for a channel, assign a profile whose subtitle action is **Disable**.

> **Upgrading from v2026.11.1 or earlier (including v1.3.x)?** Newer releases remove the automatic converter, drop the legacy subtitle tables and column, and ignore `ffmpeg.languagePreferences` in `settings.json`. Upgrading straight from v2026.11.1 or earlier to a release newer than v2026.12.1 skips the conversion, so channels silently fall back to the built-in default (subtitles off). To keep your old preferences, upgrade to **v2026.12.1** (or another release from v2026.11.2 through v2026.12.1) and start Tunarr once so the conversion runs, then upgrade to the latest release—or recreate your preferences as profiles manually after upgrading.

## Actions

### Audio

| Action | Behavior |
| ------ | -------- |
| Default | The track the media marks as selected, then the one marked default, then the first track. |
| By language | The first track matching a language in the list, in list order. Drag languages or use the arrows to change the order. Can prefer the track with the most or fewest channels. Falls back to Default. |
| By title | The first track whose title contains the given text, such as `Commentary`. The title is the track name stored in the file, as your media server reports it. Falls back to Default. |

### Subtitles

| Action | Behavior |
| ------ | -------- |
| Disable | No subtitles. |
| Default | The subtitle track marked as default, if any. |
| By language | The first track matching a language in the list, in list order. Can be limited to forced or default tracks, and can exclude image-based or external subtitles. The **None** filter selects no subtitles. |

Language codes accept ISO 639-1 (`en`) and both ISO 639-2 forms (`ger` and `deu`); they are treated as equivalent. To add a language that isn't in the audio picker, type its 2- or 3-letter code and press Enter.

## Conditions

Conditions are written in [CEL](https://cel.dev). The profile editor's **Basic** mode builds common conditions for you; switch to **CEL** for anything else.

Basic mode covers program type, program title, show title, genre, library, audio and subtitle languages, and audio channel count. A condition that Basic mode can't represent opens in CEL mode.

| Field | Type | Description |
| ----- | ---- | ----------- |
| `program.title` | string | The program's title |
| `program.type` | string | `movie`, `episode`, `track`, `music_video`, or `other_video` |
| `program.showTitle` | string | The show's title for an episode; empty for anything else |
| `program.genres` | list of strings | Genre names from your media server. An episode includes its show's genres. |
| `program.libraryId` | string | Tunarr's ID for the library the program came from. Pick the library in Basic mode rather than typing the ID. |
| `channel.name` | string | The channel's name |
| `channel.number` | number | The channel's number |
| `audio.languages` | list of strings | Languages of the file's audio tracks |
| `audio.streams` | list | Audio tracks, each with `index`, `language`, `codec`, `channels`, `title`, `default`, `selected` |
| `subtitle.languages` | list of strings | Languages of the file's subtitle tracks |
| `subtitle.streams` | list | Subtitle tracks, each with `index`, `language`, `codec`, `type`, `title`, `default`, `forced`, `sdh` |

Text comparisons are exact and case-sensitive. `"Anime" in program.genres` does not match a genre named `anime`, so use the spelling your media server shows.

Helper functions, which treat equivalent language codes as equal:

| Function | Description |
| -------- | ----------- |
| `hasAudioLang("jpn")` | The file has an audio track in the language |
| `hasSubtitleLang("eng")` | The file has a subtitle track in the language |
| `hasLang("spa")` | Either of the above |
| `isMultiLanguage()` | The file has audio in two or more languages |

## Examples

**Japanese audio with English subtitles when available, otherwise defaults:**

| Condition | Audio | Subtitles |
| --------- | ----- | --------- |
| `hasAudioLang("jpn")` | By language: `jpn` | By language: `eng` |
| `true` | Default | Disable |

**No subtitles on bumpers:** create a profile with a single rule (`true`, Default audio, Disable subtitles) and assign it to your bumpers filler list.

**Surround sound for movies:**

| Condition | Audio | Subtitles |
| --------- | ----- | --------- |
| `program.type == "movie"` | By language: `eng`, prefer most channels | Disable |

**Anime by genre:** Japanese audio with English subtitles for anything tagged *Anime*, defaults for everything else.

| Condition | Audio | Subtitles |
| --------- | ----- | --------- |
| `"Anime" in program.genres` | By language: `jpn` | By language: `eng` |
| `true` | Default | Disable |

**Anime by library:** if your anime lives in its own library, choose **Library** in Basic mode and pick it. The condition looks like `program.libraryId == "…"`.

**One show dubbed:** English audio for a single show. Assign this profile to the channel. Programs from other shows match no rule, so they fall through to the default profile.

| Condition | Audio | Subtitles |
| --------- | ----- | --------- |
| `program.showTitle == "Cowboy Bebop"` | By language: `eng` | Disable |

**Commentary channel:** a channel that plays movies with their commentary track.

1. Create a smart collection with the search `type = "movie" AND audio_title ~ "commentary"`. In the search builder, pick **Audio Track Title** and **contains**. Track title matching ignores case.
2. Add the collection to a channel and assign it this profile:

| Condition | Audio | Subtitles |
| --------- | ----- | --------- |
| `true` | By title: `Commentary` | Disable |

**Subtitle Track Title** works the same way for subtitles, for example `subtitle_title ~ "sdh"`.

## Testing rules

The **Test** panel at the bottom of the profile editor runs the rules you are editing against a real program, including changes you haven't saved.

1. Search for a program.
2. Optionally pick a channel, which supplies `channel.name` and `channel.number` to conditions.
3. Click **Run**.

The panel shows whether each rule's condition matched, highlights the rule that would apply, and lists the audio and subtitle tracks it would pick. Conditions that don't parse are flagged. If you change the rules, the program, or the channel after a run, the panel marks the result as out of date.

The test checks only the profile you are editing. If no rule matches, it says so; during playback, Tunarr would move on to the next profile (see [Where profiles apply](#where-profiles-apply)). To see the whole chain for a program on a channel, use the panel's Troubleshoot link.

The test reports the track your rules pick from the source file. Troubleshoot traces a real transcode, which can use an embedded text subtitle only after Tunarr has extracted it. Until then, Troubleshoot can report no subtitle where the test shows one.

## Debugging

To see why a program played with the audio or subtitles it did, open **System > Troubleshoot**, pick the program and channel, and run it. The **Stream Selection** section lists each profile Tunarr checked, in order, with every rule's result. The rule that was applied is highlighted. See [Stream Troubleshooter](../misc/troubleshooting.md).
