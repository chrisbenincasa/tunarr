import type { AnyFormApi } from '@tanstack/react-form';
import { useStore } from '@tanstack/react-form';
import { useMemo } from 'react';
import type { FormSectionDef, FormStatus } from './formStatus.ts';
import { changedPaths, summarizeForm } from './formStatus.ts';

// Counts a TanStack form's changes against `defaultValues`, and its field
// errors, per section. Changes are leaf values that differ, so undoing an edit
// takes it back out of the count.
//
// Pass the same defaultValues the form gets. The form API that useForm
// returns holds a copy of the options from its first render, so
// form.options.defaultValues goes stale after a save.
export function useFormStatus<Id extends string>(
  form: AnyFormApi,
  defaultValues: unknown,
  sections: readonly FormSectionDef<Id>[],
): FormStatus<Id> {
  const { values, fieldMeta } = useStore(form.store, (state) => ({
    values: state.values as unknown,
    fieldMeta: state.fieldMeta,
  }));

  return useMemo(() => {
    const errored = Object.entries(fieldMeta)
      .filter(([, meta]) => (meta?.errors.length ?? 0) > 0)
      .map(([path]) => path);
    return summarizeForm(
      sections,
      changedPaths(values, defaultValues),
      errored,
    );
  }, [values, defaultValues, fieldMeta, sections]);
}
