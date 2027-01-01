import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Box, Button, Typography, useMediaQuery } from '@mui/material';
import { type ReactNode, useEffect, useRef } from 'react';
import { KeyHint } from '../../KeyHint.tsx';
import { MonoText } from '../../MonoText.tsx';
import { isMacPlatform } from '../AppShell/shellLinks.ts';
import { FloatingFormBar } from './FloatingFormBar.tsx';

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
  const { theme } = useThemeTokens();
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
    <FloatingFormBar aria-label={t`Unsaved changes`} phone={phone}>
      <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
        <Typography role="status" sx={{ fontWeight: 600, fontSize: 'inherit' }}>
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
    </FloatingFormBar>
  );
};
