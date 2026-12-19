import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import {
  toXmlTvFormValues,
  toXmlTvSettings,
  useXmlTvSettingsForm,
  type XmlTvSettingsFormValues,
  xmlTvSettingsSections,
} from '@/components/settings/xmltv/xmlTvSettingsForm.ts';
import { XmlTvSettingsView } from '@/components/settings/xmltv/XmlTvSettingsView.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import { putApiXmltvSettingsMutation } from '@/generated/@tanstack/react-query.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useXmlTvSettings } from '@/hooks/settingsHooks.ts';
import { useCopyToClipboardSync } from '@/hooks/useCopyToClipboard.ts';
import { useSettings } from '@/store/settings/selectors.ts';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { XmlTvSettings } from '@tunarr/types';
import { isEmpty } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

export default function XmlTvSettingsPage() {
  const { data } = useXmlTvSettings();
  return <XmlTvSettingsContent settings={data} />;
}

const XmlTvSettingsContent = ({ settings }: { settings: XmlTvSettings }) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const { backendUri } = useSettings();
  const copyToClipboard = useCopyToClipboardSync();

  const [defaultValues, setDefaultValues] = useState(() =>
    toXmlTvFormValues(settings),
  );

  const updateXmlTvSettings = useMutation({
    ...putApiXmltvSettingsMutation(),
  });

  const save = async (values: XmlTvSettingsFormValues) => {
    try {
      const saved = await updateXmlTvSettings.mutateAsync({
        body: toXmlTvSettings(values, settings),
      });
      const next = toXmlTvFormValues(saved);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(t`Settings Saved!`, { variant: 'success' });
      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Settings'),
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error while saving settings. Please check console for details.`,
        { variant: 'error' },
      );
    }
  };

  const form = useXmlTvSettingsForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, xmlTvSettingsSections);

  const guideUrl = new URL(
    '/api/xmltv.xml',
    isEmpty(backendUri) ? document.location.href : backendUri,
  ).href;

  return (
    <>
      <XmlTvSettingsView
        form={form}
        defaultValues={defaultValues}
        guideUrl={guideUrl}
        outputPath={settings.outputPath}
        onCopyGuideUrl={() => copyToClipboard(guideUrl, t`Copied Guide URL`)}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
