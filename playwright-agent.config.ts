import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3100'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: ['agent-checkout.spec.ts', 'checkout-addresses.spec.ts', 'cart-session-login.spec.ts'],
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    serviceWorkers: 'block',
  },
  webServer: {
    command: 'npm exec --no -- next start --hostname 127.0.0.1 --port 3100',
    url: baseURL,
  },
})
