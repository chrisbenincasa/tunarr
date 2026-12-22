import { getApiProgramsByIdOptions } from '@/generated/@tanstack/react-query.gen.ts';
import {
  formatTerminalProgramTitle,
  videoTypeFilter,
} from '@/helpers/programSearch.ts';
import { isNonEmptyString } from '@/helpers/util.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { ProgramOrFolder, TerminalProgram } from '@tunarr/types';
import { isTerminalItemType } from '@tunarr/types';
import type { SearchRequest } from '@tunarr/types/schemas';
import { useState } from 'react';
import { ProgramSearchAutocomplete } from '../ProgramSearchAutocomplete.tsx';

function isVideoProgram(item: ProgramOrFolder): item is TerminalProgram {
  return isTerminalItemType(item) && item.type !== 'track';
}

export type ChannelFallbackClipFieldProps = {
  value: string | null;
  onChange: (id: string | null) => void;
  error?: string;
};

export function ChannelFallbackClipField({
  value: fallbackProgramId,
  onChange,
  error,
}: ChannelFallbackClipFieldProps) {
  const { t } = useLingui();
  const [selected, setSelected] = useState<TerminalProgram | null>(null);
  const [searchQuery, setSearchQuery] = useState<SearchRequest>({
    query: '',
    filter: videoTypeFilter,
    restrictSearchTo: ['title'],
  });

  // A clip picked in this session is already in hand. A saved clip is
  // looked up by ID so the input can show its title.
  const needsLookup =
    isNonEmptyString(fallbackProgramId) && selected?.uuid !== fallbackProgramId;
  const { data: savedProgram } = useQuery({
    ...getApiProgramsByIdOptions({ path: { id: fallbackProgramId ?? '' } }),
    enabled: needsLookup,
  });

  let value: TerminalProgram | null = null;
  if (needsLookup) {
    value = savedProgram ?? null;
  } else if (isNonEmptyString(fallbackProgramId)) {
    value = selected;
  }

  return (
    <ProgramSearchAutocomplete<TerminalProgram>
      searchQuery={searchQuery}
      enabled={isNonEmptyString(searchQuery.query)}
      value={value}
      includeItem={isVideoProgram}
      onChange={(program) => {
        setSelected(program);
        onChange(program.uuid);
      }}
      onClear={() => {
        setSelected(null);
        onChange(null);
      }}
      onQueryChange={(query) => setSearchQuery({ ...searchQuery, query })}
      label={t`Fallback Clip`}
      name="fallbackProgramId"
      renderOptionTitle={formatTerminalProgramTitle}
      error={!!error}
      helperText={error}
    />
  );
}

export type KeptFallbackClipFieldProps = {
  value: string | null;
  onRemove: () => void;
};

/**
 * Image mode ignores a saved clip but keeps it for a switch back to Library
 * Clip. This line names the kept clip and lets the user remove it.
 */
export function KeptFallbackClipField({
  value: fallbackProgramId,
  onRemove,
}: KeptFallbackClipFieldProps) {
  const { data: program } = useQuery({
    ...getApiProgramsByIdOptions({ path: { id: fallbackProgramId ?? '' } }),
    enabled: isNonEmptyString(fallbackProgramId),
  });

  if (!isNonEmptyString(fallbackProgramId)) {
    return null;
  }

  const title = program ? formatTerminalProgramTitle(program) : '…';

  return (
    <Stack direction="row" alignItems="center" gap={1}>
      <Typography color="text.secondary" sx={{ fontSize: 'inherit' }}>
        <Trans>Library Clip kept: {title}</Trans>
      </Typography>
      <Button size="small" onClick={onRemove}>
        <Trans>Remove</Trans>
      </Button>
    </Stack>
  );
}
