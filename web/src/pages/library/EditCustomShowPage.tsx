import ChannelLineupList from '@/components/channel_config/ChannelLineupList.tsx';
import {
  type CustomShowFormValues,
  customShowFormSections,
  toCustomShowFormValues,
  useCustomShowForm,
} from '@/components/custom-shows/customShowForm.ts';
import { CustomShowFormView } from '@/components/custom-shows/CustomShowFormView.tsx';
import { CustomShowSortToolsMenu } from '@/components/custom-shows/CustomShowSortToolsMenu.tsx';
import { StreamSelectionProfileSelect } from '@/components/profiles/StreamSelectionProfileSelect.tsx';
import UnsavedNavigationAlert from '@/components/settings/UnsavedNavigationAlert.tsx';
import { useFormStatus } from '@/components/ui/patterns/Form';
import {
  getApiCustomShowsByIdProgramsQueryKey,
  getApiCustomShowsByIdQueryKey,
  getApiCustomShowsQueryKey,
} from '@/generated/@tanstack/react-query.gen.ts';
import {
  getApiMediaSources,
  putApiCustomShowsById,
  syncCustomShow,
} from '@/generated/sdk.gen.ts';
import { isNonEmptyString } from '@/helpers/util.ts';
import { useMediaSourcePlaylists } from '@/hooks/media-sources/useMediaSourcePlaylists.ts';
import {
  customShowQuery,
  useCustomShowWithProgramming,
} from '@/hooks/useCustomShows.ts';
import { Route } from '@/routes/library/playlists_/$showId/edit.tsx';
import {
  moveProgramInCustomShow,
  resetCustomShowProgramming,
  setCustomShowProgramDirty,
  updateCurrentCustomShow,
} from '@/store/customShowEditor/actions.ts';
import { removeCustomShowProgram } from '@/store/entityEditor/util';
import useStore from '@/store/index.ts';
import { condenseCustomShowEditorPrograms } from '@/store/selectors.ts';
import { useLingui } from '@lingui/react/macro';
import { LinearProgress } from '@mui/material';
import { useStore as useFormStore } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomShow, Playlist } from '@tunarr/types';
import { useSnackbar } from 'notistack';
import { useState } from 'react';
import { flushSync } from 'react-dom';

export default function EditCustomShowPage() {
  const { showId } = Route.useParams();
  const [{ data: customShow }] = useCustomShowWithProgramming(showId);

  if (!customShow) {
    return <LinearProgress />;
  }

  return <EditCustomShowContent key={customShow.id} customShow={customShow} />;
}

const EditCustomShowContent = ({ customShow }: { customShow: CustomShow }) => {
  const { t } = useLingui();
  const snackbar = useSnackbar();
  const queryClient = useQueryClient();
  const navigate = Route.useNavigate();
  const customShowPrograms = useStore((s) =>
    condenseCustomShowEditorPrograms(s.customShowEditor.programList),
  );
  const programsDirty = useStore((s) => s.customShowEditor.dirty.programs);
  const isSynced = !!customShow.syncMediaSourceId;

  useQuery({
    ...customShowQuery(customShow.id),
    refetchInterval: customShow.isSyncing ? 5_000 : undefined,
  });

  const [defaultValues, setDefaultValues] = useState<CustomShowFormValues>(() =>
    toCustomShowFormValues(customShow),
  );

  const { data: mediaSources = [] } = useQuery({
    queryKey: ['settings', 'media-sources'],
    queryFn: async () =>
      (await getApiMediaSources({ throwOnError: true })).data,
  });
  const remoteSources = mediaSources.filter((s) => s.type !== 'local');

  const saveShowMutation = useMutation({
    mutationKey: ['custom-shows', customShow.id],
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
              // The saved type covers a save made before the source list loads.
              syncMediaSourceType:
                selectedSource?.type ?? customShow.syncMediaSourceType ?? null,
              syncExternalPlaylistId: values.syncExternalPlaylistId,
            }
          : {
              syncMediaSourceId: null,
              syncMediaSourceType: null,
              syncExternalPlaylistId: null,
            }),
      };
      return putApiCustomShowsById({
        path: { id: customShow.id },
        body,
        throwOnError: true,
      });
    },
  });

  const syncNowMutation = useMutation({
    mutationKey: ['custom-shows', customShow.id, 'sync'],
    mutationFn: () =>
      syncCustomShow({ path: { id: customShow.id }, throwOnError: true }),
    onSuccess: async (updatedShow) => {
      updateCurrentCustomShow(updatedShow.data);
      await queryClient.invalidateQueries({
        queryKey: getApiCustomShowsByIdProgramsQueryKey({
          path: { id: customShow.id },
        }),
      });
      await queryClient.invalidateQueries({
        queryKey: getApiCustomShowsByIdQueryKey({
          path: { id: customShow.id },
        }),
      });
    },
  });

  const save = async (values: CustomShowFormValues) => {
    try {
      const updatedShow = await saveShowMutation.mutateAsync(values);
      const next = toCustomShowFormValues(updatedShow.data);
      flushSync(() => setDefaultValues(next));
      form.reset(next);
      updateCurrentCustomShow(updatedShow.data);
      setCustomShowProgramDirty(false);
      snackbar.enqueueSnackbar(t`Playlist saved!`, { variant: 'success' });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsQueryKey(),
        }),
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsByIdQueryKey({
            path: { id: updatedShow.data.id },
          }),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: getApiCustomShowsByIdProgramsQueryKey({
            path: { id: updatedShow.data.id },
          }),
          exact: true,
        }),
      ]);
    } catch (err) {
      console.error(err);
      snackbar.enqueueSnackbar(
        t`Error saving playlist. Check browser console for details.`,
        { variant: 'error', autoHideDuration: 6000 },
      );
    }
  };

  const form = useCustomShowForm(defaultValues, save);
  const status = useFormStatus(form, defaultValues, customShowFormSections);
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
    <>
      <CustomShowFormView
        form={form}
        defaultValues={defaultValues}
        isNew={false}
        title={customShow.name}
        isSynced={isSynced}
        isSyncing={customShow.isSyncing}
        lastSyncedAt={customShow.lastSyncedAt}
        syncNowPending={syncNowMutation.isPending}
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
          navigate({
            to: '/library/playlists/$showId/programming',
            params: { showId: customShow.id },
          }).catch(console.warn);
        }}
        onResetPrograms={() => resetCustomShowProgramming()}
        onSyncNow={() => syncNowMutation.mutate()}
      />
      <UnsavedNavigationAlert isDirty={status.changes > 0 || programsDirty} />
    </>
  );
};
