import { firstError } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Save } from '@mui/icons-material';
import {
  Alert,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Stack,
  TextField,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { isNonEmptyString } from '@tunarr/shared/util';
import { isEmpty } from 'lodash-es';
import { getApiSmartCollectionsByIdOptions } from '../../generated/@tanstack/react-query.gen.ts';
import { useUpdateSmartCollection } from '../../hooks/smartCollectionHooks.ts';

type Props = {
  id: string;
  onClose: () => void;
};

export const EditSmartCollectionDialog = (props: Props) => {
  const {
    data: smartCollection,
    isLoading,
    isError,
  } = useQuery({
    ...getApiSmartCollectionsByIdOptions({
      path: {
        id: props.id,
      },
    }),
    enabled: isNonEmptyString(props.id),
    meta: { suppressErrorSnackbar: true },
  });

  if (isLoading) {
    return <LinearProgress />;
  }

  if (isError) {
    return (
      <Alert variant="filled" severity="error">
        <Trans>Failed to load Smart Collection</Trans>
      </Alert>
    );
  }

  if (!smartCollection) {
    return null;
  }

  return (
    <EditSmartCollectionForm
      key={smartCollection.uuid}
      id={props.id}
      initialName={smartCollection.name}
      onClose={props.onClose}
    />
  );
};

const EditSmartCollectionForm = ({
  id,
  initialName,
  onClose,
}: {
  id: string;
  initialName: string;
  onClose: () => void;
}) => {
  const { t } = useLingui();
  const updateSmartCollection = useUpdateSmartCollection({
    onSuccess: () => {
      onClose();
    },
  });

  const form = useAppForm({
    defaultValues: { name: initialName },
    validators: {
      onChange: ({ value }) => {
        const fields: Partial<Record<string, string>> = {};
        if (!isNonEmptyString(value.name.trim())) {
          fields['name'] = t`Name is required.`;
        }
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => {
      updateSmartCollection.mutate({
        path: { id },
        body: { name: value.name },
      });
    },
  });

  const { name, canSubmit, isSubmitting } = useStore(form.store, (s) => ({
    name: s.values.name,
    canSubmit: s.canSubmit,
    isSubmitting: s.isSubmitting,
  }));
  const isDirty = name !== initialName;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogTitle>
        <Trans>Editing Smart Collection "{initialName}"</Trans>
      </DialogTitle>
      <DialogContent>
        <Stack sx={{ mt: 1 }} gap={1}>
          <form.Field name="name">
            {(field) => {
              const error = firstError(field.state.meta.errors);
              return (
                <TextField
                  fullWidth
                  label={t`Name`}
                  value={field.state.value}
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                  error={!!error}
                  helperText={error}
                />
              );
            }}
          </form.Field>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="submit"
          disabled={!canSubmit || !isDirty || isSubmitting}
          startIcon={<Save />}
          variant="contained"
        >
          <Trans>Save</Trans>
        </Button>
      </DialogActions>
    </form>
  );
};
