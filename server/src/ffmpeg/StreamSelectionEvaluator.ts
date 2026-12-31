import type {
  AudioAction,
  StreamSelectionLevel,
  StreamSelectionProfile,
  StreamSelectionRule,
  SubtitleAction,
} from '@tunarr/types/schemas';
import type { NonEmptyArray } from 'ts-essentials';
import type { ContentBackedStreamLineupItem } from '../db/derived_types/StreamLineup.ts';
import type {
  CelEvaluationService,
  StreamSelectionCelContext,
} from '../services/CelEvaluationService.ts';
import { LanguageService } from '../services/LanguageService.ts';
import type { ResolvedStreamSelectionProfile } from '../services/StreamSelectionProfileResolver.ts';
import type {
  AudioStreamDetails,
  SubtitleStreamDetails,
} from '../stream/types.ts';
import { isImageBasedSubtitle } from '../stream/util.ts';
import { isDefined } from '../util/index.ts';
import { LoggerFactory } from '../util/logging/LoggerFactory.ts';
import { SubtitleStreamPicker } from './SubtitleStreamPicker.ts';

const logger = LoggerFactory.child({ className: 'StreamSelectionEvaluator' });

export type StreamSelectionResult = {
  audioStream: AudioStreamDetails;
  subtitleStream: SubtitleStreamDetails | null;
};

export function buildCelContext(
  audioStreams: readonly AudioStreamDetails[],
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  channel: { name: string; number: number },
  program: Pick<StreamSelectionCelContext['program'], 'title' | 'type'> &
    Partial<StreamSelectionCelContext['program']>,
): StreamSelectionCelContext {
  const audioLanguages = [
    ...new Set(
      audioStreams
        .map(
          (s) => s.languageCodeISO6392 ?? s.languageCodeISO6391 ?? s.language,
        )
        .filter(isDefined),
    ),
  ];

  const subtitleLanguages = [
    ...new Set(
      (subtitleStreams ?? [])
        .map(
          (s) => s.languageCodeISO6392 ?? s.languageCodeISO6391 ?? s.language,
        )
        .filter(isDefined),
    ),
  ];

  return {
    audio: {
      streams: audioStreams.map((s) => ({
        index: s.index,
        language:
          s.languageCodeISO6392 ?? s.languageCodeISO6391 ?? s.language ?? '',
        codec: s.codec ?? '',
        channels: s.channels ?? 0,
        title: s.title ?? '',
        default: s.default ?? false,
        selected: s.selected ?? false,
      })),
      languages: audioLanguages,
    },
    subtitle: {
      streams: (subtitleStreams ?? []).map((s) => ({
        index: s.index ?? 0,
        language:
          s.languageCodeISO6392 ?? s.languageCodeISO6391 ?? s.language ?? '',
        codec: s.codec ?? '',
        type: s.type,
        title: s.title ?? '',
        default: s.default ?? false,
        forced: s.forced ?? false,
        sdh: s.sdh ?? false,
      })),
      languages: subtitleLanguages,
    },
    channel,
    program: {
      showTitle: '',
      genres: [],
      libraryId: '',
      ...program,
    },
  };
}

export type StreamSelectionHints = {
  /** Sort text subtitles first and return embedded text subtitles unextracted. */
  preferTextBased?: boolean;

  /**
   * Return embedded text subtitles unextracted without changing the sort.
   * For callers that report the source stream rather than play it.
   */
  allowUnextracted?: boolean;
};

export type StreamSelectionRuleTrace = {
  label?: string;
  condition: string;
  matched: boolean;
};

export type ProfileRuleEvaluation = {
  rules: StreamSelectionRuleTrace[];
  // Index into profile.rules of the first matching rule, or null if none
  // matched.
  matchedRuleIndex: number | null;
};

/**
 * Evaluates every rule condition in a profile. Only the first match is
 * applied, but all rules are evaluated so that traces can show which other
 * rules would have matched.
 */
export function evaluateProfileRules(
  profile: StreamSelectionProfile,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
): ProfileRuleEvaluation {
  let matchedRuleIndex: number | null = null;
  const rules = profile.rules.map((rule, idx) => {
    const matched = !!celService.evaluate(rule.condition, celContext);
    if (matched && matchedRuleIndex === null) {
      matchedRuleIndex = idx;
    }
    return { label: rule.label, condition: rule.condition, matched };
  });
  return { rules, matchedRuleIndex };
}

