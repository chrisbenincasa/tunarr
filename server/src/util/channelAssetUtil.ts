import { isNonEmptyString } from '@/util/index.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export type ChannelAssetInput =
  | { kind: 'http'; url: URL }
  | { kind: 'local'; path: string }
  | { kind: 'invalid'; reason: 'unsupported-protocol' | 'invalid-url' };

export type OwnOriginConfig = {
  port: number;
  boundHost?: string;
};

const WindowsDrivePathRegex = /^[a-zA-Z]:[\\/]/;
// FFmpeg also accepts comma-delimited options before `:` (e.g. `subfile,,start,0,end,100,,:/path`).
const UrlSchemeRegex = /^[a-zA-Z][a-zA-Z0-9+.,-]*:/;
const LoopbackHostnames = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * Classifies a channel asset string (`offline.picture`, `offline.soundtrack`,
 * `watermark.url`, or `icon.path`) into an HTTP(S) URL, a bare local filesystem
 * path, or an invalid/unsupported scheme.
 *
 * Non-HTTP(S) URL schemes (`file:`, `concat:`, `subfile:`, `rtsp:`, etc.) are
 * always rejected so FFmpeg and the ErsatzTV next worker never receive
 * arbitrary protocol specifiers from API-controlled strings.
 */
export function classifyChannelAssetInput(raw: string): ChannelAssetInput {
  const trimmed = raw.trim();
  if (!isNonEmptyString(trimmed) || trimmed.includes('\0')) {
    return { kind: 'invalid', reason: 'invalid-url' };
  }

  // Windows drive-letter paths (e.g. C:\media\bg.png) start with `<letter>:`
  // and must be treated as local paths rather than URL schemes.
  if (WindowsDrivePathRegex.test(trimmed)) {
    return { kind: 'local', path: trimmed };
  }

  if (UrlSchemeRegex.test(trimmed)) {
    const scheme = trimmed.slice(0, trimmed.indexOf(':')).toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return { kind: 'invalid', reason: 'unsupported-protocol' };
    }

    const parsed = URL.parse(trimmed);
    if (!parsed) {
      return { kind: 'invalid', reason: 'invalid-url' };
    }

    return { kind: 'http', url: parsed };
  }

  return { kind: 'local', path: trimmed };
}

function effectivePort(url: URL): number {
  if (isNonEmptyString(url.port)) {
    return Number.parseInt(url.port, 10);
  }
  return url.protocol === 'https:' ? 443 : 80;
}

function normalizeHost(host: string): string {
  return host.replace(/^\[|\]$/g, '').toLowerCase();
}

/**
 * Returns true only when `parsed` points to Tunarr's own local HTTP(S) server
 * under `/images/` with no traversal segments.
 *
 * Replaces `parsed.host.includes('localhost')`, which was bypassable via
 * `file://localhost/...` and `http://localhost.attacker.com/...`.
 */
export function isOwnLocalImageUrl(
  parsed: URL,
  ownOrigin: OwnOriginConfig,
): boolean {
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  if (effectivePort(parsed) !== ownOrigin.port) {
    return false;
  }

  const hostname = normalizeHost(parsed.hostname);
  const hostMatches = isNonEmptyString(ownOrigin.boundHost)
    ? hostname === normalizeHost(ownOrigin.boundHost)
    : LoopbackHostnames.has(hostname);

  if (!hostMatches) {
    return false;
  }

  if (!parsed.pathname.startsWith('/images/')) {
    return false;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }

  if (
    decodedPathname.includes('\\') ||
    decodedPathname.includes('\0') ||
    decodedPathname.split('/').includes('..')
  ) {
    return false;
  }

  return true;
}

/**
 * Resolves `targetPath` through symlinks. When `targetPath` does not exist on
 * disk yet (for example during API write validation), resolves the nearest
 * existing ancestor directory and appends the remaining relative segments.
 */
async function resolveRealPathOrAncestor(targetPath: string): Promise<string> {
  const absolute = path.resolve(targetPath);
  const missingSegments: string[] = [];
  let current = absolute;

  while (true) {
    try {
      const realCurrent = await fs.realpath(current);
      return missingSegments.length > 0
        ? path.join(realCurrent, ...missingSegments.reverse())
        : realCurrent;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return absolute;
      }
      missingSegments.push(path.basename(current));
      current = parent;
    }
  }
}

export type TrustedRootCheckResult =
  | { ok: true; resolvedPath: string }
  | { ok: false; reason: 'invalid-path' | 'outside-trusted-roots' };

/**
 * Verifies that `filePath` resolves inside at least one directory in
 * `trustedRoots`, resolving symlinks on both the candidate and each root.
 */
export async function isPathWithinTrustedRoots(
  filePath: string,
  trustedRoots: readonly string[],
): Promise<TrustedRootCheckResult> {
  if (!isNonEmptyString(filePath) || filePath.includes('\0')) {
    return { ok: false, reason: 'invalid-path' };
  }

  const realTarget = await resolveRealPathOrAncestor(filePath);

  for (const root of trustedRoots) {
    if (!isNonEmptyString(root)) {
      continue;
    }

    const realRoot = await resolveRealPathOrAncestor(root);
    const rel = path.relative(realRoot, realTarget);
    if (
      rel === '' ||
      (rel !== '..' &&
        !rel.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(rel))
    ) {
      return { ok: true, resolvedPath: realTarget };
    }
  }

  return { ok: false, reason: 'outside-trusted-roots' };
}
