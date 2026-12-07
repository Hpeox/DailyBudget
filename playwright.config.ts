import { defineConfig } from '@playwright/test'

const base =
  process.env.BASE_PATH && process.env.BASE_PATH !== '/' ? process.env.BASE_PATH : '/DailyBudget/'
const baseURL = 'http://127.0.0.1:4287' + base
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60000,
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    channel:
      process.env.PLAYWRIGHT_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node scripts/serve-test.mjs',
    url: baseURL,
    env: { E2E_BASE_PATH: base },
    timeout: 120000,
    reuseExistingServer: false,
  },
})
