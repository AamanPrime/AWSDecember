import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: process.env.PANAAH_URL || 'http://127.0.0.1:8080',
    launchOptions: { executablePath: process.env.CHROME_BIN },
  },
  expect: { timeout: 8000 },
})
