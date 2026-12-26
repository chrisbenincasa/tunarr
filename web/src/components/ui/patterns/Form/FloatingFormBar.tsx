import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Box } from '@mui/material';
import type { ReactNode } from 'react';
import { PhoneBottomBarHeight } from '../AppShell/PhoneNav.tsx';

export type FloatingFormBarProps = {
  'aria-label': string;
  phone: boolean;
  children: ReactNode;
};

// Shared fixed bottom shell used by SaveBar and CreateBar.
export const FloatingFormBar = ({
  'aria-label': ariaLabel,
  phone,
  children,
}: FloatingFormBarProps) => {
  const { theme, tokens, dense } = useThemeTokens();

  return (
    <>
      {/* Keeps the end of the page clear of the floating bar. */}
      <Box aria-hidden sx={{ height: phone ? 88 : 96 }} />
      <Box
        sx={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: phone
            ? `calc(${PhoneBottomBarHeight + 8}px + env(safe-area-inset-bottom))`
            : 20,
          zIndex: theme.zIndex.appBar,
          display: 'flex',
          justifyContent: 'center',
          px: phone ? 1 : 3,
          pointerEvents: 'none',
        }}
      >
        <Box
          role="region"
          aria-label={ariaLabel}
          sx={{
            pointerEvents: 'auto',
            width: '100%',
            maxWidth: 760,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px 12px',
            py: dense ? 1 : 1.5,
            pr: dense ? 1 : 1.5,
            pl: dense ? 1.75 : 2.5,
            border: `1px solid ${tokens.borderStrong}`,
            borderRadius: `${theme.sizes.radiusCard}px`,
            backgroundColor: tokens.surfaceRaised,
            boxShadow:
              theme.palette.mode === 'dark'
                ? '0 12px 32px rgba(0,0,0,0.5)'
                : '0 12px 32px rgba(28,25,23,0.16)',
            '@media (prefers-reduced-motion: no-preference)': {
              animation: 'tunarr-savebar-rise 160ms ease-out',
            },
            '@keyframes tunarr-savebar-rise': {
              from: { transform: 'translateY(8px)', opacity: 0.4 },
              to: { transform: 'none', opacity: 1 },
            },
          }}
        >
          {children}
        </Box>
      </Box>
    </>
  );
};
