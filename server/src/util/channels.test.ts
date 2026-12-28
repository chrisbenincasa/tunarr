import { describe, expect, test } from 'vitest';
import {
  formatChannelNumber,
  getChannelId,
  parseChannelNumber,
} from './channels.ts';

describe('formatChannelNumber', () => {
  test('a plain channel keeps its integer form', () => {
    expect(formatChannelNumber({ number: 5 })).toBe('5');
    expect(formatChannelNumber({ number: 5, subNumber: null })).toBe('5');
  });

  test('a subchannel is major.minor, never a decimal', () => {
    expect(formatChannelNumber({ number: 5, subNumber: 1 })).toBe('5.1');
    // 1.10 must not collapse to 1.1
    expect(formatChannelNumber({ number: 1, subNumber: 10 })).toBe('1.10');
  });
});

describe('parseChannelNumber', () => {
  test('parses both forms', () => {
    expect(parseChannelNumber('5')).toEqual({ number: 5, subNumber: null });
    expect(parseChannelNumber('1.10')).toEqual({ number: 1, subNumber: 10 });
  });

  test('rejects subchannel 0, negatives and non-numbers', () => {
    expect(parseChannelNumber('5.0')).toBeUndefined();
    expect(parseChannelNumber('5.-1')).toBeUndefined();
    expect(parseChannelNumber('abc')).toBeUndefined();
    expect(parseChannelNumber('')).toBeUndefined();
  });

  test('round-trips through the formatter', () => {
    for (const value of ['5', '5.1', '1.10', '20.3']) {
      const parsed = parseChannelNumber(value);
      expect(parsed).toBeDefined();
      expect(formatChannelNumber(parsed!)).toBe(value);
    }
  });
});

describe('getChannelId', () => {
  test('a plain channel keeps its historical id', () => {
    expect(getChannelId(5)).toBe('C5.53.tunarr.com');
    expect(getChannelId(5, null)).toBe('C5.53.tunarr.com');
  });

  test('subchannels get distinct ids that cannot collide with a plain one', () => {
    const plain = getChannelId(1);
    const oneOne = getChannelId(1, 1);
    const oneTen = getChannelId(1, 10);
    expect(new Set([plain, oneOne, oneTen]).size).toBe(3);
  });
});
