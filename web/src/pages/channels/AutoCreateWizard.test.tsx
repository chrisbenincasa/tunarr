import { getApiMediaSourcesQueryKey } from '@/generated/@tanstack/react-query.gen.ts';
import { loadCatalog } from '@/i18n.ts';
import { DayjsContext } from '@/providers/DayjsContext.tsx';
import {
  renderWithProviders,
  screen,
  seededQueryClient,
} from '@/test/utils.tsx';
import {
  ClassicTvDayPreset,
  WeightedMixPreset,
} from '@tunarr/shared/channel-templates';
import type { ChannelPreset } from '@tunarr/types/api';
import type { MediaSourceSettings } from '@tunarr/types';
import dayjs from 'dayjs';
import 'dayjs/locale/it';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AutoCreateWizard, ReviewStep } from './AutoCreateWizard.tsx';

vi.mock('@tanstack/react-router', () => import('@/test/routerMock.tsx'));

const mocks = vi.hoisted(() => ({
  createError: null as Error | null,
  presets: [] as ChannelPreset[],
}));

vi.mock('@/hooks/useAutoChannel', () => ({
  useAutoChannelPresets: () => ({ data: mocks.presets, isLoading: false }),
  useRolePreviews: () => ({}),
  useAutoCreateChannel: () => ({
    mutate: vi.fn(),
    isPending: false,
    error: mocks.createError,
  }),
}));

const HOUR = 60 * 60 * 1000;

const localSource: MediaSourceSettings = {
  id: 'local-1',
  name: 'My Local',
  type: 'local',
  mediaType: 'movies',
  paths: [],
  pathReplacements: [],
  libraries: [],
};

// Finds the paragraph whose whole text, numbers included, is `text`.
function paragraph(text: string) {
  return screen.getByText(
    (_, element) => element?.tagName === 'P' && element.textContent === text,
  );
}

const italianDayjs = {
  dayjs: (date?: dayjs.ConfigType) => dayjs(date).locale('it'),
};

describe('AutoCreateWizard in Italian', () => {
  beforeEach(async () => {
    await loadCatalog('it');
  });

  afterEach(async () => {
    mocks.createError = null;
    mocks.presets = [];
    await loadCatalog('en');
  });

  test('translates the page header, steps and missing source notice', () => {
    renderWithProviders(<AutoCreateWizard />, {
      queryClient: seededQueryClient([[getApiMediaSourcesQueryKey(), []]]),
    });

    expect(screen.getByText('Crea canale automaticamente')).toBeInTheDocument();
    expect(screen.getByText('Scegli lo stile')).toBeInTheDocument();
    expect(screen.getByText('Scegli i contenuti')).toBeInTheDocument();
    expect(screen.getByText('Riepilogo e creazione')).toBeInTheDocument();
    expect(
      screen.getByText('Aggiungi prima una sorgente multimediale'),
    ).toBeInTheDocument();
    expect(screen.getByText('Vai alle sorgenti')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Indietro' })).toBeDisabled();
  });

  test('translates the create error', () => {
    mocks.createError = new Error('boom');
    renderWithProviders(<AutoCreateWizard />, {
      queryClient: seededQueryClient([[getApiMediaSourcesQueryKey(), []]]),
    });

    expect(
      screen.getByText('Impossibile creare il canale: boom'),
    ).toBeInTheDocument();
  });

  test('names the starting weighted groups in Italian', async () => {
    mocks.presets = [WeightedMixPreset];
    const { user } = renderWithProviders(<AutoCreateWizard />, {
      queryClient: seededQueryClient([
        [getApiMediaSourcesQueryKey(), [localSource]],
      ]),
    });

    await user.click(screen.getByText(WeightedMixPreset.name));

    expect((await screen.findAllByText('Gruppo 1')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Group 1')).not.toBeInTheDocument();
  });

  test('translates the review step and pluralizes its counts', () => {
    renderWithProviders(
      <ReviewStep
        preset={WeightedMixPreset}
        totalPrograms={1}
        roleCount={2}
        channelName=""
        channelNumber={undefined}
        onNameChange={vi.fn()}
        onNumberChange={vi.fn()}
        weightedGroups={[{ role: 'group_1', label: 'Group 1', weight: 3 }]}
        timeBlocks={[]}
        onExport={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Nome del canale')).toBeInTheDocument();
    expect(
      screen.getByText('Lascia vuoto per assegnarlo automaticamente'),
    ).toBeInTheDocument();
    expect(screen.getByText('Gruppi pesati')).toBeInTheDocument();
    expect(screen.getByText('Tipo di palinsesto')).toBeInTheDocument();
    expect(paragraph('1 programma in 2 gruppi')).toBeInTheDocument();
    expect(paragraph('peso 3')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Esporta modello' }),
    ).toBeInTheDocument();
  });

  test('shows block start times in the language clock', () => {
    renderWithProviders(
      <DayjsContext.Provider value={italianDayjs}>
        <ReviewStep
          preset={ClassicTvDayPreset}
          totalPrograms={10}
          roleCount={1}
          channelName=""
          channelNumber={undefined}
          onNameChange={vi.fn()}
          onNumberChange={vi.fn()}
          weightedGroups={[]}
          timeBlocks={[
            { role: 'primetime', label: 'Primetime', startTime: 20 * HOUR },
          ]}
          onExport={vi.fn()}
        />
      </DayjsContext.Provider>,
    );

    expect(screen.getByText('Blocchi orari')).toBeInTheDocument();
    expect(screen.getByText('20:00')).toBeInTheDocument();
    expect(screen.queryByText('8:00 PM')).not.toBeInTheDocument();
  });
});
