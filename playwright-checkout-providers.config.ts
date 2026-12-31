import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['checkout-rub-adapters.spec.ts', 'checkout-fiscal-documents.spec.ts', 'checkout-adapters.spec.ts', 'checkout-merchant-delivery.spec.ts', 'checkout-providers.spec.ts',
    'storefront-layout.spec.ts', 'storefront-appearance-refresh.spec.ts'],
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:3201',
    serviceWorkers: 'block',
    launchOptions: {
      executablePath: process.env.LOCAL_CHROMIUM,
      args: ['--host-resolver-rules=MAP policy-invalid.test 127.0.0.1'],
    },
  },
  webServer: {
    command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3201',
    url: 'http://127.0.0.1:3201',
    env: {
      SAAS_VERIFIED_DOMAINS: '{"127.0.0.1":"test-shop","localhost":"other-shop","policy-invalid.test":"invalid-shop"}',
      CORE_API_BASE_URL: 'http://127.0.0.1:3202/api/v1/',
      STORE_SALE_TERMS: '{}',
      STORE_PRIVACY_NOTICES: JSON.stringify({
        'test-shop': { approvedBySeller: true, version: 'privacy-layout-' + 'v'.repeat(80), url: 'https://docs.example.test/privacy/layout' },
        'invalid-shop': { approvedBySeller: true, version: 'privacy-invalid', url: 'http://docs.example.test/privacy/invalid' },
      }),
    },
  },
})
