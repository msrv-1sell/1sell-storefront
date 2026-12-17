import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['store-legal.spec.ts', 'on-prem-checkout.spec.ts'],
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    serviceWorkers: 'block',
    launchOptions: { executablePath: process.env.LOCAL_CHROMIUM },
  },
})
