import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

export type FormSectionProps = {
  title?: ReactNode;
  description?: ReactNode;

  // Sits at the right of the header, such as an Add button.
  action?: ReactNode;

  // Names the section for screen readers when it has no visible title, as on
  // a tab whose label already names it.
  'aria-label'?: string;
  children?: ReactNode;
};

// A card of FieldRows. The header shows only when it has something in it.
export const FormSection = ({
  title,
  description,
  action,
  'aria-label': ariaLabel,
  children,
}: FormSectionProps) => {
  const { theme, tokens, dense } = useThemeTokens();
  const hasHeader = !!(title || description || action);

  return (
    <Box
      component="section"
      aria-label={ariaLabel}
      sx={{
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: `${theme.sizes.radiusCard}px`,
        backgroundColor: tokens.surface,
        overflow: 'hidden',
        '& > :last-child': { borderBottom: 0 },
      }}
    >
      {hasHeader && (
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px 24px',
            px: `${dense ? 14 : 20}px`,
            py: `${dense ? 10 : 16}px`,
            borderBottom: `1px solid ${theme.palette.divider}`,
          }}
        >
          <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
            {title && (
              <Typography
                component="h3"
                sx={{ fontSize: dense ? 14 : 16, fontWeight: 700 }}
              >
                {title}
              </Typography>
            )}
            {description && (
              <Typography
                color="text.secondary"
                sx={{ mt: title ? 0.25 : 0, fontSize: 'inherit' }}
              >
                {description}
              </Typography>
            )}
          </Box>
          {action}
        </Box>
      )}
      {children}
    </Box>
  );
};
