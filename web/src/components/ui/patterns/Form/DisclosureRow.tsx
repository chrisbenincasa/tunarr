import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { ChevronRight } from '@mui/icons-material';
import { Box, ButtonBase } from '@mui/material';
import { type ReactNode, useId } from 'react';

export type DisclosureRowProps = {
  label: ReactNode;

  // A short note after the label, such as "all follow Log Level".
  summary?: ReactNode;
  open: boolean;
  onToggle: () => void;

  // Usually indented FieldRows. They render only while the row is open.
  children?: ReactNode;
};

// A row that opens to show a group of rarely used fields.
export const DisclosureRow = ({
  label,
  summary,
  open,
  onToggle,
  children,
}: DisclosureRowProps) => {
  const { theme, tokens, dense } = useThemeTokens();
  const regionId = useId();
  const padX = dense ? 14 : 20;

  return (
    <>
      <Box
        sx={{
          py: `${dense ? 9 : 16}px`,
          px: `${padX}px`,
          borderBottom: `1px solid ${theme.palette.divider}`,
        }}
      >
        <ButtonBase
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={regionId}
          sx={{
            gap: 1,
            justifyContent: 'flex-start',
            alignItems: 'flex-start',
            textAlign: 'left',
            fontFamily: 'inherit',
            fontSize: 'inherit',
            fontWeight: 600,
            borderRadius: `${theme.sizes.radiusSmall}px`,
            '&.Mui-focusVisible': {
              outline: `2px solid ${tokens.accent}`,
              outlineOffset: 2,
            },
          }}
        >
          <ChevronRight
            aria-hidden
            sx={{
              fontSize: 18,
              transform: open ? 'rotate(90deg)' : 'none',
              transition: 'transform 120ms ease-out',
            }}
          />
          <span>
            {label}
            {summary && (
              <Box
                component="span"
                sx={{ color: 'text.secondary', fontWeight: 400 }}
              >
                {' · '}
                {summary}
              </Box>
            )}
          </span>
        </ButtonBase>
      </Box>
      <Box id={regionId} sx={{ display: open ? 'contents' : 'none' }}>
        {open && children}
      </Box>
    </>
  );
};
