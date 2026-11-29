import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/browser',
  testMatch: '**/*.e2e.ts',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
    acceptDownloads: true,
    launchOptions: { executablePath: process.env.STUDY_PACE_CHROMIUM },
  },
  webServer: {
    command: 'vite preview --host 127.0.0.1 --port 4173 --strictPort --base /study-pace/',
    url: 'http://127.0.0.1:4173/study-pace/',
  },
})
