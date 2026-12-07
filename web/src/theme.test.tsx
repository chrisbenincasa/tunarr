import { renderWithProviders } from '@/test/utils';
import { Switch } from '@mui/material';
import { describe, expect, test } from 'vitest';

const switchParts = (container: HTMLElement) => {
  const part = (name: string) => {
    const el = container.querySelector(`.MuiSwitch-${name}`);
    if (!el) {
      throw new Error(`Switch has no ${name}`);
    }
    return getComputedStyle(el);
  };
  return {
    root: part('root'),
    thumb: part('thumb'),
    switchBase: part('switchBase'),
  };
};

const px = (value: string) => Number.parseFloat(value);

describe('Switch theme', () => {
  // The thumb sits inside the track with the same gap on every side, unchecked
  // and checked.
  test.each(['medium', 'small'] as const)(
    'a %s switch keeps its thumb centered in the track',
    (size) => {
      const { container } = renderWithProviders(
        <Switch size={size} defaultChecked />,
      );
      const { root, thumb, switchBase } = switchParts(container);

      const gap = px(switchBase.padding);
      expect(px(thumb.height) + gap * 2).toBe(px(root.height));

      const travel = px(root.width) - px(thumb.width) - gap * 2;
      expect(switchBase.transform).toBe(`translateX(${travel}px)`);
    },
  );
});
