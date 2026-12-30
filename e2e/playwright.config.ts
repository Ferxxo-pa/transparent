import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    headless: true,
    viewport: { width: 390, height: 844 },
  },
  webServer: [
    {
      command: 'node --experimental-strip-types e2e/mock-backend.ts',
      url: 'http://127.0.0.1:54321/health',
      reuseExistingServer: true,
      timeout: 30_000,
      cwd: '..',
    },
    {
      command: 'npx vite --host 127.0.0.1 --port 4173',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: true,
      timeout: 60_000,
      cwd: '..',
      env: {
        VITE_E2E_AUTH: 'true',
        VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
        VITE_SUPABASE_ANON_KEY: 'e2e-anon-key',
        VITE_PRIVY_APP_ID: 'e2e-privy',
        VITE_USE_ESCROW: 'false',
        VITE_USE_EDGE_GAME_AUTH: 'false',
        VITE_SOL_STAKES_ENABLED: 'false',
        VITE_SOLANA_NETWORK: 'devnet',
        VITE_CARD_KEY_DEV: 'true',
      },
    },
  ],
});
