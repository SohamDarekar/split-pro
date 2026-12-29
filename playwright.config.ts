import { defineConfig, devices } from '@playwright/test';

import { getTestDatabaseUrl } from './src/tests/helpers/testDatabase';
import { loadTestEnvironment } from './src/tests/helpers/environment';

const externalServer = '1' === process.env.E2E_EXTERNAL_SERVER;
if (!externalServer) {
  loadTestEnvironment();
}
if (externalServer && (!process.env.E2E_BASE_URL || !process.env.E2E_DATABASE_URL)) {
  throw new Error('External E2E requires explicit E2E_BASE_URL and E2E_DATABASE_URL');
}
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3176';
const url = new URL(baseURL);
if ('http:' !== url.protocol || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw new Error('E2E_BASE_URL must point at a local HTTP test server');
}

// The mode belongs to the whole server, so each one is a run of its own
const settlementMode = process.env.SETTLEMENT_MODE ?? 'accumulated';
const perExpenseSpecs = '**/per-expense.spec.ts';

// See tests/e2e/services.mjs
const servicesUrl = 'http://localhost:3177';
const smtpPort = '3178';

const testEnvironment = {
  DATABASE_URL: getTestDatabaseUrl('e2e'),
  NODE_ENV: 'test',
  TEST_MODE: '1',
  NEXTAUTH_SECRET: 'playwright-test-secret',
  NEXTAUTH_URL: baseURL,
  NEXTAUTH_URL_INTERNAL: baseURL,
  SKIP_ENV_VALIDATION: '1',
  ENABLE_SENDING_INVITES: '0',
  DISABLE_EMAIL_SIGNUP: '0',
  INVITE_ONLY: '0',
  NEXT_PUBLIC_E2E_ALL_CURRENCIES: '1',
  SETTLEMENT_MODE: settlementMode,
  EMAIL_SERVER_HOST: '127.0.0.1',
  EMAIL_SERVER_PORT: smtpPort,
  EMAIL_SERVER_USER: 'test',
  EMAIL_SERVER_PASSWORD: 'test',
  FROM_EMAIL: 'splitpro@example.test',
  OIDC_NAME: 'Test',
  OIDC_CLIENT_ID: 'test',
  OIDC_CLIENT_SECRET: 'test',
  OIDC_WELL_KNOWN_URL: `${servicesUrl}/.well-known/openid-configuration`,
  OIDC_ALLOW_DANGEROUS_EMAIL_LINKING: '1',
};
Object.assign(process.env, testEnvironment);

export default defineConfig({
  testDir: './tests/e2e',
  ...('per_expense' === settlementMode
    ? { testMatch: perExpenseSpecs }
    : { testIgnore: perExpenseSpecs }),
  outputDir: 'test-results/e2e',
  // The development server compiles each route when it is first used
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [[process.env.CI ? 'line' : 'list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: externalServer
    ? undefined
    : [
        {
          command: `node tests/e2e/services.mjs ${new URL(servicesUrl).port} ${smtpPort}`,
          url: servicesUrl,
          reuseExistingServer: false,
        },
        {
          command: `pnpm dev --hostname ${url.hostname.replaceAll('[', '').replaceAll(']', '')} --port ${Number(url.port) || 80}`,
          url: baseURL,
          reuseExistingServer: false,
          timeout: 120_000,
          env: testEnvironment,
        },
      ],
});
