import { deepMerge } from './deepMerge.js';

describe('deepMerge', () => {
  test('keeps nested defaults that a partial override does not mention', () => {
    const defaults = { logging: { level: 'info', roll: { enabled: true } } };

    expect(deepMerge(defaults, { logging: { level: 'debug' } })).toEqual({
      logging: { level: 'debug', roll: { enabled: true } },
    });
  });

  test('never mutates its arguments', () => {
    const makeSources = () =>
      [
        { a: { x: 1 }, list: [1, 2] },
        { a: { y: 2 }, list: [3] },
        { a: { x: 4 } },
      ] as const;
    const sources = makeSources();

    const merged = deepMerge(...sources);

    expect(merged).toEqual({ a: { x: 4, y: 2 }, list: [3, 2] });
    expect(sources).toEqual(makeSources());
  });

  test('shares no nested object with its arguments', () => {
    const defaults = { nested: { value: 1 }, list: [{ value: 1 }] };

    const merged = deepMerge(defaults);
    merged.nested.value = 2;
    merged.list[0]!.value = 2;

    expect(defaults).toEqual({ nested: { value: 1 }, list: [{ value: 1 }] });
  });

  test('skips undefined values but applies null', () => {
    expect(
      deepMerge({ a: 1, b: 1 as number | null }, { a: undefined, b: null }),
    ).toEqual({ a: 1, b: null });
  });

  test('ignores undefined sources', () => {
    expect(deepMerge({ a: 1 }, undefined)).toEqual({ a: 1 });
  });
});
