import { getApiMediaSourcesQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import { loadCatalog } from '@/i18n.ts';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
} from '@/test/utils.tsx';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AdvancedFilterSection } from './AdvancedFilterSection.tsx';
import { BlockConfigurator } from './BlockConfigurator.tsx';
import { ContentPreview } from './ContentPreview.tsx';
import { DynamicRoleManager } from './DynamicRoleManager.tsx';
import { GlobalContentControls } from './GlobalContentControls.tsx';
import { SimpleContentControls } from './SimpleContentControls.tsx';
import { SingleShowPicker } from './content-pickers/SingleShowPicker.tsx';
import { YearRangePicker } from './content-pickers/YearRangePicker.tsx';

const HOUR = 60 * 60 * 1000;

const noTypes = {
  episode: 0,
  movie: 0,
  music_video: 0,
  other_video: 0,
  remote_stream: 0,
  track: 0,
};

// Finds the element whose whole text, numbers included, is `text`.
function textOf(tag: string, text: string) {
  return screen.getByText(
    (_, element) => element?.tagName === tag && element.textContent === text,
  );
}

function noSources() {
  return seededQueryClient([[getApiMediaSourcesQueryKey(), []]]);
}

describe('auto-channel components in Italian', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    await loadCatalog('en');
  });

  test('ContentPreview translates the counts and headings', () => {
    renderWithProviders(
      <ContentPreview
        isLoading={false}
        error={null}
        preview={{
          totalPrograms: 3,
          totalDurationMs: 2 * HOUR,
          byType: { ...noTypes, movie: 2, episode: 1 },
          topShows: [{ name: 'Lost', episodeCount: 4 }],
          sampleIds: [],
        }}
      />,
    );

    expect(textOf('P', '3 programmi')).toBeInTheDocument();
    expect(textOf('P', '2h in totale')).toBeInTheDocument();
    expect(textOf('P', '2 film')).toBeInTheDocument();
    expect(textOf('P', '1 episodio')).toBeInTheDocument();
    expect(textOf('P', '4 episodi')).toBeInTheDocument();
    expect(screen.getByText('Serie con più episodi')).toBeInTheDocument();
  });

  test('ContentPreview translates the error and the empty result', () => {
    const { unmount } = renderWithProviders(
      <ContentPreview
        isLoading={false}
        error={new Error('boom')}
        preview={undefined}
      />,
    );
    expect(
      screen.getByText("Impossibile mostrare l'anteprima dei contenuti: boom"),
    ).toBeInTheDocument();
    unmount();

    renderWithProviders(
      <ContentPreview
        isLoading={false}
        error={null}
        preview={{
          totalPrograms: 0,
          totalDurationMs: 0,
          byType: noTypes,
          topShows: [],
          sampleIds: [],
        }}
      />,
    );
    expect(
      screen.getByText(/^Nessun contenuto corrisponde alla ricerca\./),
    ).toBeInTheDocument();
  });

  test('BlockConfigurator translates its labels and names new blocks', async () => {
    const onBlocksChange = vi.fn();
    const { user } = renderWithProviders(
      <BlockConfigurator
        blocks={[
          { role: 'block_1', label: 'Blocco 1', startTime: 8 * HOUR },
          { role: 'block_2', label: 'Blocco 2', startTime: 8 * HOUR },
        ]}
        onBlocksChange={onBlocksChange}
        min={1}
        max={4}
        renderRoleContent={() => null}
      />,
    );

    expect(screen.getAllByText('Orario:')).toHaveLength(2);
    expect(screen.getAllByLabelText('Ora')).toHaveLength(2);
    expect(
      screen.getAllByText(
        "Un altro blocco inizia a quest'ora. Scegli un orario diverso.",
      ),
    ).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: 'Rimuovi Blocco 1' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Aggiungi blocco' }));

    expect(onBlocksChange).toHaveBeenCalledWith([
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ role: 'block_3', label: 'Blocco 3' }),
    ]);
  });

  test('DynamicRoleManager translates its labels and names new groups', async () => {
    const onGroupsChange = vi.fn();
    const { user } = renderWithProviders(
      <DynamicRoleManager
        groups={[{ role: 'group_1', label: 'Gruppo 1', weight: 1 }]}
        onGroupsChange={onGroupsChange}
        min={1}
        max={4}
        renderRoleContent={() => null}
      />,
    );

    expect(screen.getByText('Peso:')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Rimuovi Gruppo 1' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Aggiungi gruppo' }));

    expect(onGroupsChange).toHaveBeenCalledWith([
      expect.anything(),
      { role: 'group_2', label: 'Gruppo 2', weight: 1 },
    ]);
  });

  test('SimpleContentControls translates the source, library and type labels', () => {
    renderWithProviders(
      <SimpleContentControls query={{}} onQueryChange={() => {}} />,
      { queryClient: noSources() },
    );

    expect(screen.getAllByText('Sorgente multimediale').length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText('Librerie').length).toBeGreaterThan(0);
    for (const chip of ['Film', 'Episodi', 'Musica']) {
      expect(screen.getByRole('button', { name: chip })).toBeInTheDocument();
    }
  });

  test('GlobalContentControls translates its heading and labels', () => {
    renderWithProviders(
      <GlobalContentControls context={{}} onContextChange={() => {}} />,
      { queryClient: noSources() },
    );

    expect(screen.getByText('Sorgente dei contenuti')).toBeInTheDocument();
    expect(screen.getAllByText('Sorgente multimediale').length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText('Libreria').length).toBeGreaterThan(0);
  });

  test('AdvancedFilterSection translates its title', () => {
    renderWithProviders(
      <AdvancedFilterSection filterString="" onFilterStringChange={() => {}} />,
      { queryClient: noSources() },
    );

    expect(screen.getByText('Filtro avanzato')).toBeInTheDocument();
  });

  test('YearRangePicker translates decades and the custom range', () => {
    renderWithProviders(
      <YearRangePicker
        value={{ start: 1990, end: 1999 }}
        onChange={() => {}}
      />,
    );

    expect(
      screen.getByRole('button', { name: "Anni '90" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Anni 2000' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Personalizzato:')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Inizio')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Fine')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Applica' })).toBeInTheDocument();
    expect(textOf('P', 'Contenuti dal 1990 al 1999')).toBeInTheDocument();
  });

  test('SingleShowPicker translates its label and hints', async () => {
    const { user } = renderWithProviders(
      <SingleShowPicker value={null} onChange={() => {}} />,
    );

    const input = screen.getByLabelText('Cerca una serie');
    expect(input).toHaveAttribute(
      'placeholder',
      'Scrivi almeno 2 caratteri...',
    );

    await user.click(input);

    expect(
      await screen.findByText('Scrivi per cercare...'),
    ).toBeInTheDocument();
  });
});
