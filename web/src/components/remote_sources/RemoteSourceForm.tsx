import {
  postApiRemoteProgramsByIdProbeMutation,
  postApiRemoteProgramsValidateUrlMutation,
} from '@/generated/@tanstack/react-query.gen.ts';
import { useRemoteStreamToolsStatus } from '@/hooks/useRemotePrograms.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import {
  Alert,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Stack,
  TextField,
  Tooltip,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import type {
  CreateRemoteProgramRequest,
  RemoteDurationBehavior,
  RemoteProgram,
  RemoteStreamProvider,
  UpdateRemoteProgramRequest,
} from '@tunarr/types';
import { useState, type FormEvent } from 'react';
import {
  DEFAULT_LIVE_DURATION_MINS,
  STREAMLINK_QUALITY_OPTIONS,
  allowedDurationBehaviorsForProvider,
  coerceDurationBehaviorForProvider,
  defaultQualityPreferenceForProvider,
  durationMsToSeconds,
  secondsToDurationMs,
} from './remoteSourceFormHelpers.ts';

type Props =
  | {
      initial?: undefined;
      submitting?: boolean;
      errorMessage?: string;
      onSubmit: (values: CreateRemoteProgramRequest) => void;
      onCancel: () => void;
    }
  | {
      initial: RemoteProgram;
      submitting?: boolean;
      errorMessage?: string;
      onSubmit: (values: UpdateRemoteProgramRequest) => void;
      onCancel: () => void;
    };

