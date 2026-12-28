import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Add, Check, Delete, Edit } from '@mui/icons-material';
import {
  Box,
  Button,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Segmented } from '../../ui/Segmented.tsx';
import { ConditionClauseEditor } from './ConditionClauseEditor.tsx';
import { describeConditionClause } from './describeClause.ts';
import type {
  ConditionEntry,
  ConditionGroup,
  ConditionOperator,
} from './types.ts';
import {
  createDefaultClause,
  createDefaultGroup,
  isConditionGroup,
} from './types.ts';

interface Props {
  group: ConditionGroup;
  onChange: (group: ConditionGroup) => void;
  depth?: number;
}

// Total number of leaf clauses across the entire tree
function countLeaves(group: ConditionGroup): number {
  let count = 0;
  for (const entry of group.conditions) {
    if (isConditionGroup(entry)) {
      count += countLeaves(entry);
    } else {
      count++;
    }
  }
  return count;
}

const BORDER_COLORS = [
  'primary.main',
  'secondary.main',
  'warning.main',
  'info.main',
] as const;

export function ConditionGroupEditor({ group, onChange, depth = 0 }: Props) {
  const { theme, tokens } = useThemeTokens();
  const borderColor = BORDER_COLORS[depth % BORDER_COLORS.length];
  const totalLeaves = countLeaves(group);
  // "Read, then edit": only one condition opens its dropdowns at a time.
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const handleOperatorChange = (newOp: ConditionOperator) => {
    onChange({ ...group, operator: newOp });
  };

  const updateEntry = (index: number, entry: ConditionEntry) => {
    const next = [...group.conditions];
    next[index] = entry;
    onChange({ ...group, conditions: next });
  };

  const removeEntry = (index: number) => {
    const next = group.conditions.filter((_, i) => i !== index);
    onChange({ ...group, conditions: next });
    setEditingIndex((prev) => {
      if (prev === null) {
        return null;
      }
      if (prev === index) {
        return null;
      }
      return prev > index ? prev - 1 : prev;
    });
  };

  const addClause = () => {
    const nextIndex = group.conditions.length;
    onChange({
      ...group,
      conditions: [...group.conditions, createDefaultClause()],
    });
    setEditingIndex(nextIndex);
  };

  const addGroup = () => {
    onChange({
      ...group,
      conditions: [...group.conditions, createDefaultGroup()],
    });
  };

  return (
    <Box
      sx={{
        borderLeft: 3,
        borderColor,
        pl: 2,
        py: 1,
      }}
    >
      <Stack spacing={1.5}>
        {/* Operator toggle */}
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="body2" color="text.secondary">
            <Trans>Match</Trans>
          </Typography>
          <Segmented<ConditionOperator>
            aria-label={t`Condition operator`}
            value={group.operator}
            onChange={handleOperatorChange}
            options={[
              { value: 'and', label: t`ALL` },
              { value: 'or', label: t`ANY` },
            ]}
          />
          <Typography variant="body2" color="text.secondary">
            <Trans>of the following</Trans>
          </Typography>
        </Stack>

        {/* Condition entries */}
        {group.conditions.map((entry, idx) => {
          if (isConditionGroup(entry)) {
            return (
              <Box key={idx} sx={{ position: 'relative' }}>
                <ConditionGroupEditor
                  group={entry}
                  onChange={(updated) => updateEntry(idx, updated)}
                  depth={depth + 1}
                />
                <Button
                  size="small"
                  color="error"
                  onClick={() => removeEntry(idx)}
                  sx={{ mt: 0.5 }}
                >
                  <Trans>Remove group</Trans>
                </Button>
              </Box>
            );
          }

          if (editingIndex === idx) {
            return (
              <Stack
                key={idx}
                direction="row"
                spacing={1}
                alignItems="center"
                flexWrap="wrap"
                useFlexGap
                sx={{
                  p: 1,
                  borderRadius: 1,
                  border: `1px solid ${theme.palette.divider}`,
                  backgroundColor: tokens.surfaceRaised,
                }}
              >
                <ConditionClauseEditor
                  clause={entry}
                  onChange={(updated) => updateEntry(idx, updated)}
                  onRemove={() => removeEntry(idx)}
                  canRemove={totalLeaves > 1}
                />
                <Tooltip title={t`Done editing`}>
                  <Button
                    size="small"
                    startIcon={<Check fontSize="small" />}
                    onClick={() => setEditingIndex(null)}
                  >
                    <Trans>Done</Trans>
                  </Button>
                </Tooltip>
              </Stack>
            );
          }

          return (
            <Stack
              key={idx}
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{
                px: 1.5,
                py: 0.75,
                borderRadius: 1,
                border: `1px solid ${theme.palette.divider}`,
                backgroundColor: tokens.surface,
              }}
            >
              <Typography
                onClick={() => setEditingIndex(idx)}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  cursor: 'pointer',
                  fontSize: 'inherit',
                }}
              >
                {describeConditionClause(entry)}
              </Typography>
              <Tooltip title={t`Edit condition`}>
                <IconButton
                  size="small"
                  aria-label={t`Edit condition`}
                  onClick={() => setEditingIndex(idx)}
                >
                  <Edit fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={t`Remove condition`}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={t`Remove condition`}
                    onClick={() => removeEntry(idx)}
                    disabled={totalLeaves <= 1}
                  >
                    <Delete fontSize="small" />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          );
        })}

        {/* Add buttons */}
        <Stack direction="row" spacing={1}>
          <Button
            size="small"
            startIcon={<Add />}
            onClick={addClause}
            sx={{ textTransform: 'none' }}
          >
            <Trans>Add condition</Trans>
          </Button>
          {depth < 2 && (
            <Button
              size="small"
              startIcon={<Add />}
              onClick={addGroup}
              sx={{ textTransform: 'none' }}
              color="secondary"
            >
              <Trans>Add group</Trans>
            </Button>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}
