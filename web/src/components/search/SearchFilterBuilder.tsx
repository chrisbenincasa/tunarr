import { Trans, useLingui } from '@lingui/react/macro';
import { Clear, Help, WrapText } from '@mui/icons-material';
import {
  FormControl,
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
import { Controller, useFormContext, useWatch } from 'react-hook-form';
import { isNonEmptyString } from '../../helpers/util.ts';
import { useSearchQueryParser } from '../../hooks/useSearchQueryParser.ts';
import { PointAndClickSearchBuilder } from './PointAndClickSearchBuilder.tsx';
import type { SearchForm } from './SearchInput.tsx';
import { SearchInputToggle } from './SearchInputToggle.tsx';

// Expressions longer than this, or with a line break, get the format button.
const LONG_FILTER_CHARS = 80;

// Sizes each adornment to one text line (MUI's input line height) at the top
// of the box, so icons center on the first line as the box grows.
const firstLineAdornmentSx = {
  alignSelf: 'flex-start',
  height: '1.4375em',
  maxHeight: 'none',
} as const;

// Enter submits the surrounding form, if there is one, and never inserts a
// newline. Shift+Enter inserts one.
function handleFilterKeyDown(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) {
    return;
  }
  e.preventDefault();
  e.currentTarget.closest('form')?.requestSubmit();
}

type SearchBuilderProps = {
  mediaSourceId?: MediaSourceId;
  libraryId?: string;
};

export function SearchFilterBuilder({
  libraryId,
  mediaSourceId,
}: SearchBuilderProps) {
  const { t } = useLingui();
  const formMethods = useFormContext<SearchForm>();

  const { getSearchExpression, parseToSearchFilterOrNull } =
    useSearchQueryParser();
  const [queryBuilderType] = formMethods.watch(['queryBuilderType']);
  const filter = useWatch({ control: formMethods.control, name: 'filter' });

  const expression = filter.type === 'text' ? filter.expression : '';
  const isMultiLine = expression.includes('\n');
  const showFormatButton = expression.length > LONG_FILTER_CHARS || isMultiLine;
  const parsedFilter = useMemo(
    () => (showFormatButton ? parseToSearchFilterOrNull(expression) : null),
    [showFormatButton, parseToSearchFilterOrNull, expression],
  );

  const formatTooltip = !parsedFilter
    ? t`Fix the filter to format it`
    : isMultiLine
      ? t`Collapse to one line`
      : t`Format as multiple lines`;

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
          <Stack direction="row" gap={2} alignItems="flex-start">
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
                      maxRows={10}
                      onKeyDown={handleFilterKeyDown}
                      sx={(theme) => ({
                        '& textarea': {
                          fontFamily: theme.typography.mono.fontFamily,
                          resize: 'vertical',
                          tabSize: 2,
                        },
                      })}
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
                          endAdornment: (
                            <>
                              {showFormatButton && (
                                <InputAdornment
                                  position="end"
                                  sx={firstLineAdornmentSx}
                                >
                                  <Tooltip title={formatTooltip}>
                                    <span>
                                      <IconButton
                                        aria-label={t`Format filter`}
                                        aria-pressed={isMultiLine}
                                        disabled={!parsedFilter}
                                        color={
                                          isMultiLine ? 'primary' : 'default'
                                        }
                                        onClick={() => {
                                          if (!parsedFilter) {
                                            return;
                                          }
                                          field.onChange(
                                            isMultiLine
                                              ? search.searchFilterToString(
                                                  parsedFilter,
                                                )
                                              : search.searchFilterToPrettyString(
                                                  parsedFilter,
                                                ),
                                          );
                                        }}
                                      >
                                        <WrapText />
                                      </IconButton>
                                    </span>
                                  </Tooltip>
                                </InputAdornment>
                              )}
                              {isNonEmptyString(field.value) && (
                                <InputAdornment
                                  position="end"
                                  sx={firstLineAdornmentSx}
                                >
                                  <IconButton
                                    onClick={() => field.onChange('')}
                                  >
                                    <Clear />
                                  </IconButton>
                                </InputAdornment>
                              )}
                              <InputAdornment
                                position="end"
                                sx={firstLineAdornmentSx}
                              >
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
                    {/* Centers the toggle on a one-row filter box. */}
                    <FormControl
                      sx={(theme) => ({
                        minWidth: '96px',
                        mt: theme.density === 'dense' ? '-3px' : '5px',
                      })}
                    >
                      <SearchInputToggle />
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
