import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { Trans } from '@lingui/react/macro';
import { ErrorOutline } from '@mui/icons-material';
import { Box, Typography, alpha } from '@mui/material';
import { type ReactNode, useId } from 'react';
import { radiusPill } from '../../../../themeTokens.ts';

export type FieldRowIds = {
  controlId: string;
  labelId: string;
  helpId: string;
  errorId: string;
};

export type FieldRowProps = {
  label: ReactNode;
  help?: ReactNode;

  // Shows the Changed tag. Leave it off on pages that create something new.
  changed?: boolean;

  // More tags after the label, such as a FieldTag reading "Restart required".
  tags?: ReactNode;
  error?: ReactNode;

  // Nests the row under the one above it, for options that a switch reveals.
  indent?: boolean;

  // 'field' gives the control a column up to 360px wide. 'auto' leaves it at
  // its own width and lets it wrap below the label on narrow screens.
  // 'inline' keeps a small control, such as a switch, beside the label.
  width?: 'field' | 'auto' | 'inline';

  // Set to false when the control takes its name from aria-labelledby with
  // ids.labelId, as a Select does. The label then gets no for target.
  labelFor?: boolean;

  // Pass a function to get ids for the control's id, aria-labelledby and
  // aria-describedby.
  children: ReactNode | ((ids: FieldRowIds) => ReactNode);
};

export type FieldTagProps = {
  tone?: 'accent' | 'warning' | 'neutral';
  mono?: boolean;
  children: ReactNode;
};

export const FieldTag = ({
  tone = 'accent',
  mono = false,
  children,
}: FieldTagProps) => {
  const { theme, tokens } = useThemeTokens();
  const color =
    tone === 'accent'
      ? tokens.accent
      : tone === 'warning'
        ? tokens.warning
        : tokens.textMuted;
  const backgroundColor =
    tone === 'accent'
      ? tokens.accentSoft
      : tone === 'warning'
        ? alpha(tokens.warning, 0.14)
        : tokens.surfaceRaised;

  return (
    <Box
      component="span"
      sx={{
        px: '7px',
        borderRadius: `${radiusPill}px`,
        border: tone === 'neutral' ? `1px solid ${theme.palette.divider}` : 0,
        fontSize: 11,
        fontWeight: mono ? 500 : 600,
        fontFamily: mono ? theme.typography.mono.fontFamily : undefined,
        lineHeight: 1.6,
        whiteSpace: 'nowrap',
        color,
        backgroundColor,
      }}
    >
      {children}
    </Box>
  );
};

// One setting: the label and help on the left, the control on the right. The
// two sides stack when the row is too narrow for both.
export const FieldRow = ({
  label,
  help,
  changed = false,
  tags,
  error,
  indent = false,
  width = 'field',
  labelFor = true,
  children,
}: FieldRowProps) => {
  const { dense } = useThemeTokens();
  const baseId = useId();
  const ids: FieldRowIds = {
    controlId: `${baseId}-control`,
    labelId: `${baseId}-label`,
    helpId: `${baseId}-help`,
    errorId: `${baseId}-error`,
  };
  const padX = dense ? 14 : 20;

  // Plain children never see the ids, so no control can carry controlId.
  const controlTakesId = labelFor && typeof children === 'function';

  return (
    <Box
      sx={(theme) => ({
        display: 'flex',
        flexWrap: width === 'inline' ? 'nowrap' : 'wrap',
        alignItems: error ? 'flex-start' : 'center',
        gap: '8px 24px',
        py: `${dense ? 9 : 16}px`,
        pr: `${padX}px`,
        pl: `${indent ? (dense ? 38 : 44) : padX}px`,
        borderBottom: `1px solid ${theme.palette.divider}`,
      })}
    >
      <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 1,
          }}
        >
          <Typography
            component="label"
            id={ids.labelId}
            htmlFor={controlTakesId ? ids.controlId : undefined}
            sx={{ fontWeight: 600, fontSize: 'inherit' }}
          >
            {label}
          </Typography>
          {changed && (
            <FieldTag>
              <Trans>Changed</Trans>
            </FieldTag>
          )}
          {tags}
        </Box>
        {help && (
          <Typography
            id={ids.helpId}
            color="text.secondary"
            sx={{ mt: 0.25, fontSize: 'inherit' }}
          >
            {help}
          </Typography>
        )}
      </Box>
      <Box
        sx={
          width === 'field'
            ? { flex: '1 1 300px', maxWidth: 360, minWidth: 0 }
            : { flex: 'none', maxWidth: '100%' }
        }
      >
        {typeof children === 'function' ? children(ids) : children}
        {error && (
          <Typography
            id={ids.errorId}
            color="error"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              mt: 0.75,
              fontSize: 13,
            }}
          >
            <ErrorOutline sx={{ fontSize: 14 }} aria-hidden />
            {error}
          </Typography>
        )}
      </Box>
    </Box>
  );
};
