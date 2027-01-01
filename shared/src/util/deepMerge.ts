// The one place allowed to use lodash merge.
// oxlint-disable-next-line no-restricted-imports
import { merge } from 'lodash-es';

type Merged<Sources extends readonly unknown[]> = Sources extends readonly [
  infer First,
  ...infer Rest,
]
  ? First & Merged<Rest>
  : unknown;

/**
 * Deep merges the sources, left to right, into a new object. Unlike lodash
 * `merge`, it never writes to its arguments, so it is safe to pass shared
 * defaults.
 *
 * Otherwise it follows lodash `merge`: `undefined` values are skipped, `null`
 * is applied, arrays merge index by index, and class instances are copied by
 * reference.
 */
export function deepMerge<Sources extends readonly unknown[]>(
  ...sources: Sources
): Merged<Sources> {
  return merge({}, ...sources) as Merged<Sources>;
}
