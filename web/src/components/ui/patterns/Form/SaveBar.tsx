import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Box, Button, Typography, useMediaQuery } from '@mui/material';
import { type ReactNode, useEffect, useRef } from 'react';
import { KeyHint } from '../../KeyHint.tsx';
import { MonoText } from '../../MonoText.tsx';
import { PhoneBottomBarHeight } from '../AppShell/PhoneNav.tsx';
import { isMacPlatform } from '../AppShell/shellLinks.ts';

export type SaveBarProps = {
  // Unsaved changes across every tab. The bar shows only when this is above 0.
  changes: number;

  // Tabs holding those changes. The bar names the count when it is above 1.
  changedSections?: number;

  // Field errors. Any error blocks Save.
  errors?: number;

  // Muted lines under the count, such as a restart notice.
  notes?: ReactNode;
  saving?: boolean;
  onSave: () => void;
  onReset: () => void;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

const saveShortcut = isMacPlatform ? '⌘S' : 'Ctrl S';

// A floating bar at the bottom of the screen that counts unsaved changes and
// offers Reset and Save. ⌘S or Ctrl+S saves while it shows.
export const SaveBar = ({
  changes,
  changedSections = 0,
  errors = 0,
  notes,
  saving = false,
  onSave,
  onReset,
  layout,
}: SaveBarProps) => {
  const { theme, tokens, dense } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const visible = changes > 0;
  const canSave = errors === 0 && !saving;

  // Read inside the key handler, so it always sees the latest props without
  // re-binding the listener on every render.
  const saveRef = useRef(() => {});
  saveRef.current = () => {
    if (canSave) {
      onSave();
    }
  };

  useEffect(() => {
    if (!visible) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === 's' &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible]);

  if (!visible) {
    return null;
  }

  const countLine =
    changedSections > 1 ? (
      <Trans>
        <MonoText>{changes}</MonoText>{' '}
        {plural(changes, { one: 'unsaved change', other: 'unsaved changes' })}{' '}
        on <MonoText>{changedSections}</MonoText> tabs
      </Trans>
    ) : (
      <Trans>
        <MonoText>{changes}</MonoText>{' '}
        {plural(changes, { one: 'unsaved change', other: 'unsaved changes' })}
      </Trans>
    );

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
          aria-label={t`Unsaved changes`}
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
          <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
            <Typography
              role="status"
              sx={{ fontWeight: 600, fontSize: 'inherit' }}
            >
              {countLine}
            </Typography>
            {errors > 0 && (
              <Typography color="error" sx={{ fontSize: 13 }}>
                {plural(errors, {
                  one: 'Fix # error to save.',
                  other: 'Fix # errors to save.',
                })}
              </Typography>
            )}
            {notes && (
              <Typography color="text.secondary" sx={{ fontSize: 13 }}>
                {notes}
              </Typography>
            )}
          </Box>
          <Button variant="outlined" onClick={onReset} disabled={saving}>
            <Trans>Reset</Trans>
          </Button>
          <Button
            variant="contained"
            onClick={onSave}
            disabled={!canSave}
            sx={{ gap: 1 }}
          >
            {saving ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
            {!phone && (
              <KeyHint tone="onAccent" aria-hidden>
                {saveShortcut}
              </KeyHint>
            )}
          </Button>
        </Box>
      </Box>
    </>
  );
};
