import { describe, expect, test } from 'vitest';
import { MusicVideoNfoParser } from '../../nfo/MusicVideoNfoParser.ts';
import type { MusicVideoNfo } from '../../nfo/NfoSchemas.ts';
import { musicVideoNfoToMetadata } from './LocalMusicVideoScanner.ts';

function baseNfo(overrides: Partial<MusicVideoNfo> = {}): MusicVideoNfo {
  return {
    title: 'Something About You',
    artist: ['Level 42'],
    ...overrides,
  };
}

describe('musicVideoNfoToMetadata', () => {
  test('uses <year> when <premiered> is absent and keeps releaseDate null', async () => {
    const xml = `<?xml version='1.0' encoding='utf-8'?>
<musicvideo>
  <title>Something About You</title>
  <artist>Level 42</artist>
  <album>World Machine</album>
  <year>1985</year>
  <runtime>4:25</runtime>
  <genre>pop</genre>
  <genre>sophisti-pop</genre>
  <genre>synth-pop</genre>
</musicvideo>`;

    const parsed = (await new MusicVideoNfoParser().parse(xml)).getOrThrow();
    const metadata = musicVideoNfoToMetadata(parsed.musicvideo);

    expect(metadata.year).toBe(1985);
    expect(metadata.releaseDate).toBeNull();
    expect(metadata.releaseDateString).toBeNull();
  });

  test('populates releaseDate, releaseDateString, and year from valid <premiered>', () => {
    const metadata = musicVideoNfoToMetadata(
      baseNfo({ premiered: '1985-09-13' }),
    );

    expect(metadata.year).toBe(1985);
    expect(metadata.releaseDate).not.toBeNull();
    expect(Number.isNaN(metadata.releaseDate)).toBe(false);
    expect(metadata.releaseDateString).toContain('1985-09-13');
  });

  test('prefers valid <premiered> year over <year> when both are present', () => {
    const metadata = musicVideoNfoToMetadata(
      baseNfo({ premiered: '1986-01-15', year: 1985 }),
    );

    expect(metadata.year).toBe(1986);
    expect(metadata.releaseDate).not.toBeNull();
    expect(metadata.releaseDateString).toContain('1986-01-15');
  });

  test('ignores invalid <premiered> and falls back to <year>', () => {
    const metadata = musicVideoNfoToMetadata(
      baseNfo({ premiered: 'not-a-date', year: 1985 }),
    );

    expect(metadata.year).toBe(1985);
    expect(metadata.releaseDate).toBeNull();
    expect(metadata.releaseDateString).toBeNull();
  });

  test('returns null year and releaseDate when neither <premiered> nor <year> is present', () => {
    const metadata = musicVideoNfoToMetadata(baseNfo());

    expect(metadata.year).toBeNull();
    expect(metadata.releaseDate).toBeNull();
    expect(metadata.releaseDateString).toBeNull();
  });

  test('ignores non-positive <year> values such as empty tag coercion to 0', () => {
    const metadata = musicVideoNfoToMetadata(baseNfo({ year: 0 }));

    expect(metadata.year).toBeNull();
    expect(metadata.releaseDate).toBeNull();
    expect(metadata.releaseDateString).toBeNull();
  });
});
