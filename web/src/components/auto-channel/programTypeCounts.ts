import { plural } from '@lingui/core/macro';
import type { ContentProgramType } from '@tunarr/types/schemas';

const Nouns: Record<ContentProgramType, (count: number) => string> = {
  movie: (count) => plural(count, { one: 'movie', other: 'movies' }),
  episode: (count) => plural(count, { one: 'episode', other: 'episodes' }),
  track: (count) => plural(count, { one: 'track', other: 'tracks' }),
  music_video: (count) =>
    plural(count, { one: 'music video', other: 'music videos' }),
  other_video: (count) =>
    plural(count, { one: 'other video', other: 'other videos' }),
  remote_stream: (count) =>
    plural(count, { one: 'remote stream', other: 'remote streams' }),
};

export type ProgramTypeCount = {
  type: ContentProgramType;
  count: number;
  noun: string;
};

// Types with no matches are left out.
export function programTypeCounts(
  byType: Partial<Record<ContentProgramType, number>>,
): ProgramTypeCount[] {
  return (Object.keys(Nouns) as ContentProgramType[]).flatMap((type) => {
    const count = byType[type] ?? 0;
    if (count === 0) {
      return [];
    }
    return [{ type, count, noun: Nouns[type](count) }];
  });
}
