import { type BrowserContext, type Page } from '@playwright/test';

import { expect } from './fixtures';

const SERVICES_URL = 'http://localhost:3177';

interface Mail {
  to: string;
  subject: string;
  text: string;
}

export const getMails = async (to: string): Promise<Mail[]> => {
  const response = await fetch(`${SERVICES_URL}/mails?to=${encodeURIComponent(to)}`);
  return (await response.json()) as Mail[];
};

/** Waits for the `count`-th email to this address. */
export const waitForMail = async (to: string, count = 1): Promise<Mail> => {
  await expect.poll(async () => (await getMails(to)).length).toBeGreaterThanOrEqual(count);
  return (await getMails(to))[count - 1]!;
};

export const getCode = ({ text }: Mail) => /\b(\d{6})\b/.exec(text.replace(/http\S+/g, ''))![1]!;
export const getLink = ({ text }: Mail) => /https?:\/\/[^\s"<]+/.exec(text)![0];

/** Chooses who the test provider says is signing in. */
export const useProviderIdentity = (
  context: BrowserContext,
  identity: { sub: string; email: string; name: string },
) =>
  context.addCookies([
    {
      name: 'test-identity',
      value: Buffer.from(JSON.stringify(identity)).toString('base64url'),
      url: SERVICES_URL,
    },
  ]);

export const getSessionCookie = async (page: Page) =>
  (await page.context().cookies()).find(({ name }) => 'next-auth.session-token' === name);

export const requestCode = async (page: Page, email: string) => {
  await page.goto('/en/auth/signin');
  await page.getByPlaceholder('Enter your email').fill(email);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await expect(page.getByText(/emailed you a 6-digit code/)).toBeVisible();
};
