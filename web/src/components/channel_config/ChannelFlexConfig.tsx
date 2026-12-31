import { channelFlexImageUrl } from '@/helpers/nowPlayingImage.ts';
import { useSettings } from '@/store/settings/selectors.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Delete } from '@mui/icons-material';
import {
  Box,
  Checkbox,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Skeleton,
  Slider,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { find, isNumber, isUndefined, map, reject, some } from 'lodash-es';
import { useCallback } from 'react';
import { Controller, useFieldArray } from 'react-hook-form';
import { useStateFromSource } from '../../hooks/useStateFromSource.ts';
import { typedProperty } from '../../helpers/util.ts';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import { useFillerLists } from '../../hooks/useFillerLists.ts';
import useStore from '../../store/index.ts';
import { postApiUploadAudio } from '../../generated/sdk.gen.ts';
import { RouterLink } from '../base/RouterLink.tsx';
import { FileUploadInput } from '../settings/FileUploadInput.tsx';
import { ImageUploadInput } from '../settings/ImageUploadInput.tsx';
import { NumericFormController } from '../util/TypedController.tsx';
import {
  ChannelFallbackClipInput,
  KeptFallbackClip,
} from './ChannelFallbackClipInput.tsx';
import {
  addFillerWeight,
  adjustFillerWeights,
  normalizeFillerWeights,
  removeFillerWeight,
} from './fillerWeights.ts';

export function ChannelFlexConfig() {
  const { t } = useLingui();
  const { backendUri } = useSettings();
  const channel = useStore((s) => s.channelEditor.currentEntity);
  const { data: fillerLists, isPending: fillerListsLoading } = useFillerLists();
  const { control, getValues, watch } = useChannelFormContext();
  const collectionControls = useFieldArray({
    control,
    name: 'fillerCollections',
    keyName: 'formId', // Filler lists already claim the "id" field
  });
  const channelFillerLists = collectionControls.fields;

  const [offlineMode, offlinePicture] = watch([
    'offline.mode',
    'offline.picture',
  ]);

  const offlinePictureSrc = channelFlexImageUrl(offlinePicture, backendUri);

  const [weights, setWeights] = useStateFromSource(
    channelFillerLists,
    (lists): number[] => normalizeFillerWeights(map(lists, 'weight')),
  );

  const getCurrentFillerLists = useCallback(
    () => getValues('fillerCollections') ?? channelFillerLists,
    [channelFillerLists, getValues],
  );

  const addFillerList = useCallback(
    (id: string) => {
      if (id === '_unused') {
        return;
      }
      const oldLists = getCurrentFillerLists();
      const newWeights = addFillerWeight(map(oldLists, 'weight'));
      const [newWeight, ...existingWeights] = newWeights;
      const newLists = [
        {
          id,
          cooldownSeconds: 30,
          weight: newWeight,
        },
        ...map(oldLists, (list, idx) => ({
          ...list,
          weight: existingWeights[idx],
        })),
      ];

      setWeights(newWeights);
      collectionControls.replace(newLists);
    },
    [collectionControls, getCurrentFillerLists, setWeights],
  );

  const removeSelectedFillerList = useCallback(
    (idx: number) => {
      const currentLists = getCurrentFillerLists();
      if (currentLists.length === 0) {
        return;
      }

      const remainingLists = currentLists.filter((_, i) => i !== idx);
      const newWeights = removeFillerWeight(map(currentLists, 'weight'), idx);
      const newLists = map(remainingLists, (list, i) => ({
        ...list,
        weight: newWeights[i],
      }));

      setWeights(newWeights);
      collectionControls.replace(newLists);
    },
    [collectionControls, getCurrentFillerLists, setWeights],
  );

  const computeAdjustedWeights = useCallback(
    (idx: number, value: number | number[], upscaleAmt: number) => {
      const rawValue = Array.isArray(value) ? value[0] : value;
      if (!isNumber(rawValue) || Number.isNaN(rawValue)) {
        return null;
      }
      return adjustFillerWeights(weights, idx, rawValue / upscaleAmt);
    },
    [weights],
  );

  const handleWeightChange = useCallback(
    (idx: number, value: number | number[], upscaleAmt: number) => {
      const newWeights = computeAdjustedWeights(idx, value, upscaleAmt);
      if (!newWeights) {
        return;
      }
      setWeights(newWeights);
    },
    [computeAdjustedWeights, setWeights],
  );

  const handleWeightCommit = useCallback(
    (idx: number, value: number | number[], upscaleAmt: number) => {
      const newWeights = computeAdjustedWeights(idx, value, upscaleAmt);
      if (!newWeights) {
        return;
      }
      const currentLists = getCurrentFillerLists();
      setWeights(newWeights);
      collectionControls.replace(
        map(currentLists, (cfl, i) => ({
          ...cfl,
          weight: newWeights[i],
        })),
      );
    },
    [
      collectionControls,
      computeAdjustedWeights,
      getCurrentFillerLists,
      setWeights,
    ],
  );

  const renderFillerLists = () => {
    if (!channelFillerLists || channelFillerLists.length === 0) {
      return null;
    }

    const unclaimedLists = reject(fillerLists, (list) =>
      some(channelFillerLists, { id: list.id }),
    ).map((list) => (
      <MenuItem key={list.id} value={list.id}>
        {list.name}
      </MenuItem>
    ));

    return (
      <Stack spacing={1.5} sx={{ mb: 2 }}>
        {map(channelFillerLists, (cfl, index) => {
          const actualList = find(fillerLists, { id: cfl.id });
          if (isUndefined(actualList)) {
            return null;
          }

          const thisListOpt = (
            <MenuItem key={cfl.id} value={cfl.id}>
              {actualList.name}
            </MenuItem>
          );

          const listOpts = [thisListOpt, ...unclaimedLists];

          return (
            <Paper key={cfl.id} variant="outlined" sx={{ p: 1.5, px: 2 }}>
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                sx={{ mb: channelFillerLists.length > 1 ? 1.5 : 0 }}
              >
                <FormControl size="small" sx={{ minWidth: 200 }}>
                  <Select
                    value={cfl.id}
                    disabled={unclaimedLists.length === 0}
                    size="small"
                  >
                    {listOpts}
                  </Select>
                </FormControl>
                <Stack direction="row" spacing={1} alignItems="center">
                  <NumericFormController
                    control={control}
                    name={`fillerCollections.${index}.cooldownSeconds`}
                    rules={{ min: 0, max: 525600 }}
                    render={({ field }) => (
                      <TextField
                        label={t`Cooldown (s)`}
                        size="small"
                        sx={{ width: 120 }}
                        {...field}
                      />
                    )}
                  />
                  <IconButton
                    size="small"
                    onClick={() => removeSelectedFillerList(index)}
                  >
                    <Delete fontSize="small" />
                  </IconButton>
                </Stack>
              </Stack>
              {channelFillerLists.length > 1 && (
                <Stack direction="row" spacing={2} alignItems="center">
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ flexShrink: 0 }}
                  >
                    <Trans>Weight</Trans>
                  </Typography>
                  <Slider
                    size="small"
                    min={0}
                    max={1000}
                    value={weights[index] * 10}
                    onChange={(_, value) =>
                      handleWeightChange(index, value, 10)
                    }
                    onChangeCommitted={(_, value) =>
                      handleWeightCommit(index, value, 10)
                    }
                  />
                  <Typography
                    variant="body2"
                    sx={{ flexShrink: 0, minWidth: 48, textAlign: 'right' }}
                  >
                    {weights[index]}%
                  </Typography>
                </Stack>
              )}
            </Paper>
          );
        })}
      </Stack>
    );
  };

  const renderAddFillerListEditor = () => {
    if (!fillerLists) {
      return null;
    }

    if (fillerLists.length === 0) {
      return (
        <Typography>
          <Trans>
            You haven't created any filler lists yet! Go to the{' '}
            <RouterLink to="/library/fillers">Filler Lists</RouterLink> page to
            create one.
          </Trans>
        </Typography>
      );
    }

    const unclaimedLists = reject(fillerLists, (list) =>
      some(channelFillerLists, { id: list.id }),
    ).map((list) => (
      <MenuItem key={list.id} value={list.id}>
        {list.name}
      </MenuItem>
    ));

    const opts = [
      <MenuItem key="null" value="_unused">
        {unclaimedLists.length === 0
          ? t`All lists are used`
          : t`Add a Filler List`}
      </MenuItem>,
      ...unclaimedLists,
    ];

    return (
      <FormControl sx={{ mb: 1 }}>
        <InputLabel>{t`Filler List`}</InputLabel>
        <Select
          value="_unused"
          label={t`Filler List`}
          onChange={(e) => addFillerList(e.target.value)}
          disabled={unclaimedLists.length === 0}
        >
          {opts}
        </Select>
      </FormControl>
    );
  };

  return (
    channel && (
      <>
        <Box>
          <Box>
            <Box>
              <Typography variant="h5" sx={{ mb: 1 }}>
                <Trans>Filler Content</Trans>
              </Typography>
              <Typography variant="body1" sx={{ mb: 2 }}>
                <Trans>
                  Videos from the filler list will be randomly picked to play
                  unless there are cooldown restrictions to place or if no
                  videos are short enough for the remaining Flex time.
                  <br />
                  Each filler can be assigned a cooldown, which restricts how
                  frequently the list will be chosen during flex time.
                </Trans>
              </Typography>
              {!fillerListsLoading && renderFillerLists()}
              {fillerListsLoading ? <Skeleton /> : renderAddFillerListEditor()}
            </Box>
            <Divider sx={{ my: 2 }} />
            <Typography variant="h5" sx={{ mb: 1 }}>
              <Trans>Filler Options</Trans>
            </Typography>
            <Controller
              name="fillerRepeatCooldown"
              control={control}
              rules={{ validate: (v) => isNumber(v) && !isNaN(v) }}
              render={({ field, formState: { errors } }) => (
                <>
                  <TextField
                    fullWidth
                    label={t`Filler List Cooldown (seconds)`}
                    margin="normal"
                    helperText={
                      errors.fillerRepeatCooldown?.type === 'validate'
                        ? t`Filler cooldown must be a number`
                        : null
                    }
                    {...field}
                    onChange={(e) => {
                      const v = parseInt(e.target.value);
                      field.onChange(isNaN(v) ? '' : v);
                    }}
                  />
                  <Typography variant="caption" sx={{ ml: 1 }}>
                    <Trans>
                      Items from any filler list will not be chosen more
                      frequently than this cooldown setting.
                    </Trans>
                  </Typography>
                </>
              )}
            />
            <Controller
              control={control}
              name="disableFillerOverlay"
              render={({ field }) => (
                <FormControl fullWidth margin="normal">
                  <FormControlLabel
                    control={<Checkbox {...field} checked={field.value} />}
                    label={t`Hide watermark during filler`}
                  />
                </FormControl>
              )}
            />
          </Box>
          <Divider sx={{ my: 2 }} />
          <Typography variant="h5" sx={{ mb: 1 }}>
            <Trans>Channel Fallback</Trans>
          </Typography>
          <Typography variant="body1" sx={{ mb: 2 }}>
            <Trans>
              Configure what appears on your channel when there is no suitable
              filler content available. Using channel fallbacks requires ffmpeg
              transcoding.
            </Trans>
          </Typography>
          <Stack spacing={2} direction="row" sx={{ pb: 1 }}>
            {offlineMode === 'pic' && (
              <Box sx={{ flexBasis: '33%' }}>
                <Box
                  component="img"
                  width="100%"
                  src={offlinePictureSrc}
                  sx={{ mr: 1 }}
                />
              </Box>
            )}
            <Stack direction="column" sx={{ flexGrow: 1 }} gap={1}>
              <Controller
                name="offline.mode"
                control={control}
                rules={{ deps: ['fallbackProgramId'] }}
                render={({ field }) => (
                  <FormControl fullWidth sx={{ mb: 1 }}>
                    <InputLabel>{t`Fallback Mode`}</InputLabel>
                    <Select fullWidth label={t`Fallback Mode`} {...field}>
                      <MenuItem value={'pic'}>
                        <Trans>Image</Trans>
                      </MenuItem>
                      <MenuItem value={'clip'}>
                        <Trans>Library Clip</Trans>
                      </MenuItem>
                    </Select>
                  </FormControl>
                )}
              />
              {offlineMode === 'clip' ? (
                <ChannelFallbackClipInput />
              ) : (
                <>
                  <KeptFallbackClip />
                  <Controller
                    name="offline.picture"
                    control={control}
                    render={({ field }) => (
                      <ImageUploadInput
                        // TODO: This should be something like {channel.id}_fallback_picture.ext
                        fileRenamer={typedProperty('name')}
                        label={t`Image URL`}
                        onFormValueChange={(newPath) => {
                          field.onChange(newPath);
                        }}
                        onUploadError={console.error}
                        FormControlProps={{ fullWidth: true, sx: { mb: 1 } }}
                        value={field.value ?? ''}
                      />
                    )}
                  />
                  <Controller
                    name="offline.soundtrack"
                    control={control}
                    render={({ field }) => (
                      <FileUploadInput
                        accept="audio/*"
                        upload={uploadSoundtrack}
                        label={t`Soundtrack`}
                        onFormValueChange={field.onChange}
                        onUploadError={console.error}
                        FormControlProps={{ fullWidth: true }}
                        value={field.value ?? ''}
                      >
                        <FormHelperText>
                          <Trans>
                            Upload an audio file or enter an http(s) URL. It
                            loops for as long as the fallback plays.
                          </Trans>
                        </FormHelperText>
                      </FileUploadInput>
                    )}
                  />
                </>
              )}
            </Stack>
          </Stack>
        </Box>
      </>
    )
  );
}

async function uploadSoundtrack(file: File) {
  const response = await postApiUploadAudio({
    body: { file },
    throwOnError: true,
  });
  return response.data.filePath;
}
