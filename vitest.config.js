import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers';
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// A fresh checkout has no `.dev.vars` (it is git-ignored), and without it 75 Worker tests fail with "TOKEN_SECRET is not
// configured". The example file holds test-only values, so the test runtime uses them when `.dev.vars` is missing.
function exampleVars() {
  if (existsSync('./.dev.vars') || !existsSync('./.dev.vars.example')) return {};
  const pairs = readFileSync('./.dev.vars.example', 'utf8').split('\n').map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/));
  return Object.fromEntries(pairs.filter(Boolean).map((m) => [m[1], m[2]]));
}

// Two test projects:
// - worker: the Cloudflare Worker API tests (test/**), run inside workerd.
// - app: the browser client (app/src/**) and tools tests, run in happy-dom.
// The Cloudflare plugin lives only in the worker project; it rewrites resolve conditions
// and would break the app tests.
export default defineConfig(async () => {
  // Read the migrations in Node and hand them to the Workers runtime, which
  // applies them before the tests run (see test/apply-migrations.js).
  const migrations = await readD1Migrations('./migrations');
  const testerMigrations = await readD1Migrations('./migrations-android-testers');
  return {
    test: {
      projects: [
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: './wrangler.toml' },
              // The workerd bundled with @cloudflare/vitest-pool-workers 0.23
              // (miniflare 5.20260815.0-alpha) supports compatibility dates up to
              // 2026-08-22, while wrangler.toml pins 2026-11-02. Pin only
              // the test runtime to the newest date this workerd supports.
              miniflare: {
                compatibilityDate: '2026-08-22',
                bindings: {
                  ...exampleVars(),
                  TEST_MIGRATIONS: migrations,
                  TEST_TESTER_MIGRATIONS: testerMigrations,
                  // Test-only clock switch (never in wrangler.toml). Combined with
                  // `env.NOW_OVERRIDE` it lets tests pin the server clock.
                  ALLOW_TEST_CLOCK: 'true',
                  // The sign-up endpoint is switched off in wrangler.toml (the privacy page says no tester emails are collected
                  // here). Its code is still tested, so the tests turn it on for the test runtime only.
                  ANDROID_TESTER_EMAIL_ENABLED: 'true',
                },
              },
            }),
          ],
          test: {
            name: 'worker',
            setupFiles: ['./test/apply-migrations.js'],
            include: ['test/**/*.test.js'],
            // The app project's heavy equality tests share the machine with these, so give the
            // Worker tests more room than the 5 s default before calling a slow run a failure.
            testTimeout: 30_000,
          },
        },
        {
          esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
          test: {
            name: 'app',
            environment: 'happy-dom',
            include: ['app/src/**/*.test.{ts,tsx}', 'tools/**/*.test.mjs'],
          },
        },
      ],
    },
  };
});
