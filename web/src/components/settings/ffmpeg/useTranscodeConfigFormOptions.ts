import { t } from '@lingui/core/macro';
import { formOptions } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TranscodeConfig } from '@tunarr/types';
import { TranscodeConfigSchema } from '@tunarr/types/schemas';
import { useSnackbar } from 'notistack';
import type z from 'zod';
import {
  getApiEtvTranscodeConfigsByIdCompatibilityQueryKey,
  getApiEtvTranscodeConfigsByIdHardwareQueryKey,
  getApiTranscodeConfigsQueryKey,
  postApiTranscodeConfigsMutation,
  putApiTranscodeConfigsByIdMutation,
} from '../../../generated/@tanstack/react-query.gen.ts';

type Opts = {
  initialConfig: z.input<typeof TranscodeConfigSchema>;
  isNew?: boolean;
  onSave: (newConfig: TranscodeConfig) => void;
  // Called after a new config is created, e.g. to move to its edit page.
  onCreated?: (newConfig: TranscodeConfig) => void;
};

export const useBaseTranscodeConfigFormOptions = (
  initialConfig: z.input<typeof TranscodeConfigSchema>,
) => {
  return formOptions({
    defaultValues: initialConfig,
    // mode: 'onChange',
    validators: {
      onChange: TranscodeConfigSchema,
    },
  });
};

export const useTranscodeConfigFormOptions = ({
  initialConfig,
  onSave,
  onCreated,
  isNew,
}: Opts) => {
  const snackbar = useSnackbar();
  const baseOpts = useBaseTranscodeConfigFormOptions(initialConfig);
  const queryClient = useQueryClient();

  const updateConfigMutation = useMutation({
    ...putApiTranscodeConfigsByIdMutation(),
    onSuccess: (ret) => {
      snackbar.enqueueSnackbar(t`Successfully saved config!`, {
        variant: 'success',
      });
      onSave(ret);
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: getApiTranscodeConfigsQueryKey(),
          exact: false,
        }),

        // A saved codec or hardware change moves the config in or out of what
        // the ErsatzTV next backend accepts, so both notices have to re-read it.
        queryClient.invalidateQueries({
          queryKey: getApiEtvTranscodeConfigsByIdCompatibilityQueryKey({
            path: { id: ret.id },
          }),
          exact: false,
        }),
        queryClient.invalidateQueries({
          queryKey: getApiEtvTranscodeConfigsByIdHardwareQueryKey({
            path: { id: ret.id },
          }),
          exact: false,
        }),
      ]);
    },
    onError: (e) => {
      console.error(e);
      snackbar.enqueueSnackbar(
        t`Error while saving transcode config. See console log for details.`,
        {
          variant: 'error',
        },
      );
    },
  });

  const newConfigMutation = useMutation({
    ...postApiTranscodeConfigsMutation(),
    onSuccess: async (ret) => {
      snackbar.enqueueSnackbar(t`Successfully saved config!`, {
        variant: 'success',
      });
      onSave(ret);
      await queryClient.invalidateQueries({
        queryKey: getApiTranscodeConfigsQueryKey(),
        exact: false,
      });
      onCreated?.(ret);
    },
    onError: (e) => {
      console.error(e);
      snackbar.enqueueSnackbar(
        t`Error while saving transcode config. See console log for details.`,
        {
          variant: 'error',
        },
      );
    },
  });

  return formOptions({
    ...baseOpts,
    onSubmit: (config) => {
      const parsedConfig = TranscodeConfigSchema.parse(config.value);
      if (isNew) {
        newConfigMutation.mutate({ body: parsedConfig });
      } else {
        updateConfigMutation.mutate({
          path: { id: initialConfig.id },
          body: parsedConfig,
        });
      }
    },
  });
};
