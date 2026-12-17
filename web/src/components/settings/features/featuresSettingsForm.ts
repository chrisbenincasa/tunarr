import type { FormSectionDef } from '@/components/ui/patterns/Form';
import type { GetApiSystemFeatureFlagsResponse } from '@/generated/types.gen.ts';
import { useAppForm } from '@/hooks/form.ts';

export type FeatureFlagsFormValues = GetApiSystemFeatureFlagsResponse['flags'];
export type FeatureFlagKey = keyof FeatureFlagsFormValues;
export type FeatureFlagMetadata =
  GetApiSystemFeatureFlagsResponse['metadata'][number];

export type FeaturesSettingsSectionId = 'features';

export function featuresSettingsSections(
  metadata: readonly FeatureFlagMetadata[],
): readonly FormSectionDef<FeaturesSettingsSectionId>[] {
  return [
    {
      id: 'features',
      fields: metadata.map((m) => m.key),
    },
  ];
}

export const useFeaturesSettingsForm = (
  defaultValues: FeatureFlagsFormValues,
  onSubmit: (values: FeatureFlagsFormValues) => Promise<void>,
) =>
  useAppForm({
    defaultValues,
    onSubmit: ({ value }) => onSubmit(value),
  });

export type FeaturesSettingsFormApi = ReturnType<
  typeof useFeaturesSettingsForm
>;
