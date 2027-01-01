import ChannelLineupList from '@/components/channel_config/ChannelLineupList.tsx';
import {
  type CustomShowFormValues,
  toCustomShowFormValues,
  useCustomShowForm,
} from '@/components/custom-shows/customShowForm.ts';
import { CustomShowFormView } from '@/components/custom-shows/CustomShowFormView.tsx';
import { CustomShowSortToolsMenu } from '@/components/custom-shows/CustomShowSortToolsMenu.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import {
  getApiCustomShowsByIdProgramsQueryKey,
  getApiCustomShowsByIdQueryKey,
  getApiCustomShowsQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import { createCustomShow, getApiMediaSources } from '@/generated/sdk.gen.ts';
import { isNonEmptyString } from '@/helpers/util.ts';
import { useMediaSourcePlaylists } from '@/hooks/media-sources/useMediaSourcePlaylists.ts';
import { useSuspendedStore } from '@/hooks/useSuspendedStore.ts';
import {
  clearCurrentCustomShow,
  moveProgramInCustomShow,
  resetCustomShowProgramming,
  updateCurrentCustomShow,
} from '@/store/customShowEditor/actions.ts';
import { removeCustomShowProgram } from '@/store/entityEditor/util';
import useStore from '@/store/index.ts';
import { condenseCustomShowEditorPrograms } from '@/store/selectors.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { useStore as useFormStore } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { Playlist } from '@tunarr/types';
import { useSnackbar } from 'notistack';
import { useState } from 'react';

export function NewCustomShowPage() {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const customShow = useSuspendedStore((s) => s.customShowEditor.currentEntity);
  const customShowPrograms = useStore((s) =>
    condenseCustomShowEditorPrograms(s.customShowEditor.programList),
  );
  const programsDirty = useStore((s) => s.customShowEditor.dirty.programs);

  const [defaultValues] = useState<CustomShowFormValues>(() =>
    toCustomShowFormValues(customShow),
  );

  const { data: mediaSources = [] } = useQuery({
    queryKey: ['settings', 'media-sources'],
    queryFn: async () =>
      (await getApiMediaSources({ throwOnError: true })).data,
  });
  const remoteSources = mediaSources.filter((s) => s.type !== 'local');

  const createShowMutation = useMutation({
    mutationKey: ['custom-shows', 'new'],
    mutationFn: async (values: CustomShowFormValues) => {
      const selectedSource = remoteSources.find(
        (s) => s.id === values.syncMediaSourceId,
      );
      const body = {
        name: values.name,
        streamSelectionProfileId: values.streamSelectionProfileId,
        ...(values.syncEnabled ? {} : { programs: customShowPrograms }),
        enableSync: values.syncEnabled,
        ...(values.syncEnabled &&
        isNonEmptyString(values.syncMediaSourceId) &&
        isNonEmptyString(values.syncExternalPlaylistId)
          ? {
              syncMediaSourceId: values.syncMediaSourceId,
              syncMediaSourceType: selectedSource?.type ?? null,
              syncExternalPlaylistId: values.syncExternalPlaylistId,
            }
          : {
              syncMediaSourceId: null,
              syncMediaSourceType: null,
              syncExternalPlaylistId: null,
            }),
      };
      return createCustomShow({ body, throwOnError: true });
    },
  });

  const save = async (values: CustomShowFormValues) => {
    try {
      const created = await createShowMutation.mutateAsync(values);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsQueryKey(),
        }),
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsByIdQueryKey({
            path: { id: created.data.id },
          }),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsByIdProgramsQueryKey({
            path: { id: created.data.id },
          }),
          exact: true,
        }),
      ]);
      await navigate({ to: '/library/playlists' });
      clearCurrentCustomShow();
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error creating playlist. Check browser console for details.`,
        { variant: 'error', autoHideDuration: 6000 },
      );
    }
  };

  const form = useCustomShowForm(defaultValues, save);
  const { syncEnabled, selectedMediaSourceId } = useFormStore(
    form.store,
    (s) => ({
      syncEnabled: s.values.syncEnabled,
      selectedMediaSourceId: s.values.syncMediaSourceId,
    }),
  );

  const selectedSource = remoteSources.find(
    (s) => s.id === selectedMediaSourceId,
  );
  const {
    data: playlists,
    isLoading: playlistsLoading,
    isError: playlistsFailed,
  } = useMediaSourcePlaylists(syncEnabled ? selectedSource : undefined);
  const externalPlaylists: Playlist[] = playlists?.result ?? [];

  return (
    <CustomShowFormView
      form={form}
      defaultValues={defaultValues}
      isNew={true}
      title={<Trans>New Playlist</Trans>}
      isSynced={false}
      programCount={customShowPrograms.length}
      programsDirty={programsDirty}
      mediaSources={mediaSources}
      externalPlaylists={externalPlaylists}
      externalPlaylistsLoading={playlistsLoading}
      externalPlaylistsFailed={playlistsFailed}
      sortMenu={<CustomShowSortToolsMenu />}
      programsList={
        <ChannelLineupList
          type="selector"
          programListSelector={(s) => s.customShowEditor.programList}
          moveProgram={moveProgramInCustomShow}
          deleteProgram={removeCustomShowProgram}
          enableDnd={!syncEnabled}
          enableRowDelete={!syncEnabled}
          enableRowEdit={!syncEnabled}
          virtualListProps={{ width: '100%', height: 600, itemSize: 35 }}
        />
      }
      renderStreamSelectionProfile={(props) => (
        <StreamSelectionProfileSelect
          {...props}
          unassignedLabel={t`None (use the channel's profile)`}
        />
      )}
      onAddMedia={() => {
        updateCurrentCustomShow(form.state.values);
        navigate({ to: '/library/playlists/new/programming' }).catch(
          console.warn,
        );
      }}
      onResetPrograms={() => resetCustomShowProgramming()}
      onCancel={() => {
        clearCurrentCustomShow();
        navigate({ to: '/library/playlists' }).catch(console.warn);
      }}
    />
  );
}
