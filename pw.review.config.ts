import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'app/e2e', testMatch: ['speech-position.spec.ts'], timeout: 60000, workers: 2, use: { baseURL: 'http://127.0.0.1:4199', headless: true, channel: 'chrome' } });
