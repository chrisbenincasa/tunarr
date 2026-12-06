import type { SizeTokens } from '../../../../themeTokens.ts';

export const PhoneHeaderHeight = 56;
export const PhoneChipHeight = 36;
export const PhoneChipRowPaddingY = 10;
export const PhoneSectionPagesHeight =
  PhoneChipHeight + PhoneChipRowPaddingY * 2;

export const ShellHeaderHeightCssVar = '--tunarr-shell-header-height';

export const shellHeaderHeight = (
  sizes: Pick<SizeTokens, 'shellBarHeight' | 'subTabHeight'>,
  { phone, hasSectionPages }: { phone: boolean; hasSectionPages: boolean },
): number => {
  if (phone) {
    return PhoneHeaderHeight + (hasSectionPages ? PhoneSectionPagesHeight : 0);
  }
  return sizes.shellBarHeight + (hasSectionPages ? sizes.subTabHeight : 0);
};

export const shellHeaderHeightCss = (fallbackPx: number): string =>
  `var(${ShellHeaderHeightCssVar}, ${fallbackPx}px)`;
