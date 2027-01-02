import { RouterLink } from '@/components/base/RouterLink.tsx';
import { FileUploadInput } from '@/components/settings/FileUploadInput.tsx';
import { MonoText } from '@/components/ui/MonoText.tsx';
import { Segmented } from '@/components/ui/Segmented.tsx';
import {
  FieldRow,
  FormSection,
  type FormStatus,
  NumberField,
  firstError,
} from '@/components/ui/patterns/Form';
import { channelFlexImageUrl } from '@/helpers/nowPlayingImage.ts';
import { useStateFromSource } from '@/hooks/useStateFromSource.ts';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Delete } from '@mui/icons-material';
import {
  Box,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Skeleton,
  Slider,
  Stack,
  Switch,
  Typography,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import type { FillerList } from '@tunarr/types';
import { find, map, reject, some } from 'lodash-es';
import { type ReactNode, useCallback } from 'react';
import {
  type ChannelFormApi,
  type ChannelFormTab,
  addFillerListItem,
  removeFillerListItem,
} from './channelForm.ts';
import {
  adjustFillerWeights,
  normalizeFillerWeights,
} from './fillerWeights.ts';

export type ChannelFillerTabProps = {
  form: ChannelFormApi;
  status: FormStatus<ChannelFormTab>;
  isNew: boolean;
  backendUri: string;
  fillerLists: readonly FillerList[];
  fillerListsLoading?: boolean;
  onUploadImage: (file: File, filename: string) => Promise<string>;
  onUploadAudio: (file: File) => Promise<string>;
  renderFallbackClip: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
    error?: string;
  }) => ReactNode;
  renderKeptFallbackClip: (args: {
    value: string | null;
    onRemove: () => void;
  }) => ReactNode;
};

