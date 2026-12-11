import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

describe('getTunarrVersion', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('@/generated/env.js');
  });

  test('appends TUNARR_BUILD commit SHA for edge builds', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TUNARR_VERSION', 'v2026.12.0');
    vi.stubEnv('TUNARR_BUILD', 'abc1234');
    vi.stubEnv('TUNARR_EDGE_BUILD', 'true');

    const { getTunarrVersion } = await import('./version.ts');
    expect(getTunarrVersion()).toBe('2026.12.0-abc1234');
  });

  test('omits TUNARR_BUILD commit SHA for non-edge builds', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TUNARR_VERSION', 'v2026.12.0');
    vi.stubEnv('TUNARR_BUILD', 'abc1234');
    vi.stubEnv('TUNARR_EDGE_BUILD', 'false');

    const { getTunarrVersion } = await import('./version.ts');
    expect(getTunarrVersion()).toBe('2026.12.0');
  });

  test('reads inlined BUILD_ENV values when process.env is unset', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TUNARR_VERSION', '');
    vi.stubEnv('TUNARR_BUILD', '');
    vi.stubEnv('TUNARR_EDGE_BUILD', '');

    vi.doMock('@/generated/env.js', () => {
      const BUILD_ENV: Record<string, string> = {
        TUNARR_VERSION: '2026.12.0',
        TUNARR_BUILD: 'deadbeef',
        TUNARR_EDGE_BUILD: 'true',
      };
      return {
        BUILD_ENV,
        BUILD_ENV_KEYS: new Set(Object.keys(BUILD_ENV)),
      };
    });

    const { getBooleanEnvVar, TUNARR_ENV_VARS } = await import('./env.ts');
    expect(getBooleanEnvVar(TUNARR_ENV_VARS.IS_EDGE_BUILD_ENV_VAR, false)).toBe(
      true,
    );

    const { getTunarrVersion } = await import('./version.ts');
    expect(getTunarrVersion()).toBe('2026.12.0-deadbeef');
  });
});
