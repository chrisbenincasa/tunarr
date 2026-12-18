import { Trans, useLingui } from '@lingui/react/macro';
import { Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { ProgramOrFolder, TerminalProgram } from '@tunarr/types';
import { isTerminalItemType } from '@tunarr/types';
import type { SearchRequest } from '@tunarr/types/schemas';
import { useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { getApiProgramsByIdOptions } from '../../generated/@tanstack/react-query.gen.ts';
import {
  formatTerminalProgramTitle,
  videoTypeFilter,
} from '../../helpers/programSearch.ts';
import { isNonEmptyString } from '../../helpers/util.ts';
import { useChannelFormContext } from '../../hooks/useChannelFormContext.ts';
import { ProgramSearchAutocomplete } from '../ProgramSearchAutocomplete.tsx';

function isVideoProgram(item: ProgramOrFolder): item is TerminalProgram {
  return isTerminalItemType(item) && item.type !== 'track';
}

export function ChannelFallbackClipInput() {
  const { t } = useLingui();
  const { control } = useChannelFormContext();
  const fallbackProgramId = useWatch({ control, name: 'fallbackProgramId' });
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
    <Controller
      name="fallbackProgramId"
      control={control}
      rules={{
        validate: (id, form) =>
          form.offline.mode !== 'clip' ||
          isNonEmptyString(id) ||
          t`Choose a clip to play during flex time.`,
      }}
      render={({ field, fieldState }) => (
        <ProgramSearchAutocomplete<TerminalProgram>
          searchQuery={searchQuery}
          enabled={isNonEmptyString(searchQuery.query)}
          value={value}
          includeItem={isVideoProgram}
          onChange={(program) => {
            setSelected(program);
            field.onChange(program.uuid);
          }}
          onClear={() => {
            setSelected(null);
            field.onChange(null);
          }}
          onQueryChange={(query) => setSearchQuery({ ...searchQuery, query })}
          label={t`Fallback Clip`}
          name={field.name}
          renderOptionTitle={formatTerminalProgramTitle}
          error={!!fieldState.error}
          helperText={fieldState.error?.message}
        />
      )}
    />
  );
}

/**
 * Image mode ignores a saved clip but keeps it for a switch back to Library
 * Clip. This line names the kept clip and lets the user remove it.
 */
export function KeptFallbackClip() {
  const { control, setValue } = useChannelFormContext();
  const fallbackProgramId = useWatch({ control, name: 'fallbackProgramId' });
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
      <Typography variant="body2" color="text.secondary">
        <Trans>Library Clip kept: {title}</Trans>
      </Typography>
      <Button
        size="small"
        onClick={() =>
          setValue('fallbackProgramId', null, { shouldDirty: true })
        }
      >
        <Trans>Remove</Trans>
      </Button>
    </Stack>
  );
}
