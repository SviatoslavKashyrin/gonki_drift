import { defineConfig } from '@playwright/test';

const PORT = 3123;
// Берём установленный Chrome, чтобы не скачивать отдельный браузер
export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  workers: 1,
  outputDir: 'test-results',
  use: { baseURL: `http://localhost:${PORT}`, channel: 'chrome', viewport: { width: 1280, height: 720 } },
  webServer: { command: 'node server/index.ts', port: PORT, env: { PORT: String(PORT) } },
});
