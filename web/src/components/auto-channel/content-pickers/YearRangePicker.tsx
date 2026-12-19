import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useState } from 'react';

// One message per decade, so each language can write decades its own way
// (Italian says "Anni '90" but "Anni 2000").
const DECADES = [
  { start: 1950, end: 1959, label: msg`1950s` },
  { start: 1960, end: 1969, label: msg`1960s` },
  { start: 1970, end: 1979, label: msg`1970s` },
  { start: 1980, end: 1989, label: msg`1980s` },
  { start: 1990, end: 1999, label: msg`1990s` },
  { start: 2000, end: 2009, label: msg`2000s` },
  { start: 2010, end: 2019, label: msg`2010s` },
  { start: 2020, end: 2029, label: msg`2020s` },
];

type YearRange = { start: number; end: number };

type Props = {
  value: YearRange | undefined;
  onChange: (range: YearRange | undefined, filterString: string) => void;
};

export function YearRangePicker({ value, onChange }: Props) {
  const { t } = useLingui();
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const buildFilterString = useCallback((range: YearRange | undefined) => {
    if (!range) return '';
    return `year >= ${range.start} AND year <= ${range.end}`;
  }, []);

  const handleDecadeClick = useCallback(
    (decade: (typeof DECADES)[number]) => {
      const isSame = value?.start === decade.start && value?.end === decade.end;
      const newRange = isSame
        ? undefined
        : { start: decade.start, end: decade.end };
      onChange(newRange, buildFilterString(newRange));
    },
    [value, onChange, buildFilterString],
  );

  const handleCustomApply = useCallback(() => {
    const start = parseInt(customStart, 10);
    const end = parseInt(customEnd, 10);
    if (!isNaN(start) && !isNaN(end) && start <= end) {
      const range = { start, end };
      onChange(range, buildFilterString(range));
    }
  }, [customStart, customEnd, onChange, buildFilterString]);

  const startYear = value?.start;
  const endYear = value?.end;

  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {DECADES.map((decade) => {
          const isSelected =
            value?.start === decade.start && value?.end === decade.end;
          return (
            <Button
              key={decade.start}
              variant={isSelected ? 'contained' : 'outlined'}
              size="small"
              onClick={() => handleDecadeClick(decade)}
            >
              {t(decade.label)}
            </Button>
          );
        })}
      </Box>

      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="body2" color="text.secondary">
          <Trans context="year range">Custom:</Trans>
        </Typography>
        <TextField
          size="small"
          placeholder={t({ message: 'Start', context: 'year range' })}
          value={customStart}
          onChange={(e) => setCustomStart(e.target.value)}
          sx={{ width: 80 }}
          type="number"
        />
        <Typography variant="body2">—</Typography>
        <TextField
          size="small"
          placeholder={t({ message: 'End', context: 'year range' })}
          value={customEnd}
          onChange={(e) => setCustomEnd(e.target.value)}
          sx={{ width: 80 }}
          type="number"
        />
        <Button size="small" onClick={handleCustomApply}>
          <Trans>Apply</Trans>
        </Button>
      </Stack>

      {value && (
        <Typography variant="body2" color="text.secondary">
          <Trans>
            Showing content from {startYear} to {endYear}
          </Trans>
        </Typography>
      )}
    </Stack>
  );
}
