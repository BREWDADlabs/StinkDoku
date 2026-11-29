import { env, applyD1Migrations } from 'cloudflare:test';

// Apply all D1 migrations to the isolated test database before the tests run.
// `TEST_MIGRATIONS` is injected by vitest.config.js via `readD1Migrations()`.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// The Android tester sign-up has its own database (binding TESTERS).
await applyD1Migrations(env.TESTERS, env.TEST_TESTER_MIGRATIONS);
