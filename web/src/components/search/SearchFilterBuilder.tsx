import { Trans, useLingui } from '@lingui/react/macro';
import { Clear, Help, WrapText } from '@mui/icons-material';
import {
  FormControl,
  FormHelperText,
  IconButton,
  InputAdornment,
  Link,
  Stack,
  TextField,
  Tooltip,
} from '@mui/material';
import type { MediaSourceId } from '@tunarr/shared';
import { search } from '@tunarr/shared/util';
import { isEmpty, isNil } from 'lodash-es';
import type { KeyboardEvent } from 'react';
import { useCallback, useMemo } from 'react';
import type { FieldPathValue, Validate } from 'react-hook-form';
import { Controller, useFormContext } from 'react-hook-form';
import { isNonEmptyString } from '../../helpers/util.ts';
import { useSearchQueryParser } from '../../hooks/useSearchQueryParser.ts';
import { PointAndClickSearchBuilder } from './PointAndClickSearchBuilder.tsx';
import type { SearchForm } from './SearchInput.tsx';
import { SearchInputToggle } from './SearchInputToggle.tsx';

type SearchBuilderProps = {
  mediaSourceId?: MediaSourceId;
  libraryId?: string;
};

// Enter submits the search, as it did when this was a single-line input.
// Shift+Enter inserts a newline.
function submitOnEnter(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) {
    return;
  }
  if (e.target instanceof HTMLTextAreaElement && e.target.form) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
}

// Expressions longer than this get the format button.
const FORMAT_BUTTON_MIN_LENGTH = 80;

type FormatFilterButtonProps = {
  expression: string;
  onChange: (expression: string) => void;
};

// Toggles the expression between the one-line form and the pretty form. The
// pressed state comes from the text, so a saved filter (always one line)
// loads unpressed.
function FormatFilterButton({ expression, onChange }: FormatFilterButtonProps) {
  const { t } = useLingui();
  const { parseToSearchFilterOrNull } = useSearchQueryParser();
  const multiLine = expression.includes('\n');
  const visible = multiLine || expression.length > FORMAT_BUTTON_MIN_LENGTH;

  const filter = useMemo(
    () => (visible ? parseToSearchFilterOrNull(expression) : null),
    [visible, expression, parseToSearchFilterOrNull],
  );

  if (!visible) {
    return null;
  }

  const title = !filter
    ? t`Fix the filter to format it`
    : multiLine
      ? t`Collapse to one line`
      : t`Format as multiple lines`;

  return (
    <InputAdornment position="end">
      <Tooltip title={title} placement="top">
        <span>
          <IconButton
            aria-label={t`Format filter`}
            aria-pressed={multiLine}
            color={multiLine ? 'primary' : 'default'}
            disabled={!filter}
            onClick={() => {
              if (!filter) {
                return;
              }
              onChange(
                multiLine
                  ? search.searchFilterToString(filter)
                  : search.searchFilterToPrettyString(filter),
              );
            }}
          >
            <WrapText />
          </IconButton>
        </span>
      </Tooltip>
    </InputAdornment>
  );
}

export function SearchFilterBuilder({
  libraryId,
  mediaSourceId,
}: SearchBuilderProps) {
  const { t } = useLingui();
  const formMethods = useFormContext<SearchForm>();

  const { getSearchExpression } = useSearchQueryParser();
  const [queryBuilderType] = formMethods.watch(['queryBuilderType']);

  const validateFilterExpression: Validate<
    FieldPathValue<SearchForm, 'filter.expression'>,
    SearchForm
  > = useCallback(
    (value) => {
      if (isNil(value) || isEmpty(value)) {
        return true;
      }
      const expr = getSearchExpression(value);
      if (!expr || expr.type === 'error') {
        return false;
      }
      return true;
    },
    [getSearchExpression],
  );

  return (
    <>
      <Stack gap={2}>
        {queryBuilderType === 'text' ? (
          <Stack direction="row" gap={2} alignItems={'center'}>
            <Controller
              name="filter.expression"
              control={formMethods.control}
              rules={{
                validate: {
                  validExpression: validateFilterExpression,
                },
              }}
              render={({ field, fieldState }) => {
                return (
                  <>
                    <TextField
                      label={t`Filter`}
                      multiline
                      minRows={1}
                      maxRows={8}
                      onKeyDown={submitOnEnter}
                      error={!!fieldState.error}
                      helperText={
                        fieldState.error?.type === 'validExpression' ? (
                          <span>
                            <Trans>
                              Could not parse this filter expression. Check the{' '}
                              <Link
                                href="https://tunarr.com/misc/search"
                                target="_blank"
                              >
                                documentation
                              </Link>{' '}
                              for information about filter expressions.
                            </Trans>
                          </span>
                        ) : (
                          <span> </span>
                        )
                      }
                      slotProps={{
                        input: {
                          spellCheck: false,

                          // Adornments stay on the first text line as the
                          // box grows. 1.4375em is one line of InputBase.
                          sx: (theme) => ({
                            alignItems: 'flex-start',
                            fontFamily: theme.typography.mono.fontFamily,
                            '& textarea': {
                              resize: 'vertical',
                            },
                            '& .MuiInputAdornment-root': {
                              height: '1.4375em',
                              maxHeight: 'none',
                            },
                          }),
                          endAdornment: (
                            <>
                              <FormatFilterButton
                                expression={field.value}
                                onChange={field.onChange}
                              />
                              {isNonEmptyString(field.value) && (
                                <InputAdornment position="end">
                                  <IconButton
                                    onClick={() => field.onChange('')}
                                  >
                                    <Clear />
                                  </IconButton>
                                </InputAdornment>
                              )}
                              <InputAdornment position="end">
                                <Tooltip
                                  title={t`Add a filter expression to fine-tune results of the search`}
                                  placement="top"
                                  sx={{ textAlign: 'center' }}
                                  slotProps={{
                                    popper: {
                                      sx: {
                                        textAlign: 'center',
                                      },
                                    },
                                  }}
                                >
                                  <IconButton>
                                    <Help />
                                  </IconButton>
                                </Tooltip>
                              </InputAdornment>
                            </>
                          ),
                        },
                      }}
                      fullWidth
                      {...field}
                    />
                    <FormControl sx={{ minWidth: '96px' }}>
                      <SearchInputToggle />
                      <FormHelperText>
                        {fieldState.error?.type === 'validExpression' ? (
                          ' '
                        ) : (
                          <span> </span>
                        )}
                      </FormHelperText>
                    </FormControl>
                  </>
                );
              }}
            />
          </Stack>
        ) : (
          <PointAndClickSearchBuilder
            mediaSourceId={mediaSourceId}
            libraryId={libraryId}
          />
        )}
      </Stack>
    </>
  );
}
