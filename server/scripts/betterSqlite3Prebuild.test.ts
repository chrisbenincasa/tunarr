import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  betterSqlite3PrebuildFilename,
  betterSqlite3PrebuildPath,
  hostBetterSqlite3Target,
} from './betterSqlite3Prebuild.ts';

describe('betterSqlite3PrebuildFilename', () => {
  test.each([
    ['linux-x64', 'linux-x64.node'],
    ['linux-arm64', 'linux-arm64.node'],
    ['alpine-x64', 'linuxmusl-x64.node'],
    ['macos-x64', 'darwin-x64.node'],
    ['macos-arm64', 'darwin-arm64.node'],
    ['win-x64', 'win32-x64.node'],
    ['darwin-arm64', 'darwin-arm64.node'],
    ['win32-x64', 'win32-x64.node'],
    ['linuxmusl-arm64', 'linuxmusl-arm64.node'],
  ])('maps %s to %s', (target, expected) => {
    expect(betterSqlite3PrebuildFilename(target)).toBe(expected);
  });

  test('rejects invalid targets', () => {
    expect(() => betterSqlite3PrebuildFilename('linux')).toThrow(
      /Invalid better-sqlite3 target/,
    );
    expect(() => betterSqlite3PrebuildFilename('freebsd-x64')).toThrow(
      /Unsupported OS/,
    );
    expect(() => betterSqlite3PrebuildFilename('linux-ia32')).toThrow(
      /Unsupported arch/,
    );
  });
});

describe('hostBetterSqlite3Target', () => {
  test('maps glibc linux, musl linux, darwin, and win32 hosts', () => {
    expect(hostBetterSqlite3Target('linux', 'x64', false)).toBe('linux-x64');
    expect(hostBetterSqlite3Target('linux', 'x64', true)).toBe('linuxmusl-x64');
    expect(hostBetterSqlite3Target('darwin', 'arm64', false)).toBe(
      'darwin-arm64',
    );
    expect(hostBetterSqlite3Target('win32', 'x64', false)).toBe('win32-x64');
  });
});

describe('betterSqlite3PrebuildPath', () => {
  test.each([
    'linux-x64',
    'linux-arm64',
    'alpine-x64',
    'macos-x64',
    'macos-arm64',
    'win-x64',
  ])('resolves an existing prebuild in node_modules for %s', (target) => {
    const resolved = betterSqlite3PrebuildPath(target);
    expect(fs.existsSync(resolved)).toBe(true);
  });
});
