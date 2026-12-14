import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['checkout-providers.spec.ts', 'storefront-layout.spec.ts'],
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:3201',
    serviceWorkers: 'block',
    launchOptions: { executablePath: process.env.LOCAL_CHROMIUM },
  },
  webServer: {
    command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3201',
    url: 'http://127.0.0.1:3201',
    env: {
      SAAS_VERIFIED_DOMAINS: '{"127.0.0.1":"test-shop","localhost":"other-shop"}',
      CORE_API_BASE_URL: 'http://127.0.0.1:3202/api/v1/',
      STORE_SALE_TERMS: '{}',
    },
  },
})
