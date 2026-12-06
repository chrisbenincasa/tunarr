import { isWindows } from './index.ts';

/**
 * Performs a naive sanitization for passing user-inputted text to
 * child_process exec:
 *  1. Removes shell metacharacters
 *  2. Removes extra whitespace
 *  3. Trims repeating whitespace in between args
 */
export function sanitizeForExec(executable: string): string {
  let cleaned = executable.replace(/[|;<>"'`$()&\n]/gm, '');

  // Workaround to keep \ for Windows paths...
  if (!isWindows()) {
    cleaned = cleaned.replace('\\', '');
  }

  return cleaned.trim().replace(/\s+/g, ' ');
}

/**
 * Reverses a string one Unicode code point at a time. `split('')` works on
 * UTF-16 code units, so it cuts characters outside the Basic Multilingual Plane
 * (emoji, for example) into two halves and puts them back in the wrong order.
 */
export function reverseByCodePoints(value: string): string {
  return Array.from(value).reverse().join('');
}

/**
 * Replaces every unpaired surrogate in the strings of a value, including the
 * strings inside arrays and plain objects, with U+FFFD. Meilisearch rejects a
 * document when any string in it holds a lone surrogate. Other values (numbers,
 * null, dates, class instances) are returned as they are.
 */
export function replaceLoneSurrogates<T>(value: T): T {
  if (typeof value === 'string') {
    return value.toWellFormed() as T;
  }

  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.map((item) => replaceLoneSurrogates(item)) as T;
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        replaceLoneSurrogates(item),
      ]),
    ) as T;
  }

  return value;
}
