import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  timeout: 60_000,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'line',
  use: {
    baseURL: process.env.SITE_URL ?? 'http://localhost:4101',
    channel: 'chrome',
    viewport: { width: 1280, height: 800 },
  },
  // The speed is measured at the end, so that no other test disputes the processor.
  projects: [
    { name: 'site', testIgnore: 'speed.spec.ts' },
    { name: 'speed', testMatch: 'speed.spec.ts', dependencies: ['site'] },
  ],
});
