import { assignDefined } from './assignDefined.ts';

describe('assignDefined', () => {
  test('skips undefined but assigns null and other falsy values', () => {
    const target: Record<string, unknown> = { a: 1, b: 1, c: 1, d: 1 };

    assignDefined(target, { a: undefined, b: null, c: 0, d: false });

    expect(target).toEqual({ a: 1, b: null, c: 0, d: false });
  });

  test('replaces nested objects instead of writing into them', () => {
    const shared = { type: 'default' };
    const target = { nested: shared };

    assignDefined(target, { nested: { type: 'override' } });

    expect(target.nested).toEqual({ type: 'override' });
    expect(shared).toEqual({ type: 'default' });
  });

  test('later sources win, unless they are undefined', () => {
    const target: { a?: number; b?: number } = {};

    assignDefined(target, { a: 1, b: 1 }, { a: 2, b: undefined });

    expect(target).toEqual({ a: 2, b: 1 });
  });
});
