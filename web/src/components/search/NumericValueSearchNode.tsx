import { useLingui } from '@lingui/react/macro';
import type { SearchFieldSpec } from '@/helpers/searchBuilderConstants.ts';
import { numericBij } from '@/helpers/searchBuilderConstants.ts';
import type { FieldKey, FieldPrefix } from '@/types/SearchBuilder.ts';
import { TextField } from '@mui/material';
import { isNumber2Tuple } from '@tunarr/shared/util';
import { castArray, isNumber } from 'lodash-es';
import { useCallback, useState } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import type { SearchForm } from './SearchInput.tsx';

type Props = {
  // field: NumericSearchField;
  uiSpec: SearchFieldSpec<'numeric'>;
  formKey: FieldKey<FieldPrefix, 'fieldSpec'>;
};

export const NumericValueSearchNode = ({ uiSpec, formKey }: Props) => {
  const { t } = useLingui();
  const { control } = useFormContext<SearchForm>();
  const uiBijection = uiSpec.uiBijection ?? numericBij;

  // The text as typed, kept until the field loses focus. A partial entry such
  // as "7." parses to the stored value, so showing the number instead would
  // erase the decimal point.
  const [typed, setTyped] = useState<string>();

  const handleValueChange = useCallback(
    (value: string, originalOnChange: (...args: unknown[]) => void) => {
      setTyped(value);
      const fromUiValue = uiBijection.from(value);
      if (isNaN(fromUiValue)) {
        return;
      }
      originalOnChange(
        uiSpec.bijection ? uiSpec.bijection.to(fromUiValue) : fromUiValue,
      );
    },
    [uiSpec.bijection, uiBijection],
  );

  return (
    <Controller
      control={control}
      name={`${formKey}.value`}
      render={({ field }) => {
        // Have to do this check for TS even though we know it's true.
        if (!isNumber(field.value) && !isNumber2Tuple(field.value)) {
          return <></>;
        }

        let v = castArray(field.value)[0];
        if (uiSpec.bijection) {
          v = uiSpec.bijection.from(v);
        }

        const shown =
          typed !== undefined && (typed === '' || uiBijection.from(typed) === v)
            ? typed
            : uiBijection.to(v);

        return (
          <TextField
            label={t`Value`}
            size="small"
            value={shown}
            onChange={(e) => handleValueChange(e.target.value, field.onChange)}
            onBlur={() => {
              setTyped(undefined);
              field.onBlur();
            }}
          />
        );
      }}
    />
  );
};
