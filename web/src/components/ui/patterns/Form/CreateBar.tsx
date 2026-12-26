import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Box, Button, Typography, useMediaQuery } from '@mui/material';
import { type ReactNode, useEffect, useRef } from 'react';
import { KeyHint } from '../../KeyHint.tsx';
import { isMacPlatform } from '../AppShell/shellLinks.ts';
import { FloatingFormBar } from './FloatingFormBar.tsx';

export type CreateBarProps = {
  // Names what is being created, such as "New channel".
  title: ReactNode;

  // Field errors. Any error blocks Create.
  errors?: number;

  // Muted lines under the title.
  notes?: ReactNode;
  creating?: boolean;
  createLabel?: ReactNode;
  cancelLabel?: ReactNode;
  onCreate: () => void;
  onCancel: () => void;

  // Picks the layout from the viewport when unset.
  layout?: 'desktop' | 'phone';
};

const createShortcut = isMacPlatform ? '⌘S' : 'Ctrl S';

// A floating bar at the bottom of a new-entity page offering Cancel and
// Create. Always visible, because nothing is unsaved yet. ⌘S or Ctrl+S
// triggers Create when the form has no errors.
export const CreateBar = ({
  title,
  errors = 0,
  notes,
  creating = false,
  createLabel,
  cancelLabel,
  onCreate,
  onCancel,
  layout,
}: CreateBarProps) => {
  const { theme } = useThemeTokens();
  const phoneViewport = useMediaQuery(theme.breakpoints.down('sm'));
  const phone = layout === undefined ? phoneViewport : layout === 'phone';
  const canCreate = errors === 0 && !creating;

  const createRef = useRef(() => {});
  createRef.current = () => {
    if (canCreate) {
      onCreate();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === 's' &&
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        createRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <FloatingFormBar aria-label={t`Create actions`} phone={phone}>
      <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
        <Typography role="status" sx={{ fontWeight: 600, fontSize: 'inherit' }}>
          {title}
        </Typography>
        {errors > 0 && (
          <Typography color="error" sx={{ fontSize: 13 }}>
            {plural(errors, {
              one: 'Fix # error to create.',
              other: 'Fix # errors to create.',
            })}
          </Typography>
        )}
        {notes && (
          <Typography color="text.secondary" sx={{ fontSize: 13 }}>
            {notes}
          </Typography>
        )}
      </Box>
      <Button variant="outlined" onClick={onCancel} disabled={creating}>
        {cancelLabel ?? <Trans>Cancel</Trans>}
      </Button>
      <Button
        variant="contained"
        onClick={onCreate}
        disabled={!canCreate}
        sx={{ gap: 1 }}
      >
        {creating ? (
          <Trans>Creating…</Trans>
        ) : (
          (createLabel ?? <Trans>Create</Trans>)
        )}
        {!phone && (
          <KeyHint tone="onAccent" aria-hidden>
            {createShortcut}
          </KeyHint>
        )}
      </Button>
    </FloatingFormBar>
  );
};
