import { RouterLink } from '@/components/base/RouterLink.tsx';
import { FileUploadInput } from '@/components/settings/FileUploadInput.tsx';
import { MonoText } from '@/components/ui/MonoText.tsx';
import {
  FieldRow,
  FormSection,
  type FormStatus,
  firstError,
} from '@/components/ui/patterns/Form';
import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Box,
  FormControlLabel,
  Link,
  MenuItem,
  Select,
  Slider,
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { isNonEmptyString } from '@tunarr/shared/util';
import type {
  ChannelStreamMode,
  TranscodeConfig,
  Watermark,
} from '@tunarr/types';
import { isEtvNextOnlyHardwareAccel } from '@tunarr/types/schemas';
import { find, range, round } from 'lodash-es';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  type ChannelFormApi,
  type ChannelFormTab,
  EtvNextRoutableModes,
  isNonNegativeFinite,
  isWatermarkPercent,
} from './channelForm.ts';
import { minutesToSeconds, secondsToMinutes } from './watermarkTimeLimit.ts';

const watermarkPositionOptions: readonly {
  value: Watermark['position'];
  label: MessageDescriptor;
}[] = [
  { value: 'bottom-right', label: msg`Bottom Right` },
  { value: 'bottom-left', label: msg`Bottom Left` },
  { value: 'top-right', label: msg`Top Right` },
  { value: 'top-left', label: msg`Top Left` },
];

const ChannelStreamModeOptions: readonly {
  value: ChannelStreamMode;
  label: MessageDescriptor;
}[] = [
  { value: 'hls', label: msg`HLS (recommended)` },
  { value: 'hls_slower', label: msg`HLS Alt` },
  { value: 'hls_direct_v2', label: msg`HLS Direct v2` },
  { value: 'hls_direct', label: msg`HLS Direct` },
  { value: 'mpegts', label: msg`MPEG-TS (legacy)` },
];

// Preserves partial decimal input like "1." while converting to the stored
// numeric value on every change. Re-seeds only when the stored value changes
// from outside (such as on form reset).
const DecimalField = ({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  toDisplay = (v: number) => v,
  fromInput = (raw: string) => (raw.trim() === '' ? NaN : Number(raw)),
}: {
  id?: string;
  value: number;
  onChange: (next: number) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  toDisplay?: (stored: number) => number;
  fromInput?: (raw: string) => number;
}) => {
  const { theme } = useThemeTokens();
  const [text, setText] = useState(() =>
    Number.isFinite(value) ? String(toDisplay(value)) : '',
  );
  const [syncedValue, setSyncedValue] = useState(value);
  if (!Object.is(value, syncedValue)) {
    setSyncedValue(value);
    setText(Number.isFinite(value) ? String(toDisplay(value)) : '');
  }

  return (
    <TextField
      id={id}
      fullWidth
      error={invalid}
      value={text}
      sx={{ '& input': { fontFamily: theme.typography.mono.fontFamily } }}
      slotProps={{
        htmlInput: {
          inputMode: 'decimal',
          'aria-describedby': describedBy,
          'aria-invalid': invalid,
        },
      }}
      onChange={(e) => {
        const next = fromInput(e.target.value);
        setText(e.target.value);
        setSyncedValue(next);
        onChange(next);
      }}
      onBlur={onBlur}
    />
  );
};

export type ChannelStreamingTabProps = {
  form: ChannelFormApi;
  status: FormStatus<ChannelFormTab>;
  isNew: boolean;
  backendUri: string;
  transcodeConfigs: readonly TranscodeConfig[];
  etvNextEnabledGlobally: boolean;
  onUploadImage: (file: File, filename: string) => Promise<string>;
  renderStreamSelectionProfile: (args: {
    value: string | null;
    onChange: (id: string | null) => void;
  }) => ReactNode;
  renderEtvNextNotice: (args: {
    configId: string;
    channelOptedIn: boolean;
  }) => ReactNode;
};

