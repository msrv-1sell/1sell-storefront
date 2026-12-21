import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['order-payment.spec.ts', 'product-variants.spec.ts', 'public-assets.spec.ts', 'standalone-worker.spec.ts'],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:3101',
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'npm exec --no -- next start --hostname 127.0.0.1 --port 3101',
    url: 'http://127.0.0.1:3101',
    env: {
      SAAS_VERIFIED_DOMAINS: '{"127.0.0.1":"test-shop","localhost":"other-shop"}',
      CORE_API_BASE_URL: 'http://127.0.0.1:3102/api/v1/',
      STORE_SALE_TERMS: '{}',
    },
  },
})
