const { defineConfig, devices } = require('@playwright/test');

// Isolated test port default (3035) to avoid colliding with host service (comics-mcp / ucl-agent on 3009)
const E2E_PORT = process.env.E2E_PORT || '3035';
const E2E_URL = process.env.E2E_URL || `http://localhost:${E2E_PORT}`;

module.exports = defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: E2E_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    headless: true,
  },
  webServer: {
    command: `NODE_ENV=test DATA_DIR=tests/fixtures/data PORT=${E2E_PORT} node server.js`,
    url: E2E_URL,
    reuseExistingServer: false,
    timeout: 120 * 1000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
  projects: [
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          // Unset: the shared /opt/playwright picks its matching build in /opt/ms-playwright
          executablePath: process.env.PLAYWRIGHT_FIREFOX_BIN || undefined,
        },
      },
    },
  ],
});
