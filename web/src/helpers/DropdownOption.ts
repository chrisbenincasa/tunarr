import type { MessageDescriptor } from '@lingui/core';

export type DropdownOption<T extends string | number> = {
  value: T;
  description: string;
  helperText?: string;
  disabled?: boolean;
};

/**
 * A dropdown option whose text goes through Lingui. Render it with
 * `t(option.description)`.
 */
export type TranslatableDropdownOption<T extends string | number> = {
  value: T;
  description: MessageDescriptor;
  helperText?: MessageDescriptor;
  disabled?: boolean;
};
