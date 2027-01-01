import { i18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';

/** The display name of a new weighted group, in the current language. */
export function groupLabel(num: number): string {
  return i18n._(msg`Group ${num}`);
}
