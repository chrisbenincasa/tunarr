import { renderWithProviders, screen } from '@/test/utils';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ChannelOptionsMenu } from './ChannelOptionsMenu.tsx';
import { makeStoryChannel } from './channelStoryFixtures.ts';

const { createChannel } = vi.hoisted(() => ({ createChannel: vi.fn() }));

vi.mock('@/generated/@tanstack/react-query.gen.ts', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/generated/@tanstack/react-query.gen.ts')
    >();
  return {
    ...actual,
    createChannelV2Mutation: () => ({ mutationFn: createChannel }),
  };
});

describe('ChannelOptionsMenu', () => {
  test('ignores a second Duplicate click until the first copy settles', async () => {
    let settle = () => {};
    createChannel.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );

    // The menu stays open here, which stands in for the exit transition
    // during which a real menu is still mounted and clickable.
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <ChannelOptionsMenu
            row={makeStoryChannel({ name: 'Cartoons' })}
            anchorEl={document.body}
            open
            onClose={() => {}}
          />
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const { user } = renderWithProviders(<RouterProvider router={router} />);

    const duplicate = await screen.findByRole('menuitem', {
      name: 'Duplicate Channel',
    });
    await user.click(duplicate);
    await user.click(duplicate);
    expect(createChannel).toHaveBeenCalledTimes(1);

    act(() => settle());

    // onSettled runs a few ticks after the promise resolves, so retry the
    // click until it goes through.
    await waitFor(async () => {
      await user.click(duplicate);
      expect(createChannel).toHaveBeenCalledTimes(2);
    });
  });
});
