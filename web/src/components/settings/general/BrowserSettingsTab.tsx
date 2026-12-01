import { Segmented } from '@/components/ui/Segmented.tsx';
import { FieldRow, FormSection } from '@/components/ui/patterns/Form';
import type { SupportedLocales, TimeFormat } from '@/store/settings/store.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { MenuItem, Select } from '@mui/material';
import type { Density } from '../../../themeTokens.ts';

export type BrowserSettings = {
  locale: SupportedLocales;
  timeFormat: TimeFormat;
  density: Density;
  onLocaleChange: (locale: SupportedLocales) => void;
  onTimeFormatChange: (format: TimeFormat) => void;
  onDensityChange: (density: Density) => void;

  // Adds the pseudo-locale used to spot untranslated text in development.
  showPseudoLocale?: boolean;
};

const locales: { value: SupportedLocales; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'zh-CN', label: '简体中文' },
];

// Settings stored in this browser. They apply as soon as they change, so they
// stay out of the form and never count toward Save.
export const BrowserSettingsTab = ({
  locale,
  timeFormat,
  density,
  onLocaleChange,
  onTimeFormatChange,
  onDensityChange,
  showPseudoLocale = false,
}: BrowserSettings) => {
  const { t } = useLingui();
  const options = showPseudoLocale
    ? [
        ...locales,
        { value: 'pseudo-LOCALE' as const, label: 'pseudo-LOCALE (dev)' },
      ]
    : locales;

  return (
    <FormSection
      aria-label={t`This browser`}
      description={
        <Trans>
          These apply right away and only in this browser. They don't need Save.
        </Trans>
      }
    >
      <FieldRow label={<Trans>Language</Trans>}>
        {(ids) => (
          <Select<SupportedLocales>
            labelId={ids.labelId}
            fullWidth
            value={locale}
            onChange={(e) => {
              const picked = options.find((o) => o.value === e.target.value);
              if (picked) {
                onLocaleChange(picked.value);
              }
            }}
          >
            {options.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {option.label}
              </MenuItem>
            ))}
          </Select>
        )}
      </FieldRow>
      <FieldRow
        label={<Trans>Time Format</Trans>}
        help={<Trans>Auto follows the language you picked.</Trans>}
        width="auto"
      >
        <Segmented<TimeFormat>
          aria-label={t`Time Format`}
          value={timeFormat}
          onChange={onTimeFormatChange}
          options={[
            { value: '12h', label: <Trans>12-hour</Trans> },
            { value: '24h', label: <Trans>24-hour</Trans> },
            { value: 'auto', label: <Trans>Auto</Trans> },
          ]}
        />
      </FieldRow>
      <FieldRow
        label={<Trans>Density</Trans>}
        help={
          <Trans>Dense fits more rows on screen with smaller controls.</Trans>
        }
        width="auto"
      >
        <Segmented<Density>
          aria-label={t`Density`}
          value={density}
          onChange={onDensityChange}
          options={[
            { value: 'comfortable', label: <Trans>Comfortable</Trans> },
            { value: 'dense', label: <Trans>Dense</Trans> },
          ]}
        />
      </FieldRow>
    </FormSection>
  );
};
