import { filename } from '@/util/index.js';
import fs from 'node:fs';
import path, { dirname } from 'node:path';

const currentDirectory = dirname(filename(import.meta.url));

/**
 * Returns the path to the bundled `better_sqlite3.node` addon when running
 * from a bundled or packaged build (`dist/bundle.cjs`), or `undefined` in dev
 * and test runs so `better-sqlite3` resolves its prebuild from `node_modules`.
 */
export function resolveBundledSqliteBinding(
  moduleDir: string = currentDirectory,
  exists: (filePath: string) => boolean = fs.existsSync,
): string | undefined {
  const candidate = path.join(moduleDir, 'build', 'better_sqlite3.node');
  return exists(candidate) ? candidate : undefined;
}
