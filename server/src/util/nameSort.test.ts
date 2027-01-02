import { afterEach, describe, expect, test, vi } from 'vitest';
import { sortByName } from './nameSort.ts';

const sortedNames = (names: string[]) =>
  sortByName(names.map((name) => ({ name }))).map(({ name }) => name);

describe('sortByName', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('ignores case', () => {
    expect(sortedNames(['banana', 'Cherry', 'apple'])).toEqual([
      'apple',
      'banana',
      'Cherry',
    ]);
  });

  test('sorts accented letters next to their base letter', () => {
    expect(sortedNames(['Zorro', 'Èlite', 'Fantasy', 'Drama'])).toEqual([
      'Drama',
      'Èlite',
      'Fantasy',
      'Zorro',
    ]);
  });

  test('compares numbers by value', () => {
    expect(sortedNames(['Part 10', 'Part 2', 'Part 1'])).toEqual([
      'Part 1',
      'Part 2',
      'Part 10',
    ]);
  });

  test('does not depend on the locale of the host', async () => {
    // Swedish sorts Ä after Z. Stand in for a host that defaults to it.
    const RealCollator = Intl.Collator;
    vi.spyOn(Intl, 'Collator').mockImplementation(function (locales, options) {
      return new RealCollator(locales ?? 'sv', options);
    });
    vi.resetModules();
    const { sortByName: sortOnSwedishHost } = await import('./nameSort.ts');

    expect(
      sortOnSwedishHost([
        { name: 'Zorro' },
        { name: 'Äventyr' },
        { name: 'Banana' },
      ]).map(({ name }) => name),
    ).toEqual(['Äventyr', 'Banana', 'Zorro']);
  });

  test('does not modify its input', () => {
    const items = [{ name: 'b' }, { name: 'a' }];
    sortByName(items);
    expect(items).toEqual([{ name: 'b' }, { name: 'a' }]);
  });
});
