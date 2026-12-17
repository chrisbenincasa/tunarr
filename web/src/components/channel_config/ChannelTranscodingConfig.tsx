import { getApiSystemFeatureFlagsOptions } from '@/generated/@tanstack/react-query.gen';
import { useSettings } from '@/store/settings/selectors.ts';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Slider,
  Stack,
  Switch,
} from '@mui/material';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Typography from '@mui/material/Typography';
import { useQuery } from '@tanstack/react-query';
import { isNonEmptyString } from '@tunarr/shared/util';
import type { ChannelStreamMode, Watermark } from '@tunarr/types';
import { isEtvNextOnlyHardwareAccel } from '@tunarr/types/schemas';
import { find, map, range, round } from 'lodash-es';
import { useMemo, useState } from 'react';
import { useStateFromSource } from '../../hooks/useStateFromSource.ts';
import { Controller } from 'react-hook-form';
import { typedProperty } from '../../helpers/util.ts';
import { useTranscodeConfigs } from '../../hooks/settingsHooks.ts';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import useStore from '../../store/index.ts';
import { RouterLink } from '../base/RouterLink.tsx';
import { ImageUploadInput } from '../settings/ImageUploadInput.tsx';
import { EtvNextCompatibilityNotice } from '../settings/ffmpeg/EtvNextCompatibilityNotice.tsx';
import {
  CheckboxFormController,
  NumericFormControllerText,
} from '../util/TypedController.tsx';
import { StreamSelectionProfileSelect } from '../profiles/StreamSelectionProfileSelect.tsx';
import { WatermarkTimingFields } from './WatermarkTimingFields.tsx';

const watermarkPositionOptions: {
  value: Watermark['position'];
  label: MessageDescriptor;
}[] = [
  { value: 'bottom-right', label: msg`Bottom Right` },
  { value: 'bottom-left', label: msg`Bottom Left` },
  { value: 'top-right', label: msg`Top Right` },
  { value: 'top-left', label: msg`Top Left` },
];

const ChannelStreamModeOptions: {
  value: ChannelStreamMode;
  label: MessageDescriptor;
}[] = [
  {
    value: 'hls',
    label: msg`HLS (recommended)`,
  },
  {
    value: 'hls_slower',
    label: msg`HLS Alt`,
  },
  {
    value: 'hls_direct_v2',
    label: msg`HLS Direct v2`,
  },
  {
    value: 'hls_direct',
    label: msg`HLS Direct`,
  },
  {
    value: 'mpegts',
    label: msg`MPEG-TS (legacy)`,
  },
] as const;

/**
 * Stream modes the ErsatzTV next worker can serve. Mirrors
 * `EtvNextRoutableModes` in `server/src/stream/etv/EtvNextRouting.ts`; ticking
 * the box on any other mode would do nothing.
 */
const EtvNextRoutableModes: ChannelStreamMode[] = [
  'hls',
  'hls_direct_v2',
  'mpegts',
];

