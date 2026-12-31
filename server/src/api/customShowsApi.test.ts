import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { describe, expect, test, vi } from 'vitest';
import type { ZodTypeProvider } from '../util/zod.ts';

vi.mock('../container.ts', () => ({ container: { get: vi.fn() } }));

const { customShowsApiV2 } = await import('./customShowsApi.ts');

const showId = '00000000-0000-4000-8000-000000000001';

describe('POST /custom-shows/:id/sync', () => {
  test('returns the show after a sync', async () => {
    const syncShow = vi.fn().mockResolvedValue(undefined);
    const serverCtx = {
      customShowDB: {
        getShow: vi.fn().mockResolvedValue({
          uuid: showId,
          name: 'Playlist',
          content: [],
          syncMediaSourceId: 'source-1',
          syncMediaSourceType: 'jellyfin',
          syncExternalPlaylistId: 'playlist-1',
          lastSyncedAt: new Date(1_000),
          streamSelectionProfileId: null,
        }),
      },
      customShowSyncService: { syncShow, isShowSyncing: () => false },
    };

    const app = Fastify().withTypeProvider<ZodTypeProvider>();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    app.addHook('onRequest', (req, _, done) => {
      Object.assign(req, { serverCtx });
      done();
    });
    await app.register(customShowsApiV2);

    const res = await app.inject({
      method: 'POST',
      url: `/custom-shows/${showId}/sync`,
    });

    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      id: showId,
      syncMediaSourceType: 'jellyfin',
      isSyncing: false,
    });
    expect(syncShow).toHaveBeenCalledWith(showId);
    await app.close();
  });
});
