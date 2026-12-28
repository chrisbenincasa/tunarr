import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { t } from '@lingui/core/macro';
import { Close } from '@mui/icons-material';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import type { ReactNode } from 'react';

export type InspectorProps = {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;

  // Optional actions rendered beside the close button.
  headerActions?: ReactNode;

  // Desktop panel width in px. Defaults to 360.
  width?: number;

  // Names the complementary region for screen readers when title is not text.
  'aria-label'?: string;
};

// Collapsible side panel shared by Stream Selection (Test rules) and the
// Lineup editor (Phase 6). Renders inline alongside content on wide screens.
export const Inspector = ({
  open,
  title,
  onClose,
  children,
  headerActions,
  width = 360,
  'aria-label': ariaLabel,
}: InspectorProps) => {
  const { theme, tokens, dense } = useThemeTokens();

  if (!open) {
    return null;
  }

  return (
    <Box
      component="aside"
      aria-label={ariaLabel ?? (typeof title === 'string' ? title : undefined)}
      sx={{
        width: { xs: '100%', lg: width },
        flexShrink: 0,
        alignSelf: { xs: 'stretch', lg: 'flex-start' },
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: `${theme.sizes.radiusCard}px`,
        backgroundColor: tokens.surface,
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: `${dense ? 14 : 20}px`,
          py: `${dense ? 8 : 12}px`,
          borderBottom: `1px solid ${theme.palette.divider}`,
        }}
      >
        <Typography
          component="h3"
          sx={{
            flex: 1,
            minWidth: 0,
            fontSize: dense ? 14 : 15,
            fontWeight: 700,
          }}
        >
          {title}
        </Typography>
        {headerActions}
        <Tooltip title={t`Close panel`}>
          <IconButton
            size="small"
            aria-label={t`Close panel`}
            onClick={onClose}
          >
            <Close fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
      <Box sx={{ p: `${dense ? 14 : 20}px` }}>{children}</Box>
    </Box>
  );
};
