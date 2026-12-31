import {
  FieldRow,
  FormSection,
  type FormStatus,
  NumberField,
  firstError,
} from '@/components/ui/patterns/Form';
import { Trans } from '@lingui/react/macro';
import { Switch, TextField } from '@mui/material';
import type { ChannelFormApi, ChannelFormTab } from './channelForm.ts';

export type ChannelGuideTabProps = {
  form: ChannelFormApi;
  status: FormStatus<ChannelFormTab>;
  isNew: boolean;
};

export const ChannelGuideTab = ({
  form,
  status,
  isNew,
}: ChannelGuideTabProps) => (
  <FormSection title={<Trans>Guide</Trans>}>
    <form.Field name="stealth">
      {(field) => (
        <FieldRow
          label={<Trans>Stealth Mode</Trans>}
          help={
            <Trans>
              "Stealth" channels are hidden from TV guides, spoofed HDHR, and
              the M3U playlist. They can still be streamed directly, used as a
              redirect target, or exported from the Channels page.
            </Trans>
          }
          changed={!isNew && status.isChanged('stealth')}
          width="inline"
        >
          {(ids) => (
            <Switch
              id={ids.controlId}
              checked={field.state.value}
              onChange={(e) => field.handleChange(e.target.checked)}
              slotProps={{ input: { 'aria-describedby': ids.helpId } }}
            />
          )}
        </FieldRow>
      )}
    </form.Field>

    <form.Field name="guideFlexTitle">
      {(field) => (
        <FieldRow
          label={<Trans>Placeholder Program Title</Trans>}
          help={
            <Trans>
              Shown in the TV guide when there are no programs to display in
              that time slot, such as during a large Flex block.
            </Trans>
          }
          changed={!isNew && status.isChanged('guideFlexTitle')}
        >
          {(ids) => (
            <TextField
              id={ids.controlId}
              fullWidth
              value={field.state.value ?? ''}
              onChange={(e) => field.handleChange(e.target.value)}
              onBlur={field.handleBlur}
              slotProps={{ htmlInput: { 'aria-describedby': ids.helpId } }}
            />
          )}
        </FieldRow>
      )}
    </form.Field>

    <form.Field name="guideMinimumDuration">
      {(field) => {
        const error = firstError(field.state.meta.errors);
        return (
          <FieldRow
            label={<Trans>Min. Visible in Guide Duration (seconds)</Trans>}
            help={
              <Trans>
                Programs shorter than this are treated as Flex time and merged
                with the previous program or shown as the placeholder title. Set
                to 0 to disable.
              </Trans>
            }
            changed={!isNew && status.isChanged('guideMinimumDuration')}
            error={error}
          >
            {(ids) => (
              <NumberField
                id={ids.controlId}
                value={field.state.value}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                invalid={!!error}
                describedBy={error ? ids.errorId : ids.helpId}
              />
            )}
          </FieldRow>
        );
      }}
    </form.Field>
  </FormSection>
);
