import {
  replaceLoneSurrogates,
  reverseByCodePoints,
  sanitizeForExec,
} from './strings';

test('sanitizeForExec should remove bash metachars', () => {
  expect(sanitizeForExec('&|;<>"\'  $()\n ')).toBe('');
});

test('sanitizeForExec should not affect path-like strings', () => {
  expect(sanitizeForExec('/usr/bin/ffmpeg')).toBe('/usr/bin/ffmpeg');
});

describe('sanitizeForExec Windows', () => {
  let originalPlatform: PropertyDescriptor | undefined;
  beforeAll(() => {
    originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', {
      value: 'win32',
    });
  });

  afterAll(() => {
    Object.defineProperty(process, 'platform', originalPlatform!);
  });

  test('preserve forward slashes in paths', () => {
    expect(sanitizeForExec('C:\\Downloads\\ffmpeg\\bin')).toBe(
      'C:\\Downloads\\ffmpeg\\bin',
    );
  });
});

describe('reverseByCodePoints', () => {
  test('keeps an emoji whole and moves it to the front', () => {
    const reversed = reverseByCodePoints('2023🎁');

    expect(reversed).toBe('🎁3202');
    expect(reversed.isWellFormed()).toBe(true);
  });

  test('split and reverse leaves a lone surrogate for the same title', () => {
    expect('2023🎁'.split('').reverse().join('').isWellFormed()).toBe(false);
  });

  test.each(['The Matrix', 'Amélie', '千と千尋の神隠し', "Bob's Burgers"])(
    'matches split and reverse for the BMP only title %s',
    (title) => {
      expect(reverseByCodePoints(title)).toBe(
        title.split('').reverse().join(''),
      );
    },
  );

  test('returns an empty string for an empty string', () => {
    expect(reverseByCodePoints('')).toBe('');
  });
});

describe('replaceLoneSurrogates', () => {
  test('leaves valid surrogate pairs alone', () => {
    expect(replaceLoneSurrogates('Gift 🎁 box')).toBe('Gift 🎁 box');
  });

  test('replaces a lone high surrogate and a lone low surrogate', () => {
    expect(replaceLoneSurrogates('a\uD83Cb')).toBe('a\uFFFDb');
    expect(replaceLoneSurrogates('a\uDF81b')).toBe('a\uFFFDb');
  });

  test('cleans strings inside arrays and objects and keeps other values', () => {
    const input = {
      id: 'a',
      count: 3,
      empty: null,
      tags: ['ok', 'bad\uD83C'],
      nested: { title: '\uDF81x' },
    };

    expect(replaceLoneSurrogates(input)).toEqual({
      id: 'a',
      count: 3,
      empty: null,
      tags: ['ok', 'bad\uFFFD'],
      nested: { title: '\uFFFDx' },
    });
  });
});
