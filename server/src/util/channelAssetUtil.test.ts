import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  classifyChannelAssetInput,
  isOwnLocalImageUrl,
  isPathWithinTrustedRoots,
} from './channelAssetUtil.ts';

describe('classifyChannelAssetInput', () => {
  test('classifies http and https URLs', () => {
    expect(classifyChannelAssetInput('http://example.com/a.png')).toMatchObject(
      { kind: 'http' },
    );
    expect(
      classifyChannelAssetInput('https://cdn.example.com/logo.png'),
    ).toMatchObject({ kind: 'http' });
  });

  test('rejects file: and arbitrary FFmpeg protocol schemes', () => {
    for (const bad of [
      'file:///etc/passwd',
      'file://localhost/etc/passwd',
      'concat:/etc/passwd|/etc/hosts',
      'subfile,,start,0,end,100,,:/etc/passwd',
      'rtsp://127.0.0.1:554/stream',
      'tcp://169.254.169.254:80',
      'gopher://127.0.0.1:6379/_INFO',
      'data:image/png;base64,AAAA',
    ]) {
      expect(classifyChannelAssetInput(bad), bad).toEqual({
        kind: 'invalid',
        reason: 'unsupported-protocol',
      });
    }
  });

  test('classifies bare POSIX and Windows local paths as local', () => {
    expect(classifyChannelAssetInput('/media/offline.png')).toEqual({
      kind: 'local',
      path: '/media/offline.png',
    });
    expect(classifyChannelAssetInput('C:\\media\\offline.png')).toEqual({
      kind: 'local',
      path: 'C:\\media\\offline.png',
    });
    expect(classifyChannelAssetInput('D:/media/soundtrack.mp3')).toEqual({
      kind: 'local',
      path: 'D:/media/soundtrack.mp3',
    });
  });

  test('rejects empty strings and null bytes', () => {
    expect(classifyChannelAssetInput('   ')).toEqual({
      kind: 'invalid',
      reason: 'invalid-url',
    });
    expect(classifyChannelAssetInput('/media/a\0.png')).toEqual({
      kind: 'invalid',
      reason: 'invalid-url',
    });
  });
});

describe('isOwnLocalImageUrl', () => {
  const defaultOrigin = { port: 8000 };

  test('allows loopback URLs on the server port under /images/', () => {
    expect(
      isOwnLocalImageUrl(
        new URL('http://localhost:8000/images/tunarr.png'),
        defaultOrigin,
      ),
    ).toBe(true);
    expect(
      isOwnLocalImageUrl(
        new URL('http://127.0.0.1:8000/images/uploads/icon.png'),
        defaultOrigin,
      ),
    ).toBe(true);
    expect(
      isOwnLocalImageUrl(
        new URL('http://[::1]:8000/images/tunarr.png'),
        defaultOrigin,
      ),
    ).toBe(true);
  });

  test('rejects localhost substring bypasses, wrong ports, and traversal', () => {
    for (const url of [
      'http://localhost.attacker.com:8000/images/tunarr.png',
      'http://evil-localhost:8000/images/tunarr.png',
      'file://localhost/images/tunarr.png',
      'http://localhost:9000/images/tunarr.png',
      'http://localhost:8000/api/channels',
      'http://localhost:8000/images/%2e%2e/db.db',
      'http://localhost:8000/images/uploads/a%5cb.png',
    ]) {
      expect(isOwnLocalImageUrl(new URL(url), defaultOrigin), url).toBe(false);
    }
  });

  test('honors an explicit bound host', () => {
    const boundOrigin = { port: 8000, boundHost: '192.168.1.50' };
    expect(
      isOwnLocalImageUrl(
        new URL('http://192.168.1.50:8000/images/tunarr.png'),
        boundOrigin,
      ),
    ).toBe(true);
    expect(
      isOwnLocalImageUrl(
        new URL('http://localhost:8000/images/tunarr.png'),
        boundOrigin,
      ),
    ).toBe(false);
  });
});

describe('isPathWithinTrustedRoots', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  test('allows files inside a trusted root and rejects files outside', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-asset-'));
    tempDirs.push(base);

    const trusted = path.join(base, 'trusted');
    const outside = path.join(base, 'outside');
    await fs.mkdir(trusted, { recursive: true });
    await fs.mkdir(outside, { recursive: true });

    const goodFile = path.join(trusted, 'offline.png');
    const badFile = path.join(outside, 'secret.png');
    await fs.writeFile(goodFile, 'ok');
    await fs.writeFile(badFile, 'nope');

    const okResult = await isPathWithinTrustedRoots(goodFile, [trusted]);
    expect(okResult.ok).toBe(true);

    const badResult = await isPathWithinTrustedRoots(badFile, [trusted]);
    expect(badResult).toEqual({ ok: false, reason: 'outside-trusted-roots' });

    const traversal = await isPathWithinTrustedRoots(
      path.join(trusted, '..', 'outside', 'secret.png'),
      [trusted],
    );
    expect(traversal).toEqual({ ok: false, reason: 'outside-trusted-roots' });

    // A filename starting with `..` inside the trusted root is not a parent traversal.
    const dotDotName = path.join(trusted, '..bg.png');
    await fs.writeFile(dotDotName, 'ok');
    expect((await isPathWithinTrustedRoots(dotDotName, [trusted])).ok).toBe(
      true,
    );
  });

  test('blocks symlinks inside a trusted root that point outside', async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'tunarr-symlink-'));
    tempDirs.push(base);

    const trusted = path.join(base, 'trusted');
    const outside = path.join(base, 'outside');
    await fs.mkdir(trusted, { recursive: true });
    await fs.mkdir(outside, { recursive: true });

    const secret = path.join(outside, 'secret.png');
    await fs.writeFile(secret, 'secret');

    const link = path.join(trusted, 'escape.png');
    await fs.symlink(secret, link);

    const result = await isPathWithinTrustedRoots(link, [trusted]);
    expect(result).toEqual({ ok: false, reason: 'outside-trusted-roots' });
  });
});
