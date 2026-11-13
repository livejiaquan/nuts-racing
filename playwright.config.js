import { defineConfig } from '@playwright/test';
import { readdirSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
const cache = path.join(homedir(), '.cache/ms-playwright');
const installed = existsSync(cache) ? readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1])).map(n => path.join(cache, n, 'chrome-linux64/chrome')).find(existsSync) : undefined;
export default defineConfig({
  outputDir: path.join(tmpdir(), 'nuts-racing-playwright'),
  testDir: './tests', testMatch: '**/*.spec.js', workers: 1, timeout: 300000,
  expect: { timeout: 20000 }, reporter: 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://127.0.0.1:8787', headless: true, viewport: { width: 900, height: 700 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || installed, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] },
    screenshot: 'only-on-failure', trace: 'retain-on-failure'
  },
  webServer: process.env.BASE_URL ? undefined : { command: 'npx wrangler dev --local --ip 127.0.0.1 --port 8787', url: 'http://127.0.0.1:8787', reuseExistingServer: !process.env.CI, timeout: 60000 }
});