export const ChannelStreamingTab = ({
  form,
  status,
  isNew,
  backendUri,
  transcodeConfigs,
  etvNextEnabledGlobally,
  onUploadImage,
  renderStreamSelectionProfile,
  renderEtvNextNotice,
}: ChannelStreamingTabProps) => {
  const { t } = useLingui();
  const { dense } = useThemeTokens();
  const [safeTitleIndicatorVisible, setSafeTitleIndicatorVisible] =
    useState(false);

  const { watermark, transcodeConfigId, streamMode, useEtvNext, iconPath } =
    useStore(form.store, (s) => ({
      watermark: s.values.watermark,
      transcodeConfigId: s.values.transcodeConfigId,
      streamMode: s.values.streamMode,
      useEtvNext: s.values.useEtvNext,
      iconPath: s.values.icon.path,
    }));

  const selectedConfig = find(transcodeConfigs, { id: transcodeConfigId });
  const isDirectMode =
    streamMode === 'hls_direct' || streamMode === 'hls_direct_v2';
  const etvNextRoutable = EtvNextRoutableModes.includes(streamMode);
  const routesThroughEtvNext =
    etvNextRoutable && (etvNextEnabledGlobally || useEtvNext);
  const watermarkActive = watermark.enabled && !isDirectMode;

  const uploadWatermark = useCallback(
    (file: File) => onUploadImage(file, file.name),
    [onUploadImage],
  );

  const targetRes = selectedConfig?.resolution ?? {
    widthPx: 1920,
    heightPx: 1080,
  };
  const paddingPct = round(100 * (targetRes.heightPx / targetRes.widthPx), 2);
  const aspectRatio = (targetRes.widthPx / targetRes.heightPx).toFixed(2);
  const [safeVerticalPct, safeHorizontalPct] =
    aspectRatio === '1.33' ? [80, 80] : [90, 90];
  const isRight =
    watermark.position === 'bottom-right' || watermark.position === 'top-right';
  const isBottom =
    watermark.position === 'bottom-left' ||
    watermark.position === 'bottom-right';
  const fadePeriod = watermark.fadeConfig[0]?.periodMins ?? 0;
  const hasFadeConfig = watermark.fadeConfig[0] !== undefined;

  // Hiding the watermark fields (toggling watermark off or switching to a
  // direct stream mode) skips their validation. Remember the last valid value
  // for each numeric field and restore any invalid one when the fields hide so
  // NaN or out-of-range numbers cannot reach the save payload.
  const lastValidWatermarkRef = useRef({
    width: watermark.width,
    horizontalMargin: watermark.horizontalMargin,
    verticalMargin: watermark.verticalMargin,
    periodMins: fadePeriod,
    duration: watermark.duration,
  });
  const wasWatermarkActiveRef = useRef(watermarkActive);

  useEffect(() => {
    const last = lastValidWatermarkRef.current;
    if (watermarkActive) {
      if (isWatermarkPercent(watermark.width)) {
        last.width = watermark.width;
      }
      if (isWatermarkPercent(watermark.horizontalMargin)) {
        last.horizontalMargin = watermark.horizontalMargin;
      }
      if (isWatermarkPercent(watermark.verticalMargin)) {
        last.verticalMargin = watermark.verticalMargin;
      }
      if (isNonNegativeFinite(fadePeriod)) {
        last.periodMins = fadePeriod;
      }
      if (isNonNegativeFinite(watermark.duration)) {
        last.duration = watermark.duration;
      }
    } else if (wasWatermarkActiveRef.current) {
      if (
        !isWatermarkPercent(watermark.width) &&
        isWatermarkPercent(last.width)
      ) {
        form.setFieldValue('watermark.width', last.width);
      }
      if (
        !isWatermarkPercent(watermark.horizontalMargin) &&
        isWatermarkPercent(last.horizontalMargin)
      ) {
        form.setFieldValue('watermark.horizontalMargin', last.horizontalMargin);
      }
      if (
        !isWatermarkPercent(watermark.verticalMargin) &&
        isWatermarkPercent(last.verticalMargin)
      ) {
        form.setFieldValue('watermark.verticalMargin', last.verticalMargin);
      }
      if (
        hasFadeConfig &&
        !isNonNegativeFinite(fadePeriod) &&
        isNonNegativeFinite(last.periodMins)
      ) {
        form.setFieldValue(
          'watermark.fadeConfig[0].periodMins',
          last.periodMins,
        );
      }
      if (
        !isNonNegativeFinite(watermark.duration) &&
        isNonNegativeFinite(last.duration)
      ) {
        form.setFieldValue('watermark.duration', last.duration);
      }
    }
    wasWatermarkActiveRef.current = watermarkActive;
  }, [
    fadePeriod,
    form,
    hasFadeConfig,
    watermark.duration,
    watermark.horizontalMargin,
    watermark.verticalMargin,
    watermark.width,
    watermarkActive,
  ]);

  return (
    <>
      <FormSection
        title={<Trans>Transcoding</Trans>}
        description={
          <Trans>
            Override global FFmpeg behavior and choose the transcode config for
            this channel.
          </Trans>
        }
      >
        <form.Field name="streamMode">
          {(field) => (
            <FieldRow
              label={<Trans>Channel Stream Mode</Trans>}
              help={
                <Trans>
                  Affects the underlying transcoding process. Learn more{' '}
                  <Link
                    target="_blank"
                    href="https://tunarr.com/configure/channels/transcoding/#stream-mode"
                  >
                    in the docs
                  </Link>
                  .
                </Trans>
              }
              changed={!isNew && status.isChanged('streamMode')}
              labelFor={false}
            >
              {(ids) => (
                <Select<ChannelStreamMode>
                  labelId={ids.labelId}
                  fullWidth
                  value={field.state.value}
                  onChange={(e) =>
                    field.handleChange(e.target.value as ChannelStreamMode)
                  }
                >
                  {ChannelStreamModeOptions.map((opt) => (
                    <MenuItem key={opt.value} value={opt.value}>
                      {t(opt.label)}
                    </MenuItem>
                  ))}
                </Select>
              )}
            </FieldRow>
          )}
        </form.Field>

        <form.Field name="transcodeConfigId">
          {(field) => (
            <FieldRow
              label={<Trans>Channel Transcode Config</Trans>}
              help={
                <Trans>
                  Configure transcode profiles on the{' '}
                  <RouterLink to="/profiles/transcode">
                    Transcode Configs page
                  </RouterLink>
                  .
                </Trans>
              }
              changed={!isNew && status.isChanged('transcodeConfigId')}
              labelFor={false}
            >
              {(ids) => (
                <Select<string>
                  labelId={ids.labelId}
                  fullWidth
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                >
                  {transcodeConfigs.map((opt) => (
                    <MenuItem key={opt.id} value={opt.id}>
                      {opt.name}
                    </MenuItem>
                  ))}
                </Select>
              )}
            </FieldRow>
          )}
        </form.Field>

        {!etvNextEnabledGlobally && (
          <form.Field name="useEtvNext">
            {(field) => (
              <FieldRow
                label={<Trans>Use ErsatzTV next Backend (Experimental)</Trans>}
                help={
                  etvNextRoutable ? (
                    <Trans>
                      Stream this channel through the experimental ErsatzTV next
                      backend instead of Tunarr's own pipeline.
                    </Trans>
                  ) : (
                    <Trans>
                      ErsatzTV next does not serve this stream mode. It supports
                      HLS, HLS Direct v2, and MPEG-TS.
                    </Trans>
                  )
                }
                changed={!isNew && status.isChanged('useEtvNext')}
                width="inline"
              >
                {(ids) => (
                  <Switch
                    id={ids.controlId}
                    checked={field.state.value}
                    disabled={!etvNextRoutable}
                    onChange={(e) => field.handleChange(e.target.checked)}
                    slotProps={{ input: { 'aria-describedby': ids.helpId } }}
                  />
                )}
              </FieldRow>
            )}
          </form.Field>
        )}

        {(etvNextEnabledGlobally || useEtvNext) && transcodeConfigId && (
          <Box sx={{ px: `${dense ? 14 : 20}px`, py: 1.5 }}>
            {renderEtvNextNotice({
              configId: transcodeConfigId,
              channelOptedIn: useEtvNext,
            })}
          </Box>
        )}

        {!routesThroughEtvNext &&
          selectedConfig &&
          isEtvNextOnlyHardwareAccel(
            selectedConfig.hardwareAccelerationMode,
          ) && (
            <Box sx={{ px: `${dense ? 14 : 20}px`, py: 1.5 }}>
              <Alert severity="warning">
                <Trans>
                  The selected transcode config uses{' '}
                  <strong>{selectedConfig.hardwareAccelerationMode}</strong>{' '}
                  hardware acceleration, which is only supported by the ErsatzTV
                  next backend. This channel will fall back to software
                  transcoding unless it streams through ErsatzTV next.
                </Trans>
              </Alert>
            </Box>
          )}
      </FormSection>

      <FormSection
        title={<Trans>Audio &amp; Subtitles</Trans>}
        description={
          <Trans>
            Choose a stream selection profile for programs on this channel.
            Filler lists and playlists can assign their own profile, which takes
            precedence.
          </Trans>
        }
      >
        <form.Field name="streamSelectionProfileId">
          {(field) => (
            <FieldRow
              label={<Trans>Stream Selection Profile</Trans>}
              changed={!isNew && status.isChanged('streamSelectionProfileId')}
              labelFor={false}
            >
              {renderStreamSelectionProfile({
                value: field.state.value ?? null,
                onChange: (id) => field.handleChange(id),
              })}
            </FieldRow>
          )}
        </form.Field>
      </FormSection>

      <FormSection title={<Trans>Watermark</Trans>}>
        <form.Field name="watermark.enabled">
          {(field) => (
            <FieldRow
              label={<Trans>Enable Watermark</Trans>}
              help={
                isDirectMode ? (
                  <Trans>
                    Watermarks are unavailable in HLS Direct and HLS Direct v2
                    modes.
                  </Trans>
                ) : (
                  <Trans>
                    Renders a channel icon (bug) on top of the channel's stream.
                  </Trans>
                )
              }
              changed={!isNew && status.isChanged('watermark.enabled')}
              width="inline"
            >
              {(ids) => (
                <Switch
                  id={ids.controlId}
                  checked={field.state.value}
                  disabled={isDirectMode}
                  onChange={(e) => field.handleChange(e.target.checked)}
                  slotProps={{ input: { 'aria-describedby': ids.helpId } }}
                />
              )}
            </FieldRow>
          )}
        </form.Field>

        {watermarkActive && (
          <>
            {selectedConfig?.disableChannelOverlay && (
              <Box sx={{ px: `${dense ? 14 : 20}px`, py: 1.5 }}>
                <Alert severity="warning">
                  <Trans>
                    Watermarks are disabled in this channel's selected transcode
                    config (
                    <RouterLink
                      to="/profiles/transcode/$configId"
                      params={{ configId: selectedConfig.id }}
                    >
                      {selectedConfig.name}
                    </RouterLink>
                    ). Watermarks will not appear on stream until "Disable
                    Watermarks" is turned off in that config.
                  </Trans>
                </Alert>
              </Box>
            )}

            <Box
              sx={{
                px: `${dense ? 14 : 20}px`,
                py: `${dense ? 12 : 16}px`,
                borderBottom: 1,
                borderColor: 'divider',
              }}
            >
              <Stack spacing={1.5} sx={{ maxWidth: 420 }}>
                <Box
                  sx={{
                    width: '100%',
                    padding: `0 0 ${paddingPct}%`,
                    position: 'relative',
                    backgroundColor: 'grey.200',
                    borderColor: 'grey.700',
                    borderStyle: 'solid',
                    borderWidth: 2,
                    overflow: 'hidden',
                    borderRadius: 1,
                  }}
                >
                  <Box
                    component="img"
                    alt=""
                    sx={{
                      position: 'absolute',
                      width:
                        watermark.width && !watermark.fixedSize
                          ? `${watermark.width}%`
                          : undefined,
                      opacity: watermark.opacity / 100,
                      [isBottom ? 'bottom' : 'top']:
                        `${watermark.verticalMargin}%`,
                      [isRight ? 'right' : 'left']:
                        `${watermark.horizontalMargin}%`,
                    }}
                    src={
                      [watermark.url, iconPath].find(isNonEmptyString) ??
                      `${backendUri}/images/tunarr.png`
                    }
                  />
                  {safeTitleIndicatorVisible && (
                    <Box
                      sx={{
                        background: 'transparent',
                        border: '1px dashed',
                        borderColor: 'error.main',
                        position: 'absolute',
                        height: `${safeVerticalPct}%`,
                        width: `${safeHorizontalPct}%`,
                        left: `${(100 - safeHorizontalPct) / 2}%`,
                        top: `${(100 - safeVerticalPct) / 2}%`,
                      }}
                    />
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
                    <Trans>
                      Show{' '}
                      <Link
                        href="https://en.wikipedia.org/wiki/Safe_area_(television)#:~:text=The%20title%2Dsafe%20area%20or,screen%20location%20and%20display%20type."
                        target="_blank"
                      >
                        Safe Title Indicator
                      </Link>{' '}
                      lines
                    </Trans>
                  }
                />
              </Stack>
            </Box>

            <form.Field name="watermark.url">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Watermark Image URL</Trans>}
                  help={<Trans>Leave blank to use the channel's icon.</Trans>}
                  changed={!isNew && status.isChanged('watermark.url')}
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
                      accept="image/*"
                      upload={uploadWatermark}
                      label={t`Watermark Image URL`}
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

            <form.Field name="watermark.position">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Position</Trans>}
                  changed={!isNew && status.isChanged('watermark.position')}
                  labelFor={false}
                >
                  {(ids) => (
                    <Select<Watermark['position']>
                      labelId={ids.labelId}
                      fullWidth
                      value={field.state.value}
                      onChange={(e) =>
                        field.handleChange(
                          e.target.value as Watermark['position'],
                        )
                      }
                    >
                      {watermarkPositionOptions.map((opt) => (
                        <MenuItem key={opt.value} value={opt.value}>
                          {t(opt.label)}
                        </MenuItem>
                      ))}
                    </Select>
                  )}
                </FieldRow>
              )}
            </form.Field>

            <form.Field name="watermark.width">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    indent
                    label={<Trans>Width %</Trans>}
                    changed={!isNew && status.isChanged('watermark.width')}
                    error={error}
                  >
                    {(ids) => (
                      <DecimalField
                        id={ids.controlId}
                        value={field.state.value}
                        onChange={field.handleChange}
                        onBlur={field.handleBlur}
                        invalid={!!error}
                        describedBy={error ? ids.errorId : undefined}
                      />
                    )}
                  </FieldRow>
                );
              }}
            </form.Field>

            <form.Field name="watermark.horizontalMargin">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    indent
                    label={<Trans>Horizontal Margin %</Trans>}
                    changed={
                      !isNew && status.isChanged('watermark.horizontalMargin')
                    }
                    error={error}
                  >
                    {(ids) => (
                      <DecimalField
                        id={ids.controlId}
                        value={field.state.value}
                        onChange={field.handleChange}
                        onBlur={field.handleBlur}
                        invalid={!!error}
                        describedBy={error ? ids.errorId : undefined}
                      />
                    )}
                  </FieldRow>
                );
              }}
            </form.Field>

            <form.Field name="watermark.verticalMargin">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    indent
                    label={<Trans>Vertical Margin %</Trans>}
                    changed={
                      !isNew && status.isChanged('watermark.verticalMargin')
                    }
                    error={error}
                  >
                    {(ids) => (
                      <DecimalField
                        id={ids.controlId}
                        value={field.state.value}
                        onChange={field.handleChange}
                        onBlur={field.handleBlur}
                        invalid={!!error}
                        describedBy={error ? ids.errorId : undefined}
                      />
                    )}
                  </FieldRow>
                );
              }}
            </form.Field>

            <form.Field name="watermark.opacity">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Opacity</Trans>}
                  changed={!isNew && status.isChanged('watermark.opacity')}
                  labelFor={false}
                >
                  {(ids) => (
                    <Stack direction="row" spacing={2} alignItems="center">
                      <Slider
                        aria-labelledby={ids.labelId}
                        min={0}
                        max={100}
                        step={1}
                        marks={range(0, 100, 10).map((i) => ({ value: i }))}
                        valueLabelDisplay="auto"
                        value={field.state.value}
                        onChange={(_, v) =>
                          field.handleChange(
                            typeof v === 'number' ? v : (v[0] ?? 0),
                          )
                        }
                      />
                      <MonoText sx={{ minWidth: 42, textAlign: 'right' }}>
                        {field.state.value}%
                      </MonoText>
                    </Stack>
                  )}
                </FieldRow>
              )}
            </form.Field>

            <form.Field name="watermark.fixedSize">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Disable Image Scaling</Trans>}
                  help={
                    <Trans>
                      Renders the image at its actual size without scaling.
                    </Trans>
                  }
                  changed={!isNew && status.isChanged('watermark.fixedSize')}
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

            <form.Field name="watermark.animated">
              {(field) => (
                <FieldRow
                  indent
                  label={<Trans>Enable Animation</Trans>}
                  help={
                    <Trans>
                      Enable only for animated GIF or PNG watermarks. Enabling
                      this for a static image causes playback errors.
                    </Trans>
                  }
                  changed={!isNew && status.isChanged('watermark.animated')}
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
          </>
        )}
      </FormSection>

      {watermarkActive && (
        <>
          <FormSection
            title={<Trans>Fade In and Out</Trans>}
            description={
              <Trans>
                Repeatedly fades the watermark in and out while a program plays.
              </Trans>
            }
          >
            <form.Field name="watermark.fadeConfig[0].periodMins">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    label={<Trans>Fade Period (mins)</Trans>}
                    help={
                      <Trans>
                        The watermark fades in, stays for this many minutes,
                        then hides for the same length. Set to 0 to keep it on
                        screen without fading.
                      </Trans>
                    }
                    changed={!isNew && status.isChanged('watermark.fadeConfig')}
                    error={error}
                  >
                    {(ids) => (
                      <DecimalField
                        id={ids.controlId}
                        value={field.state.value ?? 0}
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

            {fadePeriod > 0 && (
              <form.Field name="watermark.fadeConfig[0].leadingEdge">
                {(field) => (
                  <FieldRow
                    indent
                    label={<Trans>Display Watermark on Leading Edge</Trans>}
                    help={
                      <Trans>
                        When enabled, intermittent watermarks fade in
                        immediately when a stream starts. Otherwise the first
                        fade-in occurs after a full period.
                      </Trans>
                    }
                    changed={!isNew && status.isChanged('watermark.fadeConfig')}
                    width="inline"
                  >
                    {(ids) => (
                      <Switch
                        id={ids.controlId}
                        checked={field.state.value ?? false}
                        onChange={(e) => field.handleChange(e.target.checked)}
                      />
                    )}
                  </FieldRow>
                )}
              </form.Field>
            )}
          </FormSection>

          <FormSection
            title={<Trans>Time Limit</Trans>}
            description={
              <Trans>
                Hides the watermark for the rest of each program once the limit
                is reached. This overrides the fade settings above.
              </Trans>
            }
          >
            <form.Field name="watermark.duration">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <FieldRow
                    label={<Trans>Hide Watermark After (minutes)</Trans>}
                    help={
                      <Trans>
                        Counted from the start of each program (or where the
                        stream starts). Set to 0 for no limit.
                      </Trans>
                    }
                    changed={!isNew && status.isChanged('watermark.duration')}
                    error={error}
                  >
                    {(ids) => (
                      <DecimalField
                        id={ids.controlId}
                        value={field.state.value}
                        toDisplay={secondsToMinutes}
                        fromInput={minutesToSeconds}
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
          </FormSection>
        </>
      )}
    </>
  );
};
