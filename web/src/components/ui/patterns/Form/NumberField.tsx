import { TextField } from '@mui/material';

export type NumberFieldProps = {
  id?: string;
  value: number;
  onChange: (value: number) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  'aria-label'?: string;

  // Fills the row's control column when unset.
  width?: number;
};

// An empty box holds NaN, so validation can say the field needs a number.
export const NumberField = ({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  'aria-label': ariaLabel,
  width,
}: NumberFieldProps) => (
  <TextField
    id={id}
    type="number"
    fullWidth={width === undefined}
    value={Number.isNaN(value) ? '' : value}
    onChange={(e) =>
      onChange(e.target.value.trim() === '' ? NaN : Number(e.target.value))
    }
    onBlur={onBlur}
    error={invalid}
    sx={(theme) => ({
      width,
      flex: 'none',
      '& input': { fontFamily: theme.typography.mono.fontFamily },
    })}
    slotProps={{
      htmlInput: {
        inputMode: 'numeric',
        'aria-describedby': describedBy,
        'aria-label': ariaLabel,
        'aria-invalid': invalid,
      },
    }}
  />
);
