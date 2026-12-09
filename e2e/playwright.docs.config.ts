import { defineConfig } from '@playwright/test';
import { SERVER_URL, WEB_PORT, WEB_URL } from './fixture/env.ts';

// Captures the docs screenshots into docs/assets. Run with
// `pnpm docs:screenshots`, which points E2E_DATA_DIR at .data-docs and pins
// TZ so slot schedules, the server, and the browser agree on local time.

export default defineConfig({
  testDir: './docs-screenshots',
  testMatch: /\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    baseURL: WEB_URL,
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    locale: 'en-US',
    actionTimeout: 10_000,
  },
  webServer: [
    {
      name: 'server',
      command: 'tsx fixture/startServer.ts',
      url: `${SERVER_URL}/api/version`,
      timeout: 120_000,

      // Reusing a running server keeps its database, so single shots can be
      // retaken with --grep without seeding again.
      reuseExistingServer: true,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'web',
      command: `pnpm --filter @tunarr/web exec vite --port ${WEB_PORT} --strictPort`,
      url: `${WEB_URL}/web/`,
      timeout: 120_000,
      reuseExistingServer: true,
      env: { VITE_TUNARR_BACKEND_URI: SERVER_URL },
    },
  ],
});
