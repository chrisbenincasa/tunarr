import { isNonEmptyString } from '@/helpers/util.ts';
import { customShowQuery } from '@/hooks/useCustomShows.ts';
import { useMediaSourcePlaylists } from '@/hooks/media-sources/useMediaSourcePlaylists.ts';
import useStore from '@/store';
import {
  clearCurrentCustomShow,
  moveProgramInCustomShow,
  resetCustomShowProgramming,
  setCustomShowProgramDirty,
  updateCurrentCustomShow,
} from '@/store/customShowEditor/actions.ts';
import { removeCustomShowProgram } from '@/store/entityEditor/util';
import type { UICondensedContentProgram } from '@/types';
import { Trans, useLingui } from '@lingui/react/macro';
import { Refresh, Save, Sync, Tv, Undo } from '@mui/icons-material';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Divider,
  FormControlLabel,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type CustomShow, type Playlist } from '@tunarr/types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useCallback, useEffect } from 'react';
import {
  Controller,
  type SubmitHandler,
  useForm,
  useWatch,
} from 'react-hook-form';
import {
  getApiCustomShowsByIdProgramsQueryKey,
  getApiCustomShowsByIdQueryKey,
  getApiCustomShowsQueryKey,
} from '../../generated/@tanstack/react-query.gen.ts';
import {
  createCustomShow,
  getApiMediaSources,
  putApiCustomShowsById,
  syncCustomShow,
} from '../../generated/sdk.gen.ts';
import ChannelLineupList from '../channel_config/ChannelLineupList.tsx';
import { StreamSelectionProfileSelect } from '../profiles/StreamSelectionProfileSelect.tsx';
import { CustomShowSortToolsMenu } from './CustomShowSortToolsMenu.tsx';

dayjs.extend(relativeTime);

type CustomShowForm = {
  id?: string;
  name: string;
  syncEnabled: boolean;
  syncMediaSourceId: string;
  syncExternalPlaylistId: string;
  streamSelectionProfileId: string | null;
};

type Props = {
  customShow: CustomShow;
  customShowPrograms: UICondensedContentProgram[];
  isNew: boolean;
};