export default function ChannelTranscodingConfig() {
  const { t } = useLingui();
  const { backendUri } = useSettings();
  const channel = useStore((s) => s.channelEditor.currentEntity);
  const transcodeConfigs = useTranscodeConfigs();

  const { control, watch, setValue } = useChannelFormContext();

  // The global flag enrolls every channel, which makes the per-channel box
  // meaningless, so it only appears while the flag is off.
  const { data: featureFlags } = useQuery(getApiSystemFeatureFlagsOptions());
  const etvNextEnabledGlobally =
    featureFlags?.flags.ersatzTvNextEnabled === true;

  const [watermark, transcodeConfigId, streamMode, useEtvNext] = watch([
    'watermark',
    'transcodeConfigId',
    'streamMode',
    'useEtvNext',
  ]);

  const transcodeConfig = useMemo(
    () => find(transcodeConfigs.data, (conf) => conf.id === transcodeConfigId)!,
    [transcodeConfigId, transcodeConfigs.data],
  );

  const [opacity, setOpacity] = useStateFromSource(
    watermark?.opacity,
    (value) => value,
  );
  const [safeTitleIndicatorVisible, setSafeTitleIndicatorVisible] =
    useState(false);

  const targetResForPreview = transcodeConfig.resolution;
  const paddingPct = round(
    100 * (targetResForPreview.heightPx / targetResForPreview.widthPx),
    2,
  );
  const aspectRatio = (
    targetResForPreview.widthPx / targetResForPreview.heightPx
  ).toFixed(2);
  const [safeVerticalPct, safeHorizontalPct] =
    aspectRatio === '1.33' ? [80, 80] : [90, 90];
  // Only special case safe title area for 4:3

  const isRight =
    watermark?.position === 'bottom-right' ||
    watermark?.position === 'top-right';
  const isBottom =
    watermark?.position === 'bottom-left' ||
    watermark?.position === 'bottom-right';
  const watermarkPath = watch('watermark.url');

  return (
    channel && (
      <Stack divider={<Divider />} gap={2}>
        <Box>
          <Typography sx={{ mb: 1 }} variant="h5">
            <Trans>Transcoding Settings</Trans>
          </Typography>
          <Typography variant="subtitle1">
            <Trans>
              Use these settings to override global ffmpeg settings for this
              channel.
            </Trans>
          </Typography>
          <Stack direction={{ sm: 'column', md: 'row' }} useFlexGap spacing={2}>
            <FormControl margin="normal">
              <InputLabel>{t`Channel Stream Mode`}</InputLabel>
              <Controller
                control={control}
                name="streamMode"
                render={({ field }) => (
                  <Select<ChannelStreamMode>
                    label={t`Channel Stream Mode`}
                    {...field}
                  >
                    {ChannelStreamModeOptions.map((opt) => (
                      <MenuItem key={opt.value} value={opt.value}>
                        {t(opt.label)}
                      </MenuItem>
                    ))}
                  </Select>
                )}
              />
              <FormHelperText>
                <Trans>
                  The streaming mode affects the type of underlying transcoding
                  process used to create the channel's video stream.
                  <br />
                  Learn more about Tunarr's stream modes{' '}
                  <Link
                    target="_blank"
                    href="https://tunarr.com/configure/channels/transcoding/#stream-mode"
                  >
                    here
                  </Link>
                  !
                </Trans>
              </FormHelperText>
            </FormControl>
            <FormControl margin="normal">
              <InputLabel>{t`Channel Transcode Config`}</InputLabel>
              <Controller
                control={control}
                name="transcodeConfigId"
                render={({ field }) => (
                  <Select<string>
                    label={t`Channel Transcode Config`}
                    {...field}
                  >
                    {transcodeConfigs.data.map((opt) => (
                      <MenuItem key={opt.id} value={opt.id}>
                        {opt.name}
                      </MenuItem>
                    ))}
                  </Select>
                )}
              />
              <FormHelperText>
                <Trans>
                  Choose the transcode configuration to use for this channel.
                  Configure transcode configurations on the{' '}
                  <RouterLink to="/profiles/transcode">
                    Transcode Configs page
                  </RouterLink>
                  .
                </Trans>
              </FormHelperText>
            </FormControl>
          </Stack>
          {!etvNextEnabledGlobally && (
            <FormControl margin="normal">
              <FormControlLabel
                label={t`Use ErsatzTV next Backend (Experimental)`}
                sx={{ width: 'auto' }}
                control={
                  <CheckboxFormController
                    control={control}
                    name="useEtvNext"
                    disabled={!EtvNextRoutableModes.includes(streamMode)}
                  />
                }
              />
              <FormHelperText>
                {EtvNextRoutableModes.includes(streamMode) ? (
                  <Trans>
                    Stream this channel through the experimental ErsatzTV next
                    backend instead of Tunarr's own pipeline. Use this to move
                    channels over one at a time. Turning on the global ErsatzTV
                    next feature flag enrolls every channel and replaces this
                    setting.
                  </Trans>
                ) : (
                  <Trans>
                    The ErsatzTV next backend does not serve this stream mode.
                    It supports HLS, HLS Direct v2 and MPEG-TS.
                  </Trans>
                )}
              </FormHelperText>
            </FormControl>
          )}
          {(etvNextEnabledGlobally || useEtvNext) && transcodeConfigId && (
            <EtvNextCompatibilityNotice
              configId={transcodeConfigId}
              channelOptedIn={useEtvNext}
            />
          )}
          {(() => {
            const selectedConfig = find(transcodeConfigs.data, {
              id: transcodeConfigId,
            });
            const routesThroughEtvNext =
              EtvNextRoutableModes.includes(streamMode) &&
              (etvNextEnabledGlobally || useEtvNext);
            if (
              !routesThroughEtvNext &&
              selectedConfig &&
              isEtvNextOnlyHardwareAccel(
                selectedConfig.hardwareAccelerationMode,
              )
            ) {
              return (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  <Trans>
                    The selected transcode config uses{' '}
                    <strong>{selectedConfig.hardwareAccelerationMode}</strong>{' '}
                    hardware acceleration, which is only supported by the
                    ErsatzTV next backend. This channel will fall back to
                    software transcoding unless it streams through ErsatzTV
                    next.
                  </Trans>
                </Alert>
              );
            }
            return null;
          })()}
        </Box>
        <Box>
          <Typography sx={{ mb: 1 }} variant="h5">
            <Trans>Audio &amp; Subtitles</Trans>
          </Typography>
          <Typography variant="subtitle1">
            <Trans>
              A stream selection profile chooses the audio and subtitle streams
              for programs on this channel. Filler lists and playlists can
              assign their own profile, which takes precedence.
            </Trans>
          </Typography>
          <Controller
            control={control}
            name="streamSelectionProfileId"
            render={({ field }) => (
              <StreamSelectionProfileSelect
                value={field.value ?? null}
                onChange={field.onChange}
              />
            )}
          />
        </Box>
        <Box>
          <Typography variant="h5">
            <Trans>Watermark</Trans>
          </Typography>
          <FormControl fullWidth>
            <FormControlLabel
              control={
                <CheckboxFormController
                  control={control}
                  name="watermark.enabled"
                  disabled={
                    streamMode === 'hls_direct' ||
                    streamMode === 'hls_direct_v2'
                  }
                />
              }
              label={t`Enable Watermark`}
            />
            <FormHelperText>
              <Trans>
                Renders a channel icon (also known as bug or Digital On-screen
                Graphic) on top of the channel's stream.
              </Trans>
            </FormHelperText>
          </FormControl>
          {watermark?.enabled &&
            streamMode !== 'hls_direct' &&
            streamMode !== 'hls_direct_v2' && (
              <>
                {transcodeConfig.disableChannelOverlay && (
                  <Alert severity="warning" sx={{ mt: 2 }}>
                    <Trans>
                      Watermarks are disabled in this channel's selected
                      transcode config (
                      <RouterLink
                        to="/profiles/transcode/$configId"
                        params={{ configId: transcodeConfig.id }}
                      >
                        {transcodeConfig.name}
                      </RouterLink>
                      ). Watermarks will not appear on stream until "Disable
                      Watermarks" is turned off in that config.
                    </Trans>
                  </Alert>
                )}
                <Stack
                  direction={{ xs: 'column', md: 'row' }}
                  mt={2}
                  gap={2}
                  useFlexGap
                >
                  <Stack sx={{ minWidth: '33%' }} spacing={2}>
                    <Box
                      sx={{
                        width: '100%',
                        padding: `0 0 ${paddingPct}%`,
                        position: 'relative',
                        backgroundColor: (theme) => theme.palette.grey[200],
                        borderColor: (theme) => theme.palette.grey[700],
                        borderStyle: 'solid',
                        borderWidth: 2,
                        overflow: 'hidden',
                      }}
                    >
                      <Box
                        component="img"
                        sx={{
                          position: 'absolute',
                          width:
                            watermark?.width && !watermark?.fixedSize
                              ? `${watermark.width}%`
                              : null,
                          opacity: opacity ? opacity / 100 : 1.0,
                          [isBottom ? 'bottom' : 'top']:
                            `${watermark?.verticalMargin}%`,
                          [isRight ? 'right' : 'left']:
                            `${watermark?.horizontalMargin}%`,
                        }}
                        src={
                          [watermarkPath, channel.icon.path].find(
                            isNonEmptyString,
                          ) ?? `${backendUri}/images/tunarr.png`
                        }
                      />
                      {safeTitleIndicatorVisible && (
                        <Box
                          sx={{
                            background: 'transparent',
                            border: '1px red dashed',
                            position: 'absolute',
                            height: `${safeVerticalPct}%`,
                            width: `${safeHorizontalPct}%`,
                            left: `${(100 - safeHorizontalPct) / 2}%`,
                            top: `${(100 - safeVerticalPct) / 2}%`,
                          }}
                        ></Box>
                      )}
                    </Box>
                    <FormControlLabel
                      control={
                        <Switch
                          checked={safeTitleIndicatorVisible}
                          onChange={(_, checked) =>
                            setSafeTitleIndicatorVisible(checked)
                          }
                        />
                      }
                      label={
                        <span>
                          <Trans>
                            Toggle{' '}
                            <Link
                              href="https://en.wikipedia.org/wiki/Safe_area_(television)#:~:text=The%20title%2Dsafe%20area%20or,screen%20location%20and%20display%20type."
                              target="_blank"
                            >
                              Safe Title Indicator
                            </Link>{' '}
                            lines in preview
                          </Trans>
                        </span>
                      }
                    />
                  </Stack>
                  <Grid
                    container
                    spacing={2}
                    sx={{ flexGrow: 1, height: 'fit-content' }}
                  >
                    <Grid size={{ xs: 12 }}>
                      <Controller
                        name="watermark.url"
                        control={control}
                        render={({ field }) => (
                          <ImageUploadInput
                            // TODO: This should be something like {channel.id}_fallback_picture.ext
                            fileRenamer={typedProperty('name')}
                            label={t`Watermark Image URL`}
                            onFormValueChange={(newPath) =>
                              field.onChange(newPath)
                            }
                            onUploadError={console.error}
                            FormControlProps={{ fullWidth: true }}
                            value={field.value ?? ''}
                          >
                            <FormHelperText>
                              <Trans>
                                Leave blank to use the channel's icon.
                              </Trans>
                            </FormHelperText>
                          </ImageUploadInput>
                        )}
                      />
                    </Grid>
                    <Grid size={{ xs: 12 }}>
                      <FormControl fullWidth margin="normal">
                        <InputLabel>{t`Position`}</InputLabel>
                        <Controller
                          name="watermark.position"
                          control={control}
                          render={({ field }) => (
                            <Select label={t`Position`} {...field}>
                              {map(watermarkPositionOptions, (opt) => (
                                <MenuItem key={opt.value} value={opt.value}>
                                  {t(opt.label)}
                                </MenuItem>
                              ))}
                            </Select>
                          )}
                        />
                      </FormControl>
                    </Grid>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <NumericFormControllerText
                        control={control}
                        name="watermark.width"
                        float
                        rules={{
                          min: 0, //{ value: 0, message: 'Width must be >= 0' },
                          max: 100,
                        }}
                        TextFieldProps={{ label: t`Width %`, fullWidth: true }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <NumericFormControllerText
                        control={control}
                        name="watermark.horizontalMargin"
                        float
                        rules={{ min: 0, max: 100 }}
                        TextFieldProps={{
                          label: t`Horizontal Margin %`,
                          fullWidth: true,
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <NumericFormControllerText
                        control={control}
                        name="watermark.verticalMargin"
                        float
                        rules={{ min: 0, max: 100 }}
                        TextFieldProps={{
                          label: t`Vertical Margin %`,
                          fullWidth: true,
                        }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12 }}>
                      <FormControl fullWidth>
                        <Typography gutterBottom>
                          <Trans>Opacity</Trans>
                        </Typography>
                        <Box sx={{ px: 2 }}>
                          <Slider
                            min={0}
                            max={100}
                            value={opacity}
                            marks={range(0, 100, 10).map((i) => ({ value: i }))}
                            valueLabelDisplay="auto"
                            sx={{ width: '100%' }}
                            onChange={(_, newValue) => setOpacity(newValue)}
                            onChangeCommitted={(_, newValue) =>
                              setValue('watermark.opacity', newValue, {
                                shouldDirty: true,
                              })
                            }
                            step={1}
                          />
                        </Box>
                      </FormControl>
                    </Grid>
                    <Grid size={{ xs: 12 }}>
                      <Divider />
                    </Grid>
                    <Grid size={{ xs: 12, lg: 6 }}>
                      <FormControl fullWidth>
                        <FormControlLabel
                          control={
                            <CheckboxFormController
                              control={control}
                              name="watermark.fixedSize"
                            />
                          }
                          label={t`Disable Image Scaling`}
                        />
                        <FormHelperText>
                          <Trans>
                            The image will be rendered at its actual size
                            without any scaling applied.
                          </Trans>
                        </FormHelperText>
                      </FormControl>
                    </Grid>
                    <Grid size={{ xs: 12, lg: 6 }}>
                      <FormControl fullWidth>
                        <FormControlLabel
                          control={
                            <CheckboxFormController
                              control={control}
                              name="watermark.animated"
                            />
                          }
                          label={t`Enable Animation`}
                        />
                        <FormHelperText>
                          <Trans>
                            Enable if the watermark is an animated GIF or PNG.
                            The watermark will loop according to the image's
                            configuration. If this option is enabled and the
                            image is not animated, there will be playback
                            errors.
                          </Trans>
                        </FormHelperText>
                      </FormControl>
                    </Grid>
                    <WatermarkTimingFields />
                  </Grid>
                </Stack>
              </>
            )}
        </Box>
      </Stack>
    )
  );
}