function findMatchingRule(
  profile: StreamSelectionProfile,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
): StreamSelectionRule | undefined {
  const { matchedRuleIndex } = evaluateProfileRules(
    profile,
    celService,
    celContext,
  );
  return matchedRuleIndex !== null
    ? profile.rules[matchedRuleIndex]
    : undefined;
}

async function applyRule(
  rule: StreamSelectionRule,
  audioStreams: NonEmptyArray<AudioStreamDetails>,
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<StreamSelectionResult> {
  const audioStream = resolveAudioAction(rule.audioAction, audioStreams);
  const subtitleStream = await resolveSubtitleAction(
    rule.subtitleAction,
    subtitleStreams,
    lineupItem,
    hints,
  );
  return { audioStream, subtitleStream };
}

function noMatchResult(
  audioStreams: NonEmptyArray<AudioStreamDetails>,
): StreamSelectionResult {
  return {
    audioStream: selectDefaultAudioStream(audioStreams),
    subtitleStream: null,
  };
}

/**
 * Evaluates a single profile. If no rule matches, the default audio stream
 * is chosen and subtitles are disabled.
 */
export async function evaluateStreamSelectionProfile(
  profile: StreamSelectionProfile,
  audioStreams: NonEmptyArray<AudioStreamDetails>,
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<StreamSelectionResult> {
  const rule = findMatchingRule(profile, celService, celContext);
  if (!rule) {
    logger.debug('No stream selection rule matched, using defaults');
    return noMatchResult(audioStreams);
  }
  return applyRule(rule, audioStreams, subtitleStreams, lineupItem, hints);
}

/**
 * Resolve only the subtitle stream, for callers that have no audio to select.
 * Passthrough output reuses the source audio as-is, so requiring an audio
 * stream here would drop subtitles from content that has none.
 */
export async function evaluateSubtitleSelection(
  profile: StreamSelectionProfile,
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<SubtitleStreamDetails | null> {
  const rule = findMatchingRule(profile, celService, celContext);
  if (!rule) {
    logger.debug('No stream selection rule matched, selecting no subtitles');
    return null;
  }
  return resolveSubtitleAction(
    rule.subtitleAction,
    subtitleStreams,
    lineupItem,
    hints,
  );
}

export type StreamSelectionLevelTrace = ProfileRuleEvaluation & {
  level: StreamSelectionLevel;
  sourceId?: string;
  profileId: string;
  profileName: string;
};

export type StreamSelectionChainResult = StreamSelectionResult & {
  // One entry per profile evaluated, in chain order. The last entry is the
  // one whose rule was applied, unless no profile matched at all.
  levels: StreamSelectionLevelTrace[];
  matchedRule: StreamSelectionRule | null;
};

/**
 * Walks a resolved profile chain. The first profile with a matching rule
 * wins, and its rule is final even if its actions find no stream. The chain
 * only moves on to the next profile when no rule condition matches.
 */
function walkChain(
  chain: ResolvedStreamSelectionProfile[],
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
): { levels: StreamSelectionLevelTrace[]; rule: StreamSelectionRule | null } {
  const levels: StreamSelectionLevelTrace[] = [];
  for (const { level, sourceId, profile } of chain) {
    const evaluation = evaluateProfileRules(profile, celService, celContext);
    levels.push({
      level,
      sourceId,
      profileId: profile.uuid,
      profileName: profile.name,
      ...evaluation,
    });

    const rule =
      evaluation.matchedRuleIndex !== null
        ? profile.rules[evaluation.matchedRuleIndex]
        : undefined;
    if (rule) {
      logger.debug(
        'Stream selection rule matched: %s (condition: %s) in profile %s (%s level)',
        rule.label ?? '(unlabeled)',
        rule.condition,
        profile.name,
        level,
      );
      return { levels, rule };
    }
  }

  // Unreachable in practice: the built-in profile always matches.
  logger.warn('No stream selection profile in the chain matched');
  return { levels, rule: null };
}

export async function evaluateStreamSelectionChain(
  chain: ResolvedStreamSelectionProfile[],
  audioStreams: NonEmptyArray<AudioStreamDetails>,
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<StreamSelectionChainResult> {
  const { levels, rule } = walkChain(chain, celService, celContext);
  if (!rule) {
    return { ...noMatchResult(audioStreams), levels, matchedRule: null };
  }
  const result = await applyRule(
    rule,
    audioStreams,
    subtitleStreams,
    lineupItem,
    hints,
  );
  return { ...result, levels, matchedRule: rule };
}

export type SubtitleSelectionChainResult = {
  subtitleStream: SubtitleStreamDetails | null;
  levels: StreamSelectionLevelTrace[];
  matchedRule: StreamSelectionRule | null;
};

/**
 * Chain counterpart of evaluateSubtitleSelection, returning the per-level
 * evaluation trace alongside the selected subtitle stream.
 */
export async function evaluateSubtitleSelectionChainWithTrace(
  chain: ResolvedStreamSelectionProfile[],
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<SubtitleSelectionChainResult> {
  const { levels, rule } = walkChain(chain, celService, celContext);
  if (!rule) {
    return { subtitleStream: null, levels, matchedRule: null };
  }
  const subtitleStream = await resolveSubtitleAction(
    rule.subtitleAction,
    subtitleStreams,
    lineupItem,
    hints,
  );
  return { subtitleStream, levels, matchedRule: rule };
}

/**
 * Chain counterpart of evaluateSubtitleSelection, for passthrough output.
 */
export async function evaluateSubtitleSelectionChain(
  chain: ResolvedStreamSelectionProfile[],
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  celService: CelEvaluationService,
  celContext: StreamSelectionCelContext,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<SubtitleStreamDetails | null> {
  const { subtitleStream } = await evaluateSubtitleSelectionChainWithTrace(
    chain,
    subtitleStreams,
    celService,
    celContext,
    lineupItem,
    hints,
  );
  return subtitleStream;
}

export type LanguageTaggedStream = {
  language?: string;
  languageCodeISO6391?: string;
  languageCodeISO6392?: string;
};

/**
 * Match a stream against a requested language.
 *
 * The stream's language is resolved with the same precedence buildCelContext
 * uses (ISO 639-2 > ISO 639-1 > free-form), so a stream is only ever treated
 * as being in one language. Comparison goes through LanguageService so that
 * the two ISO 639-2 code sets are interchangeable — a stored preference of
 * "ger" must match a stream that Jellyfin or ffprobe tagged "deu".
 */
export function streamMatchesLanguage(
  stream: LanguageTaggedStream,
  language: string,
): boolean {
  const streamLanguage =
    stream.languageCodeISO6392 ?? stream.languageCodeISO6391 ?? stream.language;
  return LanguageService.codesMatch(streamLanguage, language);
}

function hasLanguageTag(stream: LanguageTaggedStream): boolean {
  return Boolean(
    stream.languageCodeISO6392 ?? stream.languageCodeISO6391 ?? stream.language,
  );
}

export function resolveAudioAction(
  action: AudioAction,
  audioStreams: NonEmptyArray<AudioStreamDetails>,
): AudioStreamDetails {
  switch (action.type) {
    case 'by_language': {
      for (const lang of action.languages) {
        let matches = audioStreams.filter((stream) =>
          streamMatchesLanguage(stream, lang),
        );

        if (matches.length > 0) {
          if (action.preferChannels === 'most') {
            matches = matches.sort(
              (a, b) => (b.channels ?? 0) - (a.channels ?? 0),
            );
          } else if (action.preferChannels === 'least') {
            matches = matches.sort(
              (a, b) => (a.channels ?? 0) - (b.channels ?? 0),
            );
          }
          return matches[0]!;
        }
      }
      // Fallback to default behavior
      return selectDefaultAudioStream(audioStreams);
    }

    case 'by_title': {
      const titleLower = action.titleContains.toLowerCase();
      const match = audioStreams.find((s) =>
        s.title?.toLowerCase().includes(titleLower),
      );
      return match ?? selectDefaultAudioStream(audioStreams);
    }

    case 'default':
      return selectDefaultAudioStream(audioStreams);
  }
}

function selectDefaultAudioStream(
  audioStreams: NonEmptyArray<AudioStreamDetails>,
) {
  return (
    audioStreams.find((s) => s.selected) ??
    audioStreams.find((s) => s.default) ??
    audioStreams[0]
  );
}

/**
 * Order candidates so text-based subs come first. The sort is stable, so
 * streams keep their original relative order within each group.
 */
function sortSubtitleCandidates(
  subtitleStreams: SubtitleStreamDetails[],
  preferTextBased: boolean | undefined,
): SubtitleStreamDetails[] {
  const candidates = [...subtitleStreams];
  if (preferTextBased) {
    candidates.sort(
      (a, b) =>
        (isImageBasedSubtitle(a.codec) ? 1 : 0) -
        (isImageBasedSubtitle(b.codec) ? 1 : 0),
    );
  }
  return candidates;
}

async function resolveSubtitleAction(
  action: SubtitleAction,
  subtitleStreams: SubtitleStreamDetails[] | undefined,
  lineupItem: ContentBackedStreamLineupItem,
  hints?: StreamSelectionHints,
): Promise<SubtitleStreamDetails | null> {
  // Sorting is a user preference, so the profile field and the caller hint both
  // feed it. Skipping extraction is a caller capability — only a caller that can
  // mux an embedded stream straight from the container may ask for it, so that
  // is driven by the hints alone. A profile must never send an unextracted stream
  // to a caller that needs a real file path.
  const mayReturnUnextracted =
    (hints?.preferTextBased || hints?.allowUnextracted) ?? false;

  switch (action.type) {
    case 'disable':
      return null;

    case 'default': {
      const candidates = sortSubtitleCandidates(
        subtitleStreams ?? [],
        hints?.preferTextBased || action.preferTextBased,
      );

      // Matches the legacy picker: with no default-flagged stream, fall back to
      // the first candidate rather than dropping subtitles. External subs
      // frequently carry no default flag.
      const defaultStream = candidates.find((s) => s.default) ?? candidates[0];
      if (!defaultStream) {
        return null;
      }

      if (
        mayReturnUnextracted &&
        defaultStream.type === 'embedded' &&
        !isImageBasedSubtitle(defaultStream.codec)
      ) {
        return defaultStream;
      }

      const extracted =
        await SubtitleStreamPicker.getSubtitleDetailsWithExtractedPath(
          lineupItem,
          defaultStream,
        );
      if (extracted) {
        return extracted;
      }

      // Extraction only applies to embedded text subs. Anything else is already
      // usable as-is.
      if (
        defaultStream.type === 'external' ||
        isImageBasedSubtitle(defaultStream.codec)
      ) {
        return defaultStream;
      }

      return null;
    }

    case 'by_language': {
      if (
        action.filterType === 'none' ||
        !subtitleStreams ||
        subtitleStreams.length === 0
      ) {
        return null;
      }

      const candidates = sortSubtitleCandidates(
        subtitleStreams,
        hints?.preferTextBased || action.preferTextBased,
      );

      const passesFilters = (stream: SubtitleStreamDetails) =>
        !(action.filterType === 'forced' && !stream.forced) &&
        !(action.filterType === 'default' && !stream.default) &&
        !(!action.allowExternal && stream.type === 'external') &&
        !(!action.allowImageBased && isImageBasedSubtitle(stream.codec));

      // Untagged streams are a last resort, tried only after every requested
      // language misses. The legacy picker accepted them for any language, and
      // libraries without language tags would otherwise get no subtitles.
      const languagePasses: Array<(stream: SubtitleStreamDetails) => boolean> =
        [
          ...action.languages.map(
            (lang) => (stream: SubtitleStreamDetails) =>
              streamMatchesLanguage(stream, lang),
          ),
          (stream) => !hasLanguageTag(stream),
        ];

      for (const matchesLanguage of languagePasses) {
        for (const stream of candidates) {
          if (!matchesLanguage(stream) || !passesFilters(stream)) {
            continue;
          }

          const isEmbeddedText =
            stream.type === 'embedded' && !isImageBasedSubtitle(stream.codec);

          if (!isEmbeddedText || mayReturnUnextracted) {
            return stream;
          }

          const extracted =
            await SubtitleStreamPicker.getSubtitleDetailsWithExtractedPath(
              lineupItem,
              stream,
            );
          if (extracted) {
            return extracted;
          }
        }
      }

      return null;
    }
  }
}
