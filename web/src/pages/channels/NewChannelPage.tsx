import {
  ChannelFallbackClipField,
  KeptFallbackClipField,
} from '@/components/channel_config/ChannelFallbackClipField.tsx';
import {
  type ChannelFormTab,
  type ChannelFormValues,
  toChannelFormValues,
  toChannelSavePayload,
  useChannelForm,
} from '@/components/channel_config/channelForm.ts';
import { ChannelFormView } from '@/components/channel_config/ChannelFormView.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import { EtvNextCompatibilityNotice } from '@/components/settings/ffmpeg/EtvNextCompatibilityNotice.tsx';
import { getApiSystemFeatureFlagsOptions } from '@/generated/@tanstack/react-query.gen.ts';
import { postApiUploadAudio, postApiUploadImage } from '@/generated/sdk.gen.ts';
import { invalidateTaggedQueries } from '@/helpers/queryUtil.ts';
import { useTranscodeConfigs } from '@/hooks/settingsHooks.ts';
import { useChannels } from '@/hooks/useChannels.ts';
import { useCreateChannel } from '@/hooks/useCreateChannel.ts';
import { useFillerLists } from '@/hooks/useFillerLists.ts';
import { Route } from '@/routes/channels_/new';
import { useSettings } from '@/store/settings/selectors.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useSnackbar } from 'notistack';
import { useMemo, useState } from 'react';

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

export function NewChannelPage({
  initialTab,
}: {
  initialTab?: ChannelFormTab;
}) {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const navigate = useNavigate({ from: '/channels/new' });
  const queryClient = useQueryClient();
  const { backendUri } = useSettings();
  const workingChannel = Route.useLoaderData();
  const { data: channels } = useChannels();
  const { data: transcodeConfigs } = useTranscodeConfigs();
  const { data: fillerLists = [], isPending: fillerListsLoading } =
    useFillerLists();
  const { data: featureFlags } = useQuery(getApiSystemFeatureFlagsOptions());
  const etvNextEnabledGlobally =
    featureFlags?.flags.ersatzTvNextEnabled === true;

  const [defaultValues] = useState<ChannelFormValues>(() =>
    toChannelFormValues(workingChannel),
  );
  const existingNumbers = useMemo(
    () => channels.map((c) => c.number),
    [channels],
  );

  const createChannelMutation = useCreateChannel();

  const save = async (values: ChannelFormValues) => {
    try {
      const created = await createChannelMutation.mutateAsync({
        body: {
          type: 'new',
          channel: toChannelSavePayload(
            values,
            values.fallbackProgramId !== defaultValues.fallbackProgramId,
          ),
        },
      });
      await queryClient.invalidateQueries({
        predicate: invalidateTaggedQueries('Channels'),
      });
      await navigate({
        to: '/channels/$channelId/programming',
        params: { channelId: created.id },
      });
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error creating channel. Check browser console for details.`,
        { variant: 'error', autoHideDuration: 6000 },
      );
    }
  };

  const form = useChannelForm(defaultValues, { existingNumbers }, save);

  return (
    <ChannelFormView
      form={form}
      defaultValues={defaultValues}
      isNew={true}
      title={<Trans>New Channel</Trans>}
      channelId={workingChannel.id}
      backendUri={backendUri}
      fillerLists={fillerLists}
      fillerListsLoading={fillerListsLoading}
      transcodeConfigs={transcodeConfigs}
      etvNextEnabledGlobally={etvNextEnabledGlobally}
      scheduleState={{ locked: false, rebuilding: false, failed: false }}
      initialTab={initialTab}
      onCancel={() => void navigate({ to: '/channels' })}
      onUploadImage={uploadImage}
      onUploadAudio={uploadAudio}
      renderFallbackClip={(props) => <ChannelFallbackClipField {...props} />}
      renderKeptFallbackClip={(props) => <KeptFallbackClipField {...props} />}
      renderStreamSelectionProfile={(props) => (
        <StreamSelectionProfileSelect {...props} />
      )}
      renderEtvNextNotice={(props) => <EtvNextCompatibilityNotice {...props} />}
    />
  );
}
