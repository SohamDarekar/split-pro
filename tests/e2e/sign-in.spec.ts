import { randomUUID } from 'node:crypto';

import { expect, test } from './fixtures';
import {
  getCode,
  getLink,
  getSessionCookie,
  requestCode,
  useProviderIdentity,
  waitForMail,
} from './signIn';

const newEmail = () => `new-${randomUUID()}@example.test`;

test.describe('Emailed code, link and provider', () => {
  test.beforeEach(async ({ context, db }) => {
    await context.clearCookies();
    // Every test comes from the same IP address
    await db.authAttempt.deleteMany();
  });

  test('signs in with a code after a wrong one, and returns to the page asked for', async ({
    page,
    scenario,
  }) => {
    const email = scenario.owner.email!;
    await page.goto(`/en/groups/${scenario.group.id}`);
    await expect(page).toHaveURL(/\/auth\/signin/);
    await page.getByPlaceholder('Enter your email').fill(email);
    await page.getByRole('button', { name: 'Send code', exact: true }).click();
    const code = getCode(await waitForMail(email));

    // The email can arrive while the email box is still on screen
    await expect(page.getByText(/emailed you a 6-digit code/)).toBeVisible();
    const input = page.getByRole('textbox');
    await input.fill(code.replace(/^./, (digit) => String((Number(digit) + 1) % 10)));
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByText(/That code is wrong or has expired/)).toBeVisible();
    await input.fill(code);
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page).toHaveURL(new RegExp(`/groups/${scenario.group.id}`));
    await expect(page.getByText(scenario.group.name).first()).toBeVisible();
  });

  test('still signs in with the link in the same email, once', async ({
    page,
    browser,
    scenario,
  }) => {
    const email = scenario.owner.email!;
    await requestCode(page, email);
    const link = getLink(await waitForMail(email));
    await page.goto(link);
    await expect(page).toHaveURL(/\/(balances|home)$/);
    expect(await getSessionCookie(page)).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    // Another browser, so nothing here still renews the cookie
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const other = await context.newPage();
      await other.goto(link);
      await expect(other).toHaveURL(/\/auth\/signin\?.*error=Verification/);
      await expect(other.getByText(/link has expired or was already used/)).toBeVisible();
      expect(await getSessionCookie(other)).toBeUndefined();
    } finally {
      await context.close();
    }
  });

  test('creates an account for a new person with a code', async ({ page, db }) => {
    const email = newEmail();
    try {
      await requestCode(page, email);
      const code = getCode(await waitForMail(email));
      await expect(page.getByText(/emailed you a 6-digit code/)).toBeVisible();
      await page.getByRole('textbox').fill(code);
      await page.getByRole('button', { name: 'Submit' }).click();
      await expect(page).toHaveURL(/\/(balances|home)$/);
      expect(await db.user.findUniqueOrThrow({ where: { email } })).toMatchObject({
        name: email.split('@')[0],
        emailVerified: expect.any(Date),
      });
    } finally {
      await db.user.deleteMany({ where: { email } });
    }
  });

  test('refuses the short codes sent before the update', async ({ page, scenario }) => {
    await page.goto(
      `/api/auth/callback/email?token=ab12c&email=${encodeURIComponent(scenario.owner.email!)}`,
    );
    await expect(page.getByText(/link has expired or was already used/)).toBeVisible();
  });

  test('signs in with a provider that has the same address', async ({
    page,
    context,
    scenario,
    db,
  }) => {
    const sub = randomUUID();
    await useProviderIdentity(context, { sub, email: scenario.owner.email!, name: 'Owner' });
    await page.goto('/en/auth/signin');
    await page.getByRole('button', { name: /Continue with Test/ }).click();
    await expect(page).toHaveURL(/\/(balances|home)$/);
    expect(await db.account.findFirstOrThrow({ where: { providerAccountId: sub } })).toMatchObject({
      userId: scenario.owner.id,
    });
  });
});

test('never links a provider account with another address to whoever is signed in', async ({
  page,
  context,
  scenario,
  db,
}) => {
  const [sub, email] = [randomUUID(), newEmail()];
  await useProviderIdentity(context, { sub, email, name: 'Somebody else' });
  try {
    await page.goto('/en/account');
    await expect(page.getByText(scenario.owner.email!)).toBeVisible();
    // The sign-in page redirects signed-in people, but the endpoint is still there
    await page.evaluate(async () => {
      const response = await fetch('/api/auth/csrf');
      const { csrfToken } = (await response.json()) as { csrfToken: string };
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/api/auth/signin/test';
      form.innerHTML = `<input name="csrfToken" value="${csrfToken}">`;
      document.body.append(form);
      form.submit();
    });
    await expect
      .poll(() => db.account.findFirst({ where: { providerAccountId: sub } }))
      .not.toBeNull();
    const account = await db.account.findFirstOrThrow({ where: { providerAccountId: sub } });
    expect(account.userId).not.toBe(scenario.owner.id);
    expect(await db.account.count({ where: { userId: scenario.owner.id } })).toBe(0);
  } finally {
    await db.user.deleteMany({ where: { email } });
  }
});

test('never redirects a signed-in person to another site', async ({ page, baseURL }) => {
  for (const target of ['https://evil.test/', '//evil.test', '/\\evil.test']) {
    // oxlint-disable-next-line no-await-in-loop
    const response = await page.request.get(
      `/en/auth/signin?callbackUrl=${encodeURIComponent(target)}`,
      { maxRedirects: 0 },
    );
    expect(new URL(response.headers().location!, baseURL).origin).toBe(baseURL);
  }
});

test('keeps an email typed before the page has finished loading', async ({ page }) => {
  await page.goto('about:blank');
  await page.context().clearCookies();
  for (const [path, email] of [
    ['signin', 'early@example.test'],
    ['forgot-password', 'earlier@example.test'],
  ] as const) {
    let startScripts = () => {};
    const typed = new Promise<void>((resolve) => {
      startScripts = resolve;
    });
    await page.route('**/_next/static/**/*.js*', async (route) => {
      await typed;
      await route.continue();
    });
    await page.goto(`/en/auth/${path}`, { waitUntil: 'commit' });
    const field = page.getByPlaceholder('Enter your email');
    // Like a password manager, as the development server hides the page until its scripts run
    await field.evaluate((element: HTMLInputElement, value) => {
      element.value = value;
    }, email);
    await expect(field).toHaveValue(email);
    startScripts();
    await page.waitForLoadState('networkidle');
    await expect(field).toHaveValue(email);
    if ('signin' === path) {
      // The form knows it too, not just the field
      await page.getByRole('button', { name: 'Log in with password' }).click();
      await expect(field).toHaveValue(email);
    } else {
      await page.getByRole('button', { name: 'Send link' }).click();
      await expect(page.getByText(/If that account exists/)).toBeVisible();
    }
    await page.unrouteAll({ behavior: 'wait' });
  }
});
