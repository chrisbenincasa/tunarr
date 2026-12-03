import { getApiSystemFeatureFlagsOptions } from '@/generated/@tanstack/react-query.gen.ts';
import { betterHumanize } from '@/helpers/dayjs.ts';
import { useRemotePrograms } from '@/hooks/useRemotePrograms.ts';
import {
  addSelectedMedia,
  removeSelectedMedia,
} from '@/store/programmingSelector/actions.ts';
import { useSelectedMedia } from '@/store/programmingSelector/selectors.ts';
import { Trans } from '@lingui/react/macro';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  Stack,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { RemoteProgram } from '@tunarr/types';
import dayjs from 'dayjs';
import { RouterLink } from '../base/RouterLink.tsx';
import SelectedProgrammingActions from '../channel_config/SelectedProgrammingActions.tsx';

type Props = {
  toggleOrSetSelectedProgramsDrawer: (open: boolean) => void;
};

export function RemoteProgramSelector({
  toggleOrSetSelectedProgramsDrawer,
}: Props) {
  const { data, isPending } = useRemotePrograms(1, 200);
  const { data: featureFlags } = useQuery(getApiSystemFeatureFlagsOptions());
  const selectedMedia = useSelectedMedia();

  const etvNextEnabled = featureFlags?.flags.ersatzTvNextEnabled ?? true;
  const selectedIds = new Set(
    (selectedMedia ?? [])
      .filter((m) => m.type === 'remote_stream')
      .map((m) => m.id),
  );

  const handleToggle = (program: RemoteProgram) => {
    if (selectedIds.has(program.id)) {
      removeSelectedMedia([
        {
          type: 'remote_stream',
          id: program.id,
          program,
        },
      ]);
    } else {
      addSelectedMedia({
        type: 'remote_stream',
        id: program.id,
        program,
      });
    }
  };

  const items = data?.result ?? [];

  return (
    <Box sx={{ mt: 2 }}>
      {!etvNextEnabled && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Trans>
            Remote streams require the ErsatzTV next streaming backend. Enable{' '}
            <code>ersatzTvNextEnabled</code> in{' '}
            <RouterLink to="/settings/features">Feature Flags</RouterLink> or
            remote stream items will play an error screen.
          </Trans>
        </Alert>
      )}

      <SelectedProgrammingActions
        toggleOrSetSelectedProgramsDrawer={toggleOrSetSelectedProgramsDrawer}
      />

      {isPending && <LinearProgress sx={{ my: 2 }} />}

      {!isPending && items.length === 0 && (
        <Alert severity="info" sx={{ mt: 2 }}>
          <Trans>
            No remote streams configured yet. Create one on the{' '}
            <RouterLink to="/library/remote-sources">Remote Streams</RouterLink>{' '}
            page.
          </Trans>
        </Alert>
      )}

      <List dense>
        {items.map((program) => {
          const isSelected = selectedIds.has(program.id);
          return (
            <ListItem
              key={program.id}
              divider
              secondaryAction={
                <Button
                  size="small"
                  variant={isSelected ? 'outlined' : 'contained'}
                  onClick={() => handleToggle(program)}
                >
                  {isSelected ? <Trans>Remove</Trans> : <Trans>Add</Trans>}
                </Button>
              }
            >
              <ListItemText
                primary={
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography variant="body2" fontWeight={500}>
                      {program.title}
                    </Typography>
                    <Chip label={program.provider} size="small" />
                    <Chip
                      label={program.durationBehavior}
                      size="small"
                      variant="outlined"
                    />
                  </Stack>
                }
                secondary={`${betterHumanize(dayjs.duration(program.durationMs))} · ${program.streamUrl}`}
              />
            </ListItem>
          );
        })}
      </List>
    </Box>
  );
}
