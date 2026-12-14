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
import { search } from '@tunarr/shared/util';
import type { KeywordSearchField, SearchFilter } from '@tunarr/types/schemas';
import { isEmpty } from 'lodash-es';
import { useSnackbar } from 'notistack';
import { useCallback } from 'react';
import type { FieldErrors } from 'react-hook-form';
import { Controller, useForm, useWatch } from 'react-hook-form';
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

type SmartCollectionForm = {
  name: string;
  id: string;
  filter: SearchFilter;
  keywords: string;
  searchFields: KeywordSearchField[] | null;
};

export const CreateSmartCollectionDialog = ({
  onClose,
  initialQuery,
}: Props) => {
  const { t } = useLingui();
  const { data: existingCollections } = useSmartCollections();
  const snackbar = useSnackbar();
  const {
    control,
    handleSubmit,
    formState: { isValid },
  } = useForm<SmartCollectionForm>({
    mode: 'all',
    defaultValues: {
      name: '',
      filter: initialQuery?.filter,
      keywords: initialQuery?.keywords ?? '',
      searchFields: initialQuery?.searchFields ?? null,
      id: 'new',
    },
  });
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

  const [existingId] = useWatch({ control, name: ['id'] });

  const saveSmartCollection = useCallback(
    (values: SmartCollectionForm) => {
      if (values.id === 'new') {
        insertSmartCollection.mutate({
          body: {
            name: values.name,
            filter: values.filter,
            keywords: values.keywords,
            searchFields: values.searchFields,
          },
          throwOnError: true,
        });
      } else {
        updateSmartCollection.mutate({
          path: {
            id: values.id,
          },
          body: {
            filter: values.filter,
            keywords: values.keywords,
            searchFields: values.searchFields,
          },
        });
      }
    },
    [insertSmartCollection, updateSmartCollection],
  );

  const handleError = useCallback(
    (errors: FieldErrors) => {
      console.error(errors);
      snackbar.enqueueSnackbar({
        variant: 'error',
        message: t`Error saving new Smart Collection. Check server logs and browser console for details.`,
      });
    },
    [snackbar, t],
  );

  return (
    <>
      <DialogTitle>
        <Trans>Save Smart Collection</Trans>
      </DialogTitle>
      <DialogContent>
        <Stack gap={2} sx={{ pt: 1 }}>
          <Controller
            control={control}
            name="id"
            render={({ field }) => {
              const existingFilter = existingCollections.find(
                (coll) => coll.uuid === field.value,
              )?.filter;
              const filterString = existingFilter
                ? search.searchFilterToString(existingFilter)
                : '';
              return (
                <FormControl>
                  <Select
                    disabled={existingCollections.length === 0}
                    {...field}
                    value={field.value ? field.value : 'new'}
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
                    {field.value === 'new'
                      ? t`Creates a new collection`
                      : t`Existing query: ${filterString}`}
                  </FormHelperText>
                </FormControl>
              );
            }}
          />
          {(isEmpty(existingId) || existingId === 'new') && (
            <Controller
              name="name"
              control={control}
              rules={{
                required: true,
                minLength: 1,
              }}
              render={({ field }) => <TextField label={t`Name`} {...field} />}
            />
          )}
          <Controller
            name="keywords"
            control={control}
            render={({ field }) => (
              <TextField disabled label={t`Keywords`} {...field} />
            )}
          />
          <Controller
            name="filter"
            control={control}
            render={({ field }) => (
              <TextField
                disabled
                label={t`Filter`}
                {...field}
                value={
                  field.value ? search.searchFilterToString(field.value) : ''
                }
              />
            )}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onClose()}>
          <Trans>Cancel</Trans>
        </Button>
        <Button
          variant="contained"
          disabled={!isValid}
          startIcon={<Save />}
          onClick={handleSubmit(saveSmartCollection, handleError)}
        >
          <Trans>Save</Trans>
        </Button>
      </DialogActions>
    </>
  );
};
