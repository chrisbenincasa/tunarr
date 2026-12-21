// SQLite's own collations only fold ASCII letters, so they sort names that
// start with an accented letter after Z. `numeric` puts "Part 2" before
// "Part 10".
const nameCollator = new Intl.Collator(undefined, { numeric: true });

// Returns a copy sorted the way a person would alphabetize a list.
export function sortByName<T extends { name: string }>(
  items: readonly T[],
): T[] {
  return items.toSorted((a, b) => nameCollator.compare(a.name, b.name));
}
