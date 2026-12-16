import { useThemeTokens } from '@/hooks/useTunarrTheme.ts';
import { useLingui } from '@lingui/react/macro';
import { Box, Tab, Tabs } from '@mui/material';
import type { ReactNode } from 'react';

import type { SectionTabStatus } from './formStatus.ts';

export type SectionTab<Id extends string> = {
  id: Id;
  label: ReactNode;

  // A teal dot for unsaved changes, a red one for an error. An error wins.
  status?: SectionTabStatus;
};

export type SectionTabsProps<Id extends string> = {
  tabs: readonly SectionTab<Id>[];
  value: Id;
  onChange: (id: Id) => void;
  'aria-label': string;

  // Links each tab to its SectionPanel. Use one useId() value for both.
  idPrefix: string;
};

export type SectionPanelProps = {
  id: string;
  value: string;
  idPrefix: string;
  children?: ReactNode;
};

const tabId = (prefix: string, id: string) => `${prefix}-tab-${id}`;
const panelId = (prefix: string, id: string) => `${prefix}-panel-${id}`;

const StatusDot = ({ status }: { status: SectionTabStatus }) => {
  const { t } = useLingui();
  const { tokens } = useThemeTokens();
  return (
    <Box
      component="span"
      role="img"
      aria-label={status === 'error' ? t`has an error` : t`has changes`}
      sx={{
        flex: 'none',
        width: 7,
        height: 7,
        borderRadius: '50%',
        backgroundColor: status === 'error' ? tokens.error : tokens.accent,
      }}
    />
  );
};

// Underline tabs for the sections of one form, styled like the shell's
// section tab row. On narrow screens the row scrolls sideways.
export const SectionTabs = <Id extends string>({
  tabs,
  value,
  onChange,
  'aria-label': ariaLabel,
  idPrefix,
}: SectionTabsProps<Id>) => {
  const { theme, tokens, dense } = useThemeTokens();

  return (
    <Tabs
      value={value}
      onChange={(_, next: unknown) => {
        const picked = tabs.find((tab) => tab.id === next);
        if (picked) {
          onChange(picked.id);
        }
      }}
      aria-label={ariaLabel}
      variant="scrollable"
      scrollButtons={false}
      selectionFollowsFocus
      sx={{
        minHeight: theme.sizes.subTabHeight,
        mb: `${dense ? 12 : 20}px`,
        borderBottom: `1px solid ${theme.palette.divider}`,
        '& .MuiTabs-flexContainer': { gap: '4px' },
        '& .MuiTabs-indicator': { backgroundColor: tokens.accent },
      }}
    >
      {tabs.map((tab) => (
        <Tab
          key={tab.id}
          value={tab.id}
          id={tabId(idPrefix, tab.id)}
          aria-controls={panelId(idPrefix, tab.id)}
          disableRipple
          label={
            <Box
              component="span"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}
            >
              {tab.label}
              {tab.status && (
                <>
                  {' '}
                  <StatusDot status={tab.status} />
                </>
              )}
            </Box>
          }
          sx={{
            minWidth: 0,
            minHeight: theme.sizes.subTabHeight,
            px: '12px',
            py: 0,
            fontSize: 'inherit',
            fontWeight: 500,
            color: 'text.secondary',
            '&.Mui-selected': { fontWeight: 600, color: 'text.primary' },
            '&:hover': { color: 'text.primary' },
            '&.Mui-focusVisible': {
              outline: `2px solid ${tokens.accent}`,
              outlineOffset: -2,
            },
          }}
        />
      ))}
    </Tabs>
  );
};

// The content of one section tab. Hidden panels stay mounted, so their fields
// keep validating and their edits survive a tab switch.
export const SectionPanel = ({
  id,
  value,
  idPrefix,
  children,
}: SectionPanelProps) => (
  <Box
    role="tabpanel"
    id={panelId(idPrefix, id)}
    aria-labelledby={tabId(idPrefix, id)}
    hidden={id !== value}
    sx={(theme) => ({
      flexDirection: 'column',
      gap: `${theme.density === 'dense' ? 12 : 20}px`,
      display: id === value ? 'flex' : 'none',
    })}
  >
    {children}
  </Box>
);
