import { firstError } from '@/components/ui/patterns/Form';
import { useAppForm } from '@/hooks/form.ts';
import { Trans, useLingui } from '@lingui/react/macro';
import { Save } from '@mui/icons-material';
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormHelperText,
  MenuItem,
  Select,
  Stack,
  TextField,
} from '@mui/material';
import { useStore } from '@tanstack/react-form';
import { isNonEmptyString, search } from '@tunarr/shared/util';
import type { KeywordSearchField, SearchFilter } from '@tunarr/types/schemas';
import { isEmpty } from 'lodash-es';
import {
  useCreateSmartCollection,
  useSmartCollections,
  useUpdateSmartCollection,
} from '../../hooks/smartCollectionHooks.ts';

type Props = {
  onClose: () => void;
  initialQuery: {
    filter?: SearchFilter;
    keywords?: string;
    searchFields?: KeywordSearchField[] | null;
  };
};

export const CreateSmartCollectionDialog = ({
  onClose,
  initialQuery,
}: Props) => {
  const { t } = useLingui();
  const { data: existingCollections } = useSmartCollections();
  const insertSmartCollection = useCreateSmartCollection({
    onSuccess: () => {
      onClose();
    },
  });
  const updateSmartCollection = useUpdateSmartCollection({
    onSuccess: () => {
      onClose();
    },
  });

  const keywords = initialQuery?.keywords ?? '';
  const searchFields = initialQuery?.searchFields ?? null;
  const filter = initialQuery?.filter;

  const form = useAppForm({
    defaultValues: {
      name: '',
      id: 'new',
    },
    validators: {
      onChange: ({ value }) => {
        const fields: Partial<Record<string, string>> = {};
        if (
          (isEmpty(value.id) || value.id === 'new') &&
          !isNonEmptyString(value.name.trim())
        ) {
          fields['name'] = t`Name is required.`;
        }
        return isEmpty(fields) ? undefined : { fields };
      },
    },
    onSubmit: ({ value }) => {
      if (value.id === 'new') {
        insertSmartCollection.mutate({
          body: {
            name: value.name,
            filter,
            keywords,
            searchFields,
          },
          throwOnError: true,
        });
      } else {
        updateSmartCollection.mutate({
          path: {
            id: value.id,
          },
          body: {
            filter,
            keywords,
            searchFields,
          },
        });
      }
    },
  });

  const { existingId, canSubmit, isSubmitting } = useStore(form.store, (s) => ({
    existingId: s.values.id,
    canSubmit: s.canSubmit,
    isSubmitting: s.isSubmitting,
  }));

  const isCreating = isEmpty(existingId) || existingId === 'new';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogTitle>
        <Trans>Save Smart Collection</Trans>
      </DialogTitle>
      <DialogContent>
        <Stack gap={2} sx={{ pt: 1 }}>
          <form.Field name="id">
            {(field) => {
              const existingFilter = existingCollections.find(
                (coll) => coll.uuid === field.state.value,
              )?.filter;
              const filterString = existingFilter
                ? search.searchFilterToString(existingFilter)
                : '';
              return (
                <FormControl>
                  <Select
                    disabled={existingCollections.length === 0}
                    value={field.state.value || 'new'}
                    onChange={(e) => field.handleChange(e.target.value)}
                  >
                    {existingCollections.map((coll) => (
                      <MenuItem key={coll.uuid} value={coll.uuid}>
                        {coll.name}
                      </MenuItem>
                    ))}
                    <MenuItem value="new">
                      <Trans>Save as new collection&hellip;</Trans>
                    </MenuItem>
                  </Select>
                  <FormHelperText>
                    {field.state.value === 'new'
                      ? t`Creates a new collection`
                      : t`Existing query: ${filterString}`}
                  </FormHelperText>
                </FormControl>
              );
            }}
          </form.Field>
          {isCreating && (
            <form.Field name="name">
              {(field) => {
                const error = firstError(field.state.meta.errors);
                return (
                  <TextField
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
          )}
          <TextField disabled label={t`Keywords`} value={keywords} />
          <TextField
            disabled
            label={t`Filter`}
            value={filter ? search.searchFilterToString(filter) : ''}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          type="submit"
          variant="contained"
          disabled={!canSubmit || isSubmitting}
          startIcon={<Save />}
        >
          <Trans>Save</Trans>
        </Button>
      </DialogActions>
    </form>
  );
};