export function EditCustomShowsForm({
  customShow,
  customShowPrograms,
  isNew,
}: Props) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const customShowProgrammingChanged = useStore(
    (s) => s.customShowEditor.dirty.programs,
  );
  useQuery({
    ...customShowQuery(customShow.id),
    enabled: !isNew,
    refetchInterval: customShow.isSyncing ? 5_000 : undefined,
  });

  const isSynced = !!customShow.syncMediaSourceId;

  const {
    control,
    reset,
    handleSubmit,
    getValues,
    setValue,
    formState: { isValid, isDirty },
  } = useForm<CustomShowForm>({
    defaultValues: {
      name: customShow.name ?? '',
      syncEnabled: isSynced,
      syncMediaSourceId: customShow.syncMediaSourceId ?? '',
      syncExternalPlaylistId: customShow.syncExternalPlaylistId ?? '',
      streamSelectionProfileId: customShow.streamSelectionProfileId ?? null,
    },
  });

  const [syncEnabled, selectedMediaSourceId] = useWatch({
    control,
    name: ['syncEnabled', 'syncMediaSourceId'],
  });

  useEffect(() => {
    reset({
      name: customShow.name,
      syncEnabled: !!customShow.syncMediaSourceId,
      syncMediaSourceId: customShow.syncMediaSourceId ?? undefined,
      syncExternalPlaylistId: customShow.syncExternalPlaylistId ?? undefined,
      streamSelectionProfileId: customShow.streamSelectionProfileId ?? null,
    });
  }, [customShow, reset]);

  // Fetch media sources for the dropdown
  const { data: mediaSources } = useQuery({
    queryKey: ['settings', 'media-sources'],
    queryFn: async () => {
      const result = await getApiMediaSources({ throwOnError: true });
      return result.data;
    },
  });

  const remoteSources = (mediaSources ?? []).filter((s) => s.type !== 'local');
  const selectedSource = remoteSources.find(
    (s) => s.id === selectedMediaSourceId,
  );

  // Fetch playlists for selected media source
  const {
    data: playlists,
    isLoading: playlistsLoading,
    isError: playlistsFailed,
  } = useMediaSourcePlaylists(syncEnabled ? selectedSource : undefined);

  const playlistItems: Playlist[] = playlists?.result ?? [];

  const saveShowMutation = useMutation({
    mutationKey: ['custom-shows', isNew ? 'new' : customShow.id],
    mutationFn: async (
      data: CustomShowForm & { programs: UICondensedContentProgram[] },
    ) => {
      const body = {
        name: data.name,
        streamSelectionProfileId: data.streamSelectionProfileId,
        // Sync owns a synced show's programs, so leave them out. An explicit
        // list replaces the show's contents.
        ...(data.syncEnabled ? {} : { programs: data.programs }),
        enableSync: data.syncEnabled,
        ...(data.syncEnabled &&
        isNonEmptyString(data.syncMediaSourceId) &&
        isNonEmptyString(data.syncExternalPlaylistId)
          ? {
              syncMediaSourceId: data.syncMediaSourceId,
              // The saved type covers a save made before the source list loads.
              syncMediaSourceType:
                selectedSource?.type ?? customShow.syncMediaSourceType ?? null,
              syncExternalPlaylistId: data.syncExternalPlaylistId,
            }
          : {
              syncMediaSourceId: null,
              syncMediaSourceType: null,
              syncExternalPlaylistId: null,
            }),
      };

      if (isNew) {
        return createCustomShow({ body, throwOnError: true });
      } else {
        return putApiCustomShowsById({
          path: { id: customShow.id },
          body,
          throwOnError: true,
        });
      }
    },
    onSuccess: async (updatedShow) => {
      reset({
        name: updatedShow.data.name,
        syncEnabled: !!updatedShow.data.syncMediaSourceId,
        syncMediaSourceId: updatedShow.data.syncMediaSourceId ?? undefined,
        syncExternalPlaylistId:
          updatedShow.data.syncExternalPlaylistId ?? undefined,
        streamSelectionProfileId:
          updatedShow.data.streamSelectionProfileId ?? null,
      });
      await queryClient.invalidateQueries({
        queryKey: getApiCustomShowsQueryKey(),
      });
      await queryClient.invalidateQueries({
        queryKey: getApiCustomShowsByIdQueryKey({
          path: { id: updatedShow.data.id },
        }),
        exact: true,
      });
      await queryClient.invalidateQueries({
        queryKey: getApiCustomShowsByIdProgramsQueryKey({
          path: { id: updatedShow.data.id },
        }),
        exact: true,
      });
      if (isNew) {
        await navigate({ to: '..' }).catch(console.error);
        clearCurrentCustomShow();
      } else {
        updateCurrentCustomShow(updatedShow.data);
        setCustomShowProgramDirty(false);
      }
    },
  });

  const syncNowMutation = useMutation({
    mutationKey: ['custom-shows', customShow.id, 'sync'],
    mutationFn: async () => {
      return syncCustomShow({
        path: { id: customShow.id },
        throwOnError: true,
      });
    },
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

  const saveCustomShow: SubmitHandler<CustomShowForm> = (
    data: CustomShowForm,
  ) => {
    saveShowMutation.mutate({ ...data, programs: customShowPrograms });
  };

  const navToProgramming = () => {
    if (isNew) {
      updateCurrentCustomShow(getValues());
    }
    navigate({
      to: isNew
        ? '/library/playlists/new/programming'
        : `/library/playlists/$showId/programming`,
      params: { showId: customShow?.id },
    }).catch(console.warn);
  };

  const handleSyncToggle = useCallback(
    (checked: boolean) => {
      if (!checked) {
        setValue('syncMediaSourceId', '');
        setValue('syncExternalPlaylistId', '');
      }
    },
    [setValue],
  );

  return (
    <Box component="form" onSubmit={handleSubmit(saveCustomShow)}>
      <Stack gap={2}>
        <Controller
          control={control}
          name="name"
          render={({ field }) => (
            <TextField margin="normal" fullWidth label={t`Name`} {...field} />
          )}
        />
        <Controller
          control={control}
          name="streamSelectionProfileId"
          render={({ field }) => (
            <StreamSelectionProfileSelect
              value={field.value}
              onChange={field.onChange}
              unassignedLabel={t`None (use the channel's profile)`}
              helperText={t`Chooses audio and subtitle streams for programs scheduled from this playlist.`}
            />
          )}
        />

        <Divider />

        <Box>
          <Controller
            control={control}
            name="syncEnabled"
            render={({ field }) => (
              <FormControlLabel
                control={
                  <Switch
                    checked={field.value}
                    onChange={(e) => {
                      field.onChange(e.target.checked);
                      handleSyncToggle(e.target.checked);
                    }}
                  />
                }
                label={t`Sync with external playlist`}
              />
            )}
          />
        </Box>

        {syncEnabled && (
          <Stack gap={2}>
            <Controller
              control={control}
              name="syncMediaSourceId"
              rules={{
                required: syncEnabled,
                minLength: syncEnabled ? 1 : 0,
              }}
              render={({ field }) => (
                <Autocomplete
                  options={remoteSources}
                  getOptionLabel={(opt) => opt.name}
                  value={
                    remoteSources.find((s) => s.id === field.value) ?? null
                  }
                  onChange={(_, newVal) => {
                    field.onChange(newVal?.id ?? undefined);
                    setValue('syncExternalPlaylistId', '');
                  }}
                  renderInput={(params) => (
                    <TextField {...params} label={t`Media Source`} />
                  )}
                />
              )}
            />

            {selectedMediaSourceId && (
              <Controller
                control={control}
                name="syncExternalPlaylistId"
                rules={{
                  required: syncEnabled,
                  minLength: syncEnabled ? 1 : 0,
                }}
                render={({ field }) => (
                  <Autocomplete
                    options={playlistItems}
                    getOptionLabel={(opt) => opt.title}
                    value={
                      playlistItems.find((p) => p.externalId === field.value) ??
                      null
                    }
                    onChange={(_, newVal) =>
                      field.onChange(newVal?.externalId ?? undefined)
                    }
                    loading={playlistsLoading}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        label={t`Playlist`}
                        error={playlistsFailed}
                        helperText={
                          playlistsFailed
                            ? t`Could not load playlists from this media source. Check the server logs for details.`
                            : undefined
                        }
                        slotProps={{
                          input: {
                            ...params.InputProps,
                            endAdornment: (
                              <>
                                {playlistsLoading && (
                                  <CircularProgress size={20} />
                                )}
                                {params.InputProps.endAdornment}
                              </>
                            ),
                          },
                        }}
                      />
                    )}
                  />
                )}
              />
            )}

            {!isNew && isSynced && (
              <Stack direction="row" gap={2} sx={{ alignItems: 'center' }}>
                <Button
                  variant="outlined"
                  startIcon={
                    syncNowMutation.isPending ? (
                      <CircularProgress size={16} />
                    ) : (
                      <Refresh />
                    )
                  }
                  onClick={() => syncNowMutation.mutate()}
                  disabled={syncNowMutation.isPending || customShow.isSyncing}
                >
                  <Trans>Sync Now</Trans>
                </Button>
                {customShow.lastSyncedAt && (
                  <Typography variant="body2" color="text.secondary">
                    <Trans>
                      Last synced {dayjs(customShow.lastSyncedAt).fromNow()}
                    </Trans>
                  </Typography>
                )}
              </Stack>
            )}
          </Stack>
        )}

        <Divider />

        <Box>
          {isSynced && !isNew && (
            <Alert severity="info" sx={{ mb: 2 }} icon={<Sync />}>
              <Trans>
                This playlist is synced with a media server playlist. Content is
                updated automatically and cannot be edited manually.
              </Trans>
            </Alert>
          )}

          <Box>
            <Stack
              direction="row"
              sx={{ alignItems: 'center', mb: 2, flexWrap: 'wrap' }}
              gap={2}
            >
              <Typography
                variant="h6"
                sx={{ flex: 1, flexBasis: ['100%', 'auto'] }}
              >
                <Trans>Programming</Trans>
              </Typography>

              {!syncEnabled && (
                <>
                  <CustomShowSortToolsMenu />
                  {customShowProgrammingChanged && (
                    <Tooltip
                      title={t`Reset programming to most recently saved state`}
                    >
                      <Button
                        variant="contained"
                        startIcon={<Undo />}
                        onClick={() => resetCustomShowProgramming()}
                      >
                        <Trans>Reset</Trans>
                      </Button>
                    </Tooltip>
                  )}
                  <Tooltip
                    title={t`Add programming to playlist`}
                    placement="top"
                  >
                    <Button
                      disableRipple
                      component="button"
                      onClick={() => navToProgramming()}
                      startIcon={<Tv />}
                      variant="contained"
                    >
                      <Trans>Add Media</Trans>
                    </Button>
                  </Tooltip>
                </>
              )}
              <Button
                disabled={
                  saveShowMutation.isPending ||
                  !isValid ||
                  (!isDirty && !customShowProgrammingChanged) ||
                  (!syncEnabled && customShowPrograms.length === 0)
                }
                variant="contained"
                type="submit"
                startIcon={<Save />}
              >
                <Trans>Save</Trans>
              </Button>
            </Stack>
          </Box>
          <Paper>
            <ChannelLineupList
              type="selector"
              programListSelector={(s) => s.customShowEditor.programList}
              moveProgram={moveProgramInCustomShow}
              deleteProgram={removeCustomShowProgram}
              enableDnd={!syncEnabled}
              enableRowDelete={!syncEnabled}
              enableRowEdit={!syncEnabled}
              virtualListProps={{
                width: '100%',
                height: 600,
                itemSize: 35,
              }}
            />
          </Paper>
        </Box>
      </Stack>
    </Box>
  );
}
