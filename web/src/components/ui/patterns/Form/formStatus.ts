import { isEqual, isPlainObject } from 'lodash-es';

// One tab of a tabbed form. Each entry in `fields` is a field path, or a path
// prefix that covers every field under it.
export type FormSectionDef<Id extends string = string> = {
  id: Id;
  fields: readonly string[];
};

export type SectionStatus = {
  changes: number;
  errors: number;
};

export type SectionTabStatus = 'changed' | 'error';

export type FormStatus<Id extends string = string> = {
  changes: number;
  changedPaths: readonly string[];
  errors: number;
  changedSections: number;
  sections: Record<Id, SectionStatus>;

  // True when the field at this path, or any field under it, has changed.
  isChanged: (path: string) => boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  isPlainObject(value);

// Paths of the leaf values that differ. An array counts as one leaf, because
// adding, removing or reordering items is one edit to the person making it.
export function changedPaths(
  current: unknown,
  initial: unknown,
  prefix = '',
): string[] {
  if (isRecord(current) && isRecord(initial)) {
    const keys = new Set([...Object.keys(current), ...Object.keys(initial)]);
    return [...keys].flatMap((key) =>
      changedPaths(
        current[key],
        initial[key],
        prefix ? `${prefix}.${key}` : key,
      ),
    );
  }
  return isEqual(current, initial) ? [] : [prefix];
}

const isUnder = (path: string, prefix: string) =>
  path === prefix ||
  path.startsWith(`${prefix}.`) ||
  path.startsWith(`${prefix}[`);

export function summarizeForm<Id extends string>(
  sections: readonly FormSectionDef<Id>[],
  changed: readonly string[],
  errored: readonly string[],
): FormStatus<Id> {
  const count = (paths: readonly string[], section: FormSectionDef<Id>) =>
    paths.filter((path) =>
      section.fields.some((prefix) => isUnder(path, prefix)),
    ).length;

  const bySection = {} as Record<Id, SectionStatus>;
  for (const section of sections) {
    bySection[section.id] = {
      changes: count(changed, section),
      errors: count(errored, section),
    };
  }

  return {
    changes: changed.length,
    changedPaths: changed,
    errors: errored.length,
    changedSections: sections.filter((s) => bySection[s.id].changes > 0).length,
    sections: bySection,
    isChanged: (path) => changed.some((p) => isUnder(p, path)),
  };
}

// The dot a section tab shows. An error wins over a change.
export const sectionTabStatus = (
  section: SectionStatus,
): SectionTabStatus | undefined =>
  section.errors > 0 ? 'error' : section.changes > 0 ? 'changed' : undefined;

// Form-level validation stores each field's error as a string.
export const firstError = (errors: readonly unknown[]) => {
  const [error] = errors;
  return typeof error === 'string' ? error : undefined;
};
