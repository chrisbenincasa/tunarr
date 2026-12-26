import {
  ChannelFallbackClipField,
  KeptFallbackClipField,
} from '@/components/channel_config/ChannelFallbackClipField.tsx';
import {
  type ChannelFormTab,
  type ChannelFormValues,
  channelFormSections,
  toChannelFormValues,
  toChannelUpdatePayload,
  useChannelForm,
} from '@/components/channel_config/channelForm.ts';
import { ChannelFormView } from '@/components/channel_config/ChannelFormView.tsx';
import { ChannelOptionsButton } from '@/components/channels/ChannelOptionsButton.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import { EtvNextCompatibilityNotice } from '@/components/settings/ffmpeg/EtvNextCompatibilityNotice.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiChannelsByIdScheduleOptions,
  getApiSystemFeatureFlagsOptions,
} from '@/generated/@tanstack/react-query.gen.ts';
import { postApiUploadAudio, postApiUploadImage } from '@/generated/sdk.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { isStartTimeLocked } from '@/helpers/slotSchedulerUtil.ts';
import { useTranscodeConfigs } from '@/hooks/settingsHooks.ts';
import { useChannels, useChannelSuspense } from '@/hooks/useChannels.ts';
import { useFillerLists } from '@/hooks/useFillerLists.ts';
import { useUpdateChannel } from '@/hooks/useUpdateChannel.ts';
import { Route } from '@/routes/channels_/$channelId/edit/index.tsx';
import { useSettings } from '@/store/settings/selectors.ts';
import { useLingui } from '@lingui/react/macro';
import { LinearProgress } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Channel } from '@tunarr/types';
import { useSnackbar } from 'notistack';
import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';

type Props = {
  initialTab?: ChannelFormTab;
};

async function uploadImage(file: File, filename: string) {
  const renamed = new File([file.slice(0, file.size, file.type)], filename, {
    type: file.type,
  });
  const response = await postApiUploadImage({
    body: { file: renamed },
    throwOnError: true,
  });
  return response.data.fileUrl;
}

async function uploadAudio(file: File) {
  const response = await postApiUploadAudio({
    body: { file },
    throwOnError: true,
  });
  return response.data.filePath;
}

export default function EditChannelPage({ initialTab }: Props) {
  const { channelId } = Route.useParams();
  const { data: channel, isLoading } = useChannelSuspense(channelId);

  if (isLoading || !channel) {
    return <LinearProgress />;
  }

  return (
    <EditChannelContent
      key={channel.id}
      channel={channel}
      initialTab={initialTab}
    />
  );
}

const EditChannelContent = ({
  channel,
  initialTab,
}: {
  channel: Channel;
  initialTab?: ChannelFormTab;
}) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const { backendUri } = useSettings();
  const { data: channels } = useChannels();
  const { data: transcodeConfigs } = useTranscodeConfigs();
  const { data: fillerLists = [], isPending: fillerListsLoading } =
    useFillerLists();
  const { data: featureFlags } = useQuery(getApiSystemFeatureFlagsOptions());
  const etvNextEnabledGlobally =
    featureFlags?.flags.ersatzTvNextEnabled === true;

  // A rebuilding channel's schedule moves its start time forward as cycles
  // air, so the start time isn't the user's to set.
  const {
    data: channelSchedule,
    isSuccess: scheduleLoaded,
    isError: scheduleFailed,
  } = useQuery({
    ...getApiChannelsByIdScheduleOptions({ path: { id: channel.id } }),
  });
  const rebuilding = channelSchedule?.rebuildEachCycle ?? false;
  const startTimeLocked = isStartTimeLocked(false, scheduleLoaded, rebuilding);

  const [defaultValues, setDefaultValues] = useState<ChannelFormValues>(() =>
    toChannelFormValues(channel),
  );
  const existingNumbers = useMemo(
    () => channels.map((c) => c.number),
    [channels],
  );

  const updateChannelMutation = useUpdateChannel();

  const save = async (values: ChannelFormValues) => {
    try {
      const saved = await updateChannelMutation.mutateAsync({
        path: { id: channel.id },
        body: toChannelUpdatePayload(
          values,
          values.fallbackProgramId !== defaultValues.fallbackProgramId,
          defaultValues.startTime,
        ),
      });
      const next = toChannelFormValues(saved);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      snackbar.enqueueSnackbar(t`Channel settings saved!`, {
        variant: 'success',
      });
      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Channels'),
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error updating channel. Check browser console for details.`,
        { variant: 'error', autoHideDuration: 6000 },
      );
    }
  };

  const form = useChannelForm(
    defaultValues,
    { existingNumbers, initialNumber: defaultValues.number },
    save,
  );
  const status = useFormStatus(form, defaultValues, channelFormSections);

  return (
    <>
      <ChannelFormView
        form={form}
        defaultValues={defaultValues}
        isNew={false}
        title={channel.name}
        headerActions={
          <ChannelOptionsButton
            channel={channel}
            hideItems={['edit', 'duplicate', 'delete']}
          />
        }
        channelId={channel.id}
        backendUri={backendUri}
        fillerLists={fillerLists}
        fillerListsLoading={fillerListsLoading}
        transcodeConfigs={transcodeConfigs}
        etvNextEnabledGlobally={etvNextEnabledGlobally}
        scheduleState={{
          locked: startTimeLocked,
          rebuilding,
          failed: scheduleFailed,
        }}
        initialTab={initialTab}
        onUploadImage={uploadImage}
        onUploadAudio={uploadAudio}
        renderFallbackClip={(props) => <ChannelFallbackClipField {...props} />}
        renderKeptFallbackClip={(props) => <KeptFallbackClipField {...props} />}
        renderStreamSelectionProfile={(props) => (
          <StreamSelectionProfileSelect {...props} />
        )}
        renderEtvNextNotice={(props) => (
          <EtvNextCompatibilityNotice {...props} />
        )}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0} />
    </>
  );
};
