import type { Playlist } from '@tunarr/types';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { describe, expect, test, vi } from 'vitest';
import { QueryError } from '../external/BaseApiClient.ts';
import { Result } from '../types/result.ts';
import type { ZodTypeProvider } from '../util/zod.ts';

vi.mock('../container.ts', () => ({ container: { get: vi.fn() } }));

const { embyApiRouter } = await import('./embyApi.ts');
const { jellyfinApiRouter } = await import('./jellyfinApi.ts');

const sourceId = '00000000-0000-4000-8000-000000000001';

describe.each([
  { type: 'jellyfin', other: 'emby', router: jellyfinApiRouter },
  { type: 'emby', other: 'jellyfin', router: embyApiRouter },
] as const)(
  'GET /$type/:mediaSourceId/playlists',
  ({ type, other, router }) => {
    const playlist: Playlist = {
      type: 'playlist',
      uuid: '00000000-0000-4000-8000-000000000002',
      externalId: 'playlist-1',
      title: 'Movies',
      childCount: 3,
      sourceType: type,
      mediaSourceId: sourceId,
      libraryId: '',
    };

    async function get(
      query: string,
      options: { source?: { type: string }; fails?: boolean } = {},
    ) {
      const getPlaylists = vi
        .fn()
        .mockResolvedValue(
          options.fails
            ? Result.failure(QueryError.create('generic_request_error', 'boom'))
            : Result.success({ total: 1, size: 1, result: [playlist] }),
        );
      const getClient = () => Promise.resolve({ getPlaylists });
      const source = 'source' in options ? options.source : { type };
      const serverCtx = {
        mediaSourceDB: { getById: () => Promise.resolve(source) },
        mediaSourceApiFactory: {
          getJellyfinApiClientForMediaSource: getClient,
          getEmbyApiClientForMediaSource: getClient,
        },
      };

      const app = Fastify().withTypeProvider<ZodTypeProvider>();
      app.setValidatorCompiler(validatorCompiler);
      app.setSerializerCompiler(serializerCompiler);
      app.addHook('onRequest', (req, _, done) => {
        Object.assign(req, { serverCtx });
        done();
      });
      await app.register(router);

      const res = await app.inject({
        method: 'GET',
        url: `/${type}/${sourceId}/playlists${query}`,
      });
      await app.close();
      return { res, getPlaylists };
    }

    test('returns the playlists of the source', async () => {
      const { res, getPlaylists } = await get('');

      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({
        total: 1,
        result: [{ externalId: 'playlist-1', title: 'Movies', childCount: 3 }],
      });
      expect(getPlaylists).toHaveBeenCalledWith(null);
    });

    test('passes the page to the server', async () => {
      const { getPlaylists } = await get('?offset=20&limit=10');

      expect(getPlaylists).toHaveBeenCalledWith({ offset: 20, limit: 10 });
    });

    test('rejects an invalid page', async () => {
      const { res, getPlaylists } = await get('?offset=0&limit=0');

      expect(res.statusCode).toBe(400);
      expect(getPlaylists).not.toHaveBeenCalled();
    });

    test('rejects a missing source and a source of another type', async () => {
      const missing = await get('', { source: undefined });
      const wrongType = await get('', { source: { type: other } });

      expect(missing.res.statusCode).toBe(400);
      expect(wrongType.res.statusCode).toBe(400);
      expect(wrongType.getPlaylists).not.toHaveBeenCalled();
    });

    test('returns an error when the server cannot list playlists', async () => {
      const { res } = await get('', { fails: true });

      expect(res.statusCode).toBe(500);
      expect(res.json()).toMatchObject({ message: 'boom' });
    });
  },
);
