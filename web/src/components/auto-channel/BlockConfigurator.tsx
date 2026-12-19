import { i18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import Add from '@mui/icons-material/Add';
import Close from '@mui/icons-material/Close';
import {
  Box,
  Button,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type React from 'react';
import { useCallback, useMemo } from 'react';
import { useDayjs } from '../../hooks/useDayjs.ts';
import {
  duplicateStartTimeRoles,
  formatBlockStartTime,
  nextFreeStartTime,
  type TimeBlock,
} from './blockTimes.ts';

export type { TimeBlock } from './blockTimes.ts';

type Props = {
  blocks: TimeBlock[];
  onBlocksChange: (blocks: TimeBlock[]) => void;
  min: number;
  max: number;
  renderRoleContent: (block: TimeBlock, index: number) => React.ReactNode;
};

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

/** The display name of a new time block, in the current language. */
function blockLabel(num: number): string {
  return i18n._(msg`Block ${num}`);
}

function nextBlockId(blocks: TimeBlock[]): string {
  let maxNum = 0;
  for (const block of blocks) {
    const match = block.role.match(/^block_(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) {
        maxNum = num;
      }
    }
  }
  return `block_${maxNum + 1}`;
}

export function BlockConfigurator({
  blocks,
  onBlocksChange,
  min,
  max,
  renderRoleContent,
}: Props) {
  const { t } = useLingui();
  const removeLabel = (label: string) => t`Remove ${label}`;
  const locale = useDayjs()().locale();
  const canRemove = blocks.length > min;
  const canAdd = blocks.length < max;

  const duplicates = useMemo(() => duplicateStartTimeRoles(blocks), [blocks]);

  const sortedBlocks = useMemo(() => {
    const indexed = blocks.map((block, originalIndex) => ({
      block,
      originalIndex,
    }));
    indexed.sort((a, b) => a.block.startTime - b.block.startTime);
    return indexed;
  }, [blocks]);

  const handleTimeChange = useCallback(
    (index: number, hours: number, minutes: number) => {
      const clampedHours = Math.max(0, Math.min(23, hours));
      const clampedMinutes = Math.max(0, Math.min(59, minutes));
      const newStartTime =
        clampedHours * MS_PER_HOUR + clampedMinutes * MS_PER_MINUTE;
      const updated = blocks.map((b, i) =>
        i === index ? { ...b, startTime: newStartTime } : b,
      );
      onBlocksChange(updated);
    },
    [blocks, onBlocksChange],
  );

  const handleRemove = useCallback(
    (index: number) => {
      if (!canRemove) return;
      const updated = blocks.filter((_, i) => i !== index);
      onBlocksChange(updated);
    },
    [blocks, canRemove, onBlocksChange],
  );

  const handleAdd = useCallback(() => {
    if (!canAdd) return;
    const role = nextBlockId(blocks);
    const num = role.replace('block_', '');
    const newBlock: TimeBlock = {
      role,
      label: blockLabel(Number(num)),
      startTime: nextFreeStartTime(blocks),
    };
    onBlocksChange([...blocks, newBlock]);
  }, [blocks, canAdd, onBlocksChange]);

  return (
    <Stack spacing={2}>
      {sortedBlocks.map(({ block, originalIndex }) => {
        const hours = Math.floor(block.startTime / MS_PER_HOUR);
        const minutes = Math.floor(
          (block.startTime % MS_PER_HOUR) / MS_PER_MINUTE,
        );
        const isDuplicate = duplicates.has(block.role);

        return (
          <Paper key={block.role} variant="outlined" sx={{ p: 2 }}>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              sx={{ mb: 1.5 }}
            >
              <Typography variant="subtitle1" fontWeight="medium">
                {block.label}
              </Typography>

              <Stack direction="row" spacing={1} alignItems="center">
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ flexShrink: 0 }}
                >
                  <Trans>Time:</Trans>
                </Typography>
                <TextField
                  type="number"
                  size="small"
                  label={t({ message: 'Hour', context: 'block start time' })}
                  value={hours}
                  error={isDuplicate}
                  onChange={(e) =>
                    handleTimeChange(
                      originalIndex,
                      parseInt(e.target.value, 10) || 0,
                      minutes,
                    )
                  }
                  slotProps={{
                    htmlInput: { min: 0, max: 23 },
                  }}
                  sx={{ width: 80 }}
                />
                <TextField
                  type="number"
                  size="small"
                  label={t({ message: 'Min', context: 'block start time' })}
                  value={minutes}
                  error={isDuplicate}
                  onChange={(e) =>
                    handleTimeChange(
                      originalIndex,
                      hours,
                      parseInt(e.target.value, 10) || 0,
                    )
                  }
                  slotProps={{
                    htmlInput: { min: 0, max: 59 },
                  }}
                  sx={{ width: 80 }}
                />
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ flexShrink: 0, minWidth: 72 }}
                >
                  {formatBlockStartTime(block.startTime, locale)}
                </Typography>

                <IconButton
                  size="small"
                  onClick={() => handleRemove(originalIndex)}
                  disabled={!canRemove}
                  aria-label={removeLabel(block.label)}
                >
                  <Close fontSize="small" />
                </IconButton>
              </Stack>
            </Stack>

            {isDuplicate && (
              <Typography variant="body2" color="error" sx={{ mb: 1.5 }}>
                <Trans>
                  Another block starts at this time. Pick a different time.
                </Trans>
              </Typography>
            )}

            <Box>{renderRoleContent(block, originalIndex)}</Box>
          </Paper>
        );
      })}

      <Button
        startIcon={<Add />}
        onClick={handleAdd}
        disabled={!canAdd}
        variant="outlined"
        size="small"
        sx={{ alignSelf: 'flex-start' }}
      >
        <Trans>Add Block</Trans>
      </Button>
    </Stack>
  );
}
