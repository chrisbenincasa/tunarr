import { Box, useMediaQuery, useTheme } from '@mui/material';
import type { ReactNode } from 'react';
import type { ActiveNav, ShellNav } from './navModel.ts';
import {
  PhoneBottomBar,
  PhoneBottomBarHeight,
  PhoneHeader,
} from './PhoneNav.tsx';
import { SectionPages } from './SectionPages.tsx';
import {
  ShellDividerWidth,
  ShellHeaderHeightCssVar,
  shellHeaderHeight,
} from './shellLayout.ts';
import type { ShellIconButtonVariant } from './shellLinks.ts';
import { ShellTopBar } from './ShellTopBar.tsx';

export const AppShellMaxContentWidth = 1360;

export type AppShellProps = {
  nav: ShellNav;
  active: ActiveNav;
  isDark: boolean;
  onToggleColorScheme: () => void;
  onOpenSearch: () => void;
  searchShortcut: string;
  renderHelpMenu: (variant: ShellIconButtonVariant) => ReactNode;
  children?: ReactNode;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

export const AppShell = ({
  nav,
  active,
  isDark,
  onToggleColorScheme,
  onOpenSearch,
  searchShortcut,
  renderHelpMenu,
  children,
  layout,
}: AppShellProps) => {
  const theme = useTheme();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';

  const section = [...nav.sections, nav.settings].find(
    (s) => s.id === active.sectionId && s.pages.length > 0,
  );
  const headerHeight = shellHeaderHeight(theme.sizes, {
    phone,
    hasSectionPages: Boolean(section),
  });

  return (
    <Box
      sx={{
        minHeight: '100vh',
        bgcolor: 'background.default',
        [ShellHeaderHeightCssVar]: `${headerHeight}px`,
      }}
    >
      <Box
        component="header"
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: theme.zIndex.appBar,
          bgcolor: 'background.default',

          // With a section nav row, the divider sits under that row instead.
          borderBottom: section
            ? 0
            : `${ShellDividerWidth}px solid ${theme.palette.divider}`,
        }}
      >
        {phone ? (
          <PhoneHeader
            isDark={isDark}
            onToggleColorScheme={onToggleColorScheme}
            onOpenSearch={onOpenSearch}
            helpMenu={renderHelpMenu('plain')}
          />
        ) : (
          <ShellTopBar
            nav={nav}
            active={active}
            isDark={isDark}
            onToggleColorScheme={onToggleColorScheme}
            onOpenSearch={onOpenSearch}
            searchShortcut={searchShortcut}
            helpMenu={renderHelpMenu('outlined')}
          />
        )}

        {section && (
          <SectionPages
            section={section}
            activePageId={active.pageId}
            variant={phone ? 'chips' : 'tabs'}
          />
        )}
      </Box>

      <Box
        component="main"
        sx={
          phone
            ? {
                px: '16px',
                pt: '18px',
                pb: `calc(${PhoneBottomBarHeight + 24}px + env(safe-area-inset-bottom))`,
              }
            : {
                maxWidth: AppShellMaxContentWidth,
                mx: 'auto',
                px: `${theme.sizes.pagePaddingX}px`,
                py: `${theme.sizes.pagePaddingY}px`,
              }
        }
      >
        {children}
      </Box>

      {phone && <PhoneBottomBar nav={nav} active={active} />}
    </Box>
  );
};
