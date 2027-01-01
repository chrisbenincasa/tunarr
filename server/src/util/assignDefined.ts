/**
 * `Object.assign`, except that `undefined` values are skipped, so the target
 * keeps its default for them. Values are assigned as they are, not merged.
 */
export function assignDefined<T extends object>(
  target: T,
  ...sources: Partial<T>[]
): T {
  return Object.assign(
    target,
    ...sources.map((source) =>
      Object.fromEntries(
        Object.entries(source).filter(([, value]) => value !== undefined),
      ),
    ),
  ) as T;
}
