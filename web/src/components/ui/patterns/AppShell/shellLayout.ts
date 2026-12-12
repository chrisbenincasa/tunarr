import type { SizeTokens } from '../../../../themeTokens.ts';

export const PhoneHeaderHeight = 56;
export const PhoneChipHeight = 36;
export const PhoneChipRowPaddingY = 10;
export const ShellDividerWidth = 1;
export const ShellLogoHeight = 32;

export const ShellHeaderHeightCssVar = '--tunarr-shell-header-height';

// Height of the sticky header box, dividers included. A storybook play
// function checks this against the rendered header.
export const shellHeaderHeight = (
  sizes: Pick<SizeTokens, 'shellBarHeight' | 'subTabHeight'>,
  { phone, hasSectionPages }: { phone: boolean; hasSectionPages: boolean },
): number => {
  const barHeight = phone ? PhoneHeaderHeight : sizes.shellBarHeight;
  if (!hasSectionPages) {
    return barHeight + ShellDividerWidth;
  }

  // Desktop tabs have a bottom divider. Phone chips have one above and below.
  const sectionPagesHeight = phone
    ? PhoneChipHeight + PhoneChipRowPaddingY * 2 + ShellDividerWidth * 2
    : sizes.subTabHeight + ShellDividerWidth;
  return barHeight + sectionPagesHeight;
};

export const shellHeaderHeightCss = (fallbackPx: number): string =>
  `var(${ShellHeaderHeightCssVar}, ${fallbackPx}px)`;

// Reads the header height that an element inside the shell inherits.
export const readShellHeaderHeight = (
  el: Element,
  fallbackPx: number,
): number => {
  const value = Number.parseFloat(
    getComputedStyle(el).getPropertyValue(ShellHeaderHeightCssVar),
  );
  return Number.isNaN(value) ? fallbackPx : value;
};
