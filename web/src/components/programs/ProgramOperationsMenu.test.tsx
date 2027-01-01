import { makeShowGrouping } from '@/test/programFixtures.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
} from '@/test/utils.tsx';
import { describe, expect, test, vi } from 'vitest';
import { getApiProgramGroupingsByIdQueryKey } from '../../generated/@tanstack/react-query.gen.ts';
import ProgramDetailsDialog from './ProgramDetailsDialog.tsx';
import { ProgramOperationsMenu } from './ProgramOperationsMenu.tsx';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const noop = () => {};

const renderMenu = (programType: 'movie' | 'show') =>
  renderWithProviders(
    <ProgramOperationsMenu
      programId="program-1"
      programType={programType}
      anchorEl={document.body}
      open
      onClose={noop}
    />,
  );

describe('ProgramOperationsMenu', () => {
  test('offers troubleshooting only for playable programs', () => {
    const { unmount } = renderMenu('movie');
    expect(screen.getByText('Troubleshoot')).toBeInTheDocument();
    unmount();

    renderMenu('show');
    expect(screen.queryByText('Troubleshoot')).not.toBeInTheDocument();
  });
});

describe('ProgramDetailsDialog', () => {
  const show = makeShowGrouping('show-1');

  const renderDialog = (panelVisibility?: { metadata: boolean }) =>
    renderWithProviders(
      <ProgramDetailsDialog
        open
        onClose={noop}
        programId={show.uuid}
        programType="show"
        panelVisibility={panelVisibility}
      />,
      {
        queryClient: seededQueryClient([
          [
            getApiProgramGroupingsByIdQueryKey({ path: { id: show.uuid } }),
            show,
          ],
        ]),
      },
    );

  test('hiding a panel in one dialog does not hide it in the next', () => {
    const { unmount } = renderDialog({ metadata: false });
    expect(screen.getByRole('tab', { name: 'Show Info' })).toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Overview' }),
    ).not.toBeInTheDocument();
    unmount();

    renderDialog();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument();
  });
});