export function RemoteSourceForm(props: Props) {
  const { initial, submitting, errorMessage, onCancel } = props;
  const { t } = useLingui();
  const { data: toolsStatus } = useRemoteStreamToolsStatus();

  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [thumbnailUrl, setThumbnailUrl] = useState(initial?.thumbnailUrl ?? '');
  const [streamUrl, setStreamUrl] = useState(initial?.streamUrl ?? '');
  const [provider, setProvider] = useState<RemoteStreamProvider>(
    initial?.provider ?? 'raw',
  );
  const [durationBehavior, setDurationBehavior] =
    useState<RemoteDurationBehavior>(initial?.durationBehavior ?? 'finite');
  const [durationSeconds, setDurationSeconds] = useState<number>(
    initial
      ? durationMsToSeconds(initial.durationMs)
      : DEFAULT_LIVE_DURATION_MINS * 60,
  );
  const [exactDurationMs, setExactDurationMs] = useState<number | null>(
    initial?.durationMs ?? null,
  );
  const [qualityPreference, setQualityPreference] = useState<string>(
    initial?.qualityPreference ?? defaultQualityPreferenceForProvider(provider),
  );
  const [validationState, setValidationState] = useState<{
    valid: boolean;
    message: string;
  } | null>(null);
  const [probeMessage, setProbeMessage] = useState<string | null>(null);

  const validateMutation = useMutation({
    ...postApiRemoteProgramsValidateUrlMutation(),
    onSuccess: (res) => {
      setValidationState({
        valid: res.valid,
        message: res.valid
          ? t`URL looks valid and reachable.`
          : (res.error ?? t`URL validation failed.`),
      });
    },
    onError: (err) => {
      setValidationState({
        valid: false,
        message: err instanceof Error ? err.message : t`Validation failed`,
      });
    },
  });

  const probeMutation = useMutation({
    ...postApiRemoteProgramsByIdProbeMutation(),
    onSuccess: (res) => {
      if (res.durationMs && durationBehavior === 'finite') {
        setDurationSeconds(durationMsToSeconds(res.durationMs));
        setExactDurationMs(res.durationMs);
      }
      if (res.title && !title) {
        setTitle(res.title);
      }
      if (res.description && !description) {
        setDescription(res.description);
      }
      if (res.thumbnailUrl && !thumbnailUrl) {
        setThumbnailUrl(res.thumbnailUrl);
      }
      const parts = [
        res.videoCodec ? `video=${res.videoCodec}` : null,
        res.width && res.height ? `${res.width}x${res.height}` : null,
        res.pixFmt ? `pix_fmt=${res.pixFmt}` : null,
        res.audioCodec ? `audio=${res.audioCodec}` : null,
      ].filter(Boolean);
      setProbeMessage(
        parts.length > 0
          ? t`Probe succeeded: ${parts.join(', ')}`
          : t`Probe succeeded.`,
      );
    },
    onError: (err) => {
      setProbeMessage(
        err instanceof Error ? err.message : t`Failed to probe stream`,
      );
    },
  });

  const ytDlpAvailable = toolsStatus?.ytDlp.available ?? true;
  const streamlinkAvailable = toolsStatus?.streamlink.available ?? true;
  const allowedBehaviors = allowedDurationBehaviorsForProvider(provider);

  const handleProviderChange = (next: RemoteStreamProvider) => {
    setProvider(next);
    setDurationBehavior((prev) =>
      coerceDurationBehaviorForProvider(next, prev),
    );
    setQualityPreference(defaultQualityPreferenceForProvider(next));
    setValidationState(null);
  };

  const probeInputsDirty =
    !!initial &&
    (streamUrl.trim() !== initial.streamUrl ||
      provider !== initial.provider ||
      (qualityPreference.trim() || '') !== (initial.qualityPreference ?? ''));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const durationMs =
      exactDurationMs !== null &&
      durationSeconds === durationMsToSeconds(exactDurationMs)
        ? exactDurationMs
        : secondsToDurationMs(durationSeconds);
    if (durationMs <= 0) {
      return;
    }

    if (props.initial) {
      props.onSubmit({
        title: title.trim(),
        description: description.trim() || null,
        thumbnailUrl: thumbnailUrl.trim() || null,
        streamUrl: streamUrl.trim(),
        provider,
        durationBehavior,
        durationMs,
        qualityPreference: qualityPreference.trim() || null,
      });
    } else {
      props.onSubmit({
        title: title.trim(),
        description: description.trim() || undefined,
        thumbnailUrl: thumbnailUrl.trim() || undefined,
        streamUrl: streamUrl.trim(),
        provider,
        durationBehavior,
        durationMs,
        qualityPreference: qualityPreference.trim() || undefined,
      });
    }
  };

  return (
    <Box component="form" onSubmit={handleSubmit} sx={{ maxWidth: 720 }}>
      <Stack spacing={2.5}>
        {errorMessage && <Alert severity="error">{errorMessage}</Alert>}

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField
            label={t`Stream URL`}
            value={streamUrl}
            onChange={(e) => {
              setStreamUrl(e.target.value);
              setValidationState(null);
            }}
            required
            fullWidth
            placeholder="https://..."
          />
          <Button
            variant="outlined"
            disabled={!streamUrl.trim() || validateMutation.isPending}
            onClick={() =>
              validateMutation.mutate({
                body: { streamUrl: streamUrl.trim(), provider },
              })
            }
            sx={{ whiteSpace: 'nowrap' }}
          >
            <Trans>Validate URL</Trans>
          </Button>
        </Stack>

        {validationState && (
          <Alert severity={validationState.valid ? 'success' : 'error'}>
            {validationState.message}
          </Alert>
        )}

        <FormControl fullWidth>
          <InputLabel>{t`Provider`}</InputLabel>
          <Select
            label={t`Provider`}
            value={provider}
            onChange={(e) =>
              handleProviderChange(e.target.value as RemoteStreamProvider)
            }
          >
            <MenuItem value="raw">
              <Trans>Raw (HTTP / HLS / DASH / RTSP)</Trans>
            </MenuItem>
            <MenuItem value="yt-dlp" disabled={!ytDlpAvailable}>
              {ytDlpAvailable
                ? t`yt-dlp (Finite VODs, e.g. YouTube)`
                : t`yt-dlp (Not installed on server)`}
            </MenuItem>
            <MenuItem value="streamlink" disabled={!streamlinkAvailable}>
              {streamlinkAvailable
                ? t`Streamlink (Live streams, e.g. Twitch / YouTube Live)`
                : t`Streamlink (Not installed on server)`}
            </MenuItem>
          </Select>
          <FormHelperText>
            <Trans>
              Remote streams require the ErsatzTV next streaming backend.
            </Trans>
          </FormHelperText>
        </FormControl>

        <FormControl>
          <FormLabel>{t`Duration Behavior`}</FormLabel>
          <RadioGroup
            row
            value={durationBehavior}
            onChange={(e) =>
              setDurationBehavior(e.target.value as RemoteDurationBehavior)
            }
          >
            <FormControlLabel
              value="finite"
              control={<Radio />}
              label={t`Finite (known duration)`}
              disabled={!allowedBehaviors.includes('finite')}
            />
            <FormControlLabel
              value="live"
              control={<Radio />}
              label={t`Live (indefinite stream)`}
              disabled={!allowedBehaviors.includes('live')}
            />
          </RadioGroup>
        </FormControl>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField
            label={
              durationBehavior === 'live'
                ? t`Scheduled play duration (seconds)`
                : t`Duration (seconds)`
            }
            type="number"
            value={durationSeconds}
            onChange={(e) => {
              setDurationSeconds(Number(e.target.value));
              setExactDurationMs(null);
            }}
            required
            fullWidth
            slotProps={{ htmlInput: { min: 1 } }}
            helperText={
              durationBehavior === 'live'
                ? t`How long this live stream plays in a channel slot (e.g. 1800 for 30 minutes).`
                : t`Total duration of the video in seconds.`
            }
          />
          {initial && (
            <Tooltip
              title={
                probeInputsDirty
                  ? t`Save changes before probing the updated stream settings.`
                  : ''
              }
            >
              <span>
                <Button
                  variant="outlined"
                  disabled={probeMutation.isPending || probeInputsDirty}
                  onClick={() =>
                    probeMutation.mutate({
                      path: { id: initial.id },
                    })
                  }
                  sx={{ whiteSpace: 'nowrap', alignSelf: 'flex-start', mt: 1 }}
                >
                  <Trans>Probe Stream</Trans>
                </Button>
              </span>
            </Tooltip>
          )}
        </Stack>

        {probeMessage && <Alert severity="info">{probeMessage}</Alert>}

        <TextField
          label={t`Title`}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          fullWidth
        />

        <TextField
          label={t`Description`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          multiline
          minRows={2}
          fullWidth
        />

        <TextField
          label={t`Thumbnail URL`}
          value={thumbnailUrl}
          onChange={(e) => setThumbnailUrl(e.target.value)}
          fullWidth
          placeholder="https://..."
        />

        {provider === 'streamlink' && (
          <FormControl fullWidth>
            <InputLabel>{t`Quality Preference`}</InputLabel>
            <Select
              label={t`Quality Preference`}
              value={qualityPreference || 'best'}
              onChange={(e) => setQualityPreference(e.target.value)}
            >
              {STREAMLINK_QUALITY_OPTIONS.map((q) => (
                <MenuItem key={q} value={q}>
                  {q}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        {provider === 'yt-dlp' && (
          <TextField
            label={t`yt-dlp Format Selector`}
            value={qualityPreference}
            onChange={(e) => setQualityPreference(e.target.value)}
            fullWidth
            helperText={t`Passed to yt-dlp -f. Defaults to bv*[height<=1080]+ba/b.`}
          />
        )}

        <Stack direction="row" spacing={1.5} justifyContent="flex-end">
          <Button variant="outlined" onClick={onCancel}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            variant="contained"
            disabled={
              submitting ||
              !title.trim() ||
              !streamUrl.trim() ||
              durationSeconds <= 0
            }
          >
            {initial ? <Trans>Save Changes</Trans> : <Trans>Create</Trans>}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