export const ChannelFillerTab = ({
  form,
  status,
  isNew,
  backendUri,
  fillerLists,
  fillerListsLoading = false,
  onUploadImage,
  onUploadAudio,
  renderFallbackClip,
  renderKeptFallbackClip,
}: ChannelFillerTabProps) => {
  const { t } = useLingui();
  const { theme, dense } = useThemeTokens();
  const { fillerCollections, offlineMode, offlinePicture, fallbackProgramId } =
    useStore(form.store, (s) => ({
      fillerCollections: s.values.fillerCollections,
      offlineMode: s.values.offline.mode,
      offlinePicture: s.values.offline.picture,
      fallbackProgramId: s.values.fallbackProgramId,
    }));

  const [weights, setWeights] = useStateFromSource(
    fillerCollections,
    (lists): number[] => normalizeFillerWeights(map(lists, 'weight')),
  );

  const computeAdjustedWeights = useCallback(
    (idx: number, value: number | number[]) => {
      const rawValue = Array.isArray(value) ? value[0] : value;
      if (typeof rawValue !== 'number' || Number.isNaN(rawValue)) {
        return null;
      }
      return adjustFillerWeights(weights, idx, rawValue / 10);
    },
    [weights],
  );

  const handleWeightChange = useCallback(
    (idx: number, value: number | number[]) => {
      const nextWeights = computeAdjustedWeights(idx, value);
      if (!nextWeights) {
        return;
      }
      setWeights(nextWeights);
    },
    [computeAdjustedWeights, setWeights],
  );

  const handleWeightCommit = useCallback(
    (idx: number, value: number | number[]) => {
      const nextWeights = computeAdjustedWeights(idx, value);
      if (!nextWeights) {
        return;
      }
      const currentLists = form.state.values.fillerCollections;
      setWeights(nextWeights);
      form.setFieldValue(
        'fillerCollections',
        currentLists.map((item, i) => ({
          ...item,
          weight: nextWeights[i] ?? 0,
        })),
      );
    },
    [computeAdjustedWeights, form, setWeights],
  );

  const offlinePictureSrc = channelFlexImageUrl(offlinePicture, backendUri);

  const uploadFallbackImage = useCallback(
    (file: File) => onUploadImage(file, file.name),
    [onUploadImage],
  );

  const unclaimedLists = reject(fillerLists, (list) =>
    some(fillerCollections, { id: list.id }),
  );

  return (
    <>
      <FormSection
        title={<Trans>Filler Content</Trans>}
        description={
          <Trans>
            Videos from filler lists play randomly during flex time when they
            fit the remaining gap and satisfy their cooldown.
          </Trans>
        }
      >
        {fillerListsLoading ? (
          <Box sx={{ px: dense ? 1.75 : 2.5, py: 2 }}>
            <Skeleton height={48} />
          </Box>
        ) : (
          <>
            {fillerCollections.map((cfl, index) => {
              const actualList = find(fillerLists, { id: cfl.id });
              if (!actualList) {
                return null;
              }
              const cooldownError = firstError(
                form.getFieldMeta(`fillerCollections[${index}].cooldownSeconds`)
                  ?.errors ?? [],
              );
              const displayWeight = weights[index] ?? cfl.weight;
              return (
                <Box
                  key={cfl.id}
                  sx={{
                    px: `${dense ? 14 : 20}px`,
                    py: `${dense ? 10 : 14}px`,
                    borderBottom: `1px solid ${theme.palette.divider}`,
                  }}
                >
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1.5}
                    alignItems={{ xs: 'stretch', sm: 'center' }}
                    justifyContent="space-between"
                  >
                    <Typography sx={{ fontWeight: 600, minWidth: 0, flex: 1 }}>
                      {actualList.name}
                    </Typography>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography
                        color="text.secondary"
                        sx={{ fontSize: 13, whiteSpace: 'nowrap' }}
                      >
                        <Trans>Cooldown (s)</Trans>
                      </Typography>
                      <NumberField
                        width={104}
                        aria-label={t`Cooldown (seconds) for ${actualList.name}`}
                        value={cfl.cooldownSeconds}
                        invalid={!!cooldownError}
                        onChange={(next) => {
                          const updated = fillerCollections.map((item, i) =>
                            i === index
                              ? { ...item, cooldownSeconds: next }
                              : item,
                          );
                          form.setFieldValue('fillerCollections', updated);
                        }}
                      />
                      <IconButton
                        size="small"
                        aria-label={t`Remove ${actualList.name}`}
                        onClick={() =>
                          form.setFieldValue(
                            'fillerCollections',
                            removeFillerListItem(
                              form.state.values.fillerCollections,
                              index,
                            ),
                          )
                        }
                      >
                        <Delete fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Stack>
                  {cooldownError && (
                    <Typography color="error" sx={{ fontSize: 13, mt: 0.5 }}>
                      {cooldownError}
                    </Typography>
                  )}
                  {fillerCollections.length > 1 && (
                    <Stack
                      direction="row"
                      spacing={2}
                      alignItems="center"
                      sx={{ mt: 1 }}
                    >
                      <Typography
                        color="text.secondary"
                        sx={{ fontSize: 13, flexShrink: 0 }}
                      >
                        <Trans>Weight</Trans>
                      </Typography>
                      <Slider
                        size="small"
                        aria-label={t`Weight for ${actualList.name}`}
                        min={0}
                        max={1000}
                        value={Math.round(displayWeight * 10)}
                        onChange={(_, value) =>
                          handleWeightChange(index, value)
                        }
                        onChangeCommitted={(_, value) =>
                          handleWeightCommit(index, value)
                        }
                      />
                      <MonoText
                        sx={{ flexShrink: 0, minWidth: 52, textAlign: 'right' }}
                      >
                        {displayWeight}%
                      </MonoText>
                    </Stack>
                  )}
                </Box>
              );
            })}

            <FieldRow
              label={<Trans>Add Filler List</Trans>}
              changed={!isNew && status.isChanged('fillerCollections')}
              labelFor={false}
            >
              {(ids) =>
                fillerLists.length === 0 ? (
                  <Typography
                    color="text.secondary"
                    sx={{ fontSize: 'inherit' }}
                  >
                    <Trans>
                      No filler lists yet. Create one on the{' '}
                      <RouterLink to="/library/fillers">
                        Filler Lists
                      </RouterLink>{' '}
                      page.
                    </Trans>
                  </Typography>
                ) : (
                  <FormControl fullWidth>
                    <InputLabel id={`${ids.labelId}-select`}>
                      {unclaimedLists.length === 0
                        ? t`All lists are used`
                        : t`Add a Filler List`}
                    </InputLabel>
                    <Select
                      labelId={`${ids.labelId}-select`}
                      label={
                        unclaimedLists.length === 0
                          ? t`All lists are used`
                          : t`Add a Filler List`
                      }
                      value="_unused"
                      disabled={unclaimedLists.length === 0}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (id !== '_unused') {
                          form.setFieldValue(
                            'fillerCollections',
                            addFillerListItem(
                              form.state.values.fillerCollections,
                              id,
                            ),
                          );
                        }
                      }}
                    >
                      <MenuItem value="_unused">
                        {unclaimedLists.length === 0
                          ? t`All lists are used`
                          : t`Add a Filler List`}
                      </MenuItem>
                      {unclaimedLists.map((list) => (
                        <MenuItem key={list.id} value={list.id}>
                          {list.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )
              }
            </FieldRow>
          </>
        )}
      </FormSection>

      <FormSection title={<Trans>Filler Options</Trans>}>
        <form.Field name="fillerRepeatCooldown">
          {(field) => {
            const error = firstError(field.state.meta.errors);
            return (
              <FieldRow
                label={<Trans>Filler List Cooldown (seconds)</Trans>}
                help={
                  <Trans>
                    Items from any filler list will not be chosen more
                    frequently than this cooldown setting.
                  </Trans>
                }
                changed={!isNew && status.isChanged('fillerRepeatCooldown')}
                error={error}
              >
                {(ids) => (
                  <NumberField
                    id={ids.controlId}
                    value={field.state.value}
                    onChange={field.handleChange}
                    onBlur={field.handleBlur}
                    invalid={!!error}
                    describedBy={error ? ids.errorId : ids.helpId}
                  />
                )}
              </FieldRow>
            );
          }}
        </form.Field>

        <form.Field name="disableFillerOverlay">
          {(field) => (
            <FieldRow
              label={<Trans>Hide watermark during filler</Trans>}
              changed={!isNew && status.isChanged('disableFillerOverlay')}
              width="inline"
            >
              {(ids) => (
                <Switch
                  id={ids.controlId}
                  checked={field.state.value}
                  onChange={(e) => field.handleChange(e.target.checked)}
                />
              )}
            </FieldRow>
          )}
        </form.Field>
      </FormSection>

      <FormSection
        title={<Trans>Channel Fallback</Trans>}
        description={
          <Trans>
            What plays when no suitable filler content is available. Using
            channel fallbacks requires ffmpeg transcoding.
          </Trans>
        }
      >
        <form.Field name="offline.mode">
          {(field) => (
            <FieldRow
              label={<Trans>Fallback Mode</Trans>}
              changed={!isNew && status.isChanged('offline.mode')}
              width="auto"
              labelFor={false}
            >
              <Segmented<'pic' | 'clip'>
                aria-label={t`Fallback Mode`}
                value={field.state.value}
                onChange={(next) => field.handleChange(next)}
                options={[
                  { value: 'pic', label: <Trans>Image</Trans> },
                  { value: 'clip', label: <Trans>Library Clip</Trans> },
                ]}
              />
            </FieldRow>
          )}
        </form.Field>

        {offlineMode === 'clip' ? (
          <form.Field name="fallbackProgramId">
            {(field) => {
              const error = firstError(field.state.meta.errors);
              return (
                <FieldRow
                  indent
                  label={<Trans>Fallback Clip</Trans>}
                  changed={!isNew && status.isChanged('fallbackProgramId')}
                  error={error}
                  labelFor={false}
                >
                  {renderFallbackClip({
                    value: field.state.value,
                    onChange: (id) => field.handleChange(id),
                    error,
                  })}
                </FieldRow>
              );
            }}
          </form.Field>
        ) : (
          <>
            {fallbackProgramId && (
              <FieldRow
                indent
                label={<Trans>Kept Library Clip</Trans>}
                help={
                  <Trans>
                    Kept for switching back to Library Clip mode. Image mode
                    ignores it.
                  </Trans>
                }
                labelFor={false}
              >
                {renderKeptFallbackClip({
                  value: fallbackProgramId,
                  onRemove: () => form.setFieldValue('fallbackProgramId', null),
                })}
              </FieldRow>
            )}

            <form.Field name="offline.picture">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Fallback Image</Trans>}
                  changed={!isNew && status.isChanged('offline.picture')}
                  labelFor={false}
                >
                  {(ids) => (
                    <Stack spacing={1}>
                      {offlinePictureSrc && (
                        <Box
                          component="img"
                          src={offlinePictureSrc}
                          alt=""
                          sx={{
                            width: '100%',
                            maxHeight: 140,
                            objectFit: 'cover',
                            borderRadius: 1,
                            border: 1,
                            borderColor: 'divider',
                          }}
                        />
                      )}
                      <FileUploadInput
                        FormControlProps={{ fullWidth: true }}
                        InputProps={{
                          inputProps: {
                            'aria-labelledby': ids.labelId,
                          },
                        }}
                        accept="image/*"
                        upload={uploadFallbackImage}
                        label={t`Image URL`}
                        value={field.state.value ?? ''}
                        onFormValueChange={(newPath) =>
                          field.handleChange(newPath)
                        }
                        onUploadError={console.error}
                      />
                    </Stack>
                  )}
                </FieldRow>
              )}
            </form.Field>

            <form.Field name="offline.soundtrack">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Soundtrack</Trans>}
                  help={
                    <Trans>
                      Upload an audio file or enter an http(s) URL. It loops for
                      as long as the fallback plays.
                    </Trans>
                  }
                  changed={!isNew && status.isChanged('offline.soundtrack')}
                  labelFor={false}
                >
                  {(ids) => (
                    <FileUploadInput
                      FormControlProps={{ fullWidth: true }}
                      InputProps={{
                        inputProps: {
                          'aria-labelledby': ids.labelId,
                          'aria-describedby': ids.helpId,
                        },
                      }}
                      accept="audio/*"
                      upload={onUploadAudio}
                      label={t`Soundtrack`}
                      value={field.state.value ?? ''}
                      onFormValueChange={(newPath) =>
                        field.handleChange(newPath)
                      }
                      onUploadError={console.error}
                    />
                  )}
                </FieldRow>
              )}
            </form.Field>
          </>
        )}
      </FormSection>
    </>
  );
};
