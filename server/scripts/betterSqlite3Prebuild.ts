import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { match } from 'ts-pattern';

const require = createRequire(import.meta.url);

const SUPPORTED_ARCHS = new Set(['x64', 'arm64']);

/**
 * Maps a Tunarr build target (e.g. `macos-arm64`, `win-x64`, `alpine-x64`,
 * `linux-x64`) or Node prebuild target (`darwin-arm64`, `win32-x64`,
 * `linuxmusl-x64`) to its `better-sqlite3` N-API prebuild filename.
 */
export function betterSqlite3PrebuildFilename(target: string): string {
  const parts = target.split('-');
  if (parts.length !== 2) {
    throw new Error(`Invalid better-sqlite3 target "${target}"`);
  }

  const [rawOs, arch] = parts;
  const platform = match(rawOs)
    .with('macos', 'darwin', () => 'darwin')
    .with('win', 'win32', () => 'win32')
    .with('alpine', 'linuxmusl', () => 'linuxmusl')
    .with('linux', () => 'linux')
    .otherwise(() => {
      throw new Error(`Unsupported OS "${rawOs}" in target "${target}"`);
    });

  if (!arch || !SUPPORTED_ARCHS.has(arch)) {
    throw new Error(`Unsupported arch "${arch}" in target "${target}"`);
  }

  return `${platform}-${arch}.node`;
}

function isHostLinuxMusl(): boolean {
  if (process.platform !== 'linux') {
    return false;
  }

  try {
    const maps = fs.readFileSync('/proc/self/maps', 'latin1');
    if (/\/ld-musl-[^/\s]*\.so/.test(maps)) {
      return true;
    }
    if (/\/(?:ld-linux[^/\s]*|libc)\.so\.\d/.test(maps)) {
      return false;
    }
  } catch {
    // Fall back to process.report below.
  }

  const header = (
    process.report.getReport() as { header?: { glibcVersionRuntime?: string } }
  ).header;
  return !header?.glibcVersionRuntime;
}

export function hostBetterSqlite3Target(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl: boolean = platform === 'linux' && isHostLinuxMusl(),
): string {
  const osPart = platform === 'linux' && musl ? 'linuxmusl' : platform;
  return `${osPart}-${arch}`;
}

export function betterSqlite3PrebuildPath(
  target: string,
  packageJsonPath: string = require.resolve('better-sqlite3/package.json'),
): string {
  const filename = betterSqlite3PrebuildFilename(target);
  const prebuildPath = path.join(
    path.dirname(packageJsonPath),
    'prebuilds',
    filename,
  );
  if (!fs.existsSync(prebuildPath)) {
    throw new Error(
      `better-sqlite3 prebuild not found for target "${target}" at ${prebuildPath}`,
    );
  }
  return prebuildPath;
}
