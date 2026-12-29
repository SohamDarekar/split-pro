import { type Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { addPasskeyDevice } from './passkeyDevice';
import { getCode, getLink, getMails, getSessionCookie, requestCode, waitForMail } from './signIn';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'another good password';

/** Playwright's browser shows no bubble for suggestions, so passkeys are chosen by button here. */
test.beforeEach(({ db }) => db.authAttempt.deleteMany());

const confirmWithCode = async (page: Page, email: string) => {
  const { length } = await getMails(email);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText("Confirm it's you")).toBeVisible();
  await dialog.getByRole('button', { name: 'Email me a code' }).click();
  await dialog.getByRole('textbox').fill(getCode(await waitForMail(email, length + 1)));
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
};

const savePassword = async (page: Page, password: string) => {
  await page.getByPlaceholder('New password').fill(password);
  await page.getByRole('button', { name: 'Save password' }).click();
};

const logOut = async (page: Page) => {
  await page.goto('/en/account');
  // Sent once the sign-in page is live. Clicks before that do nothing
  const isLive = page.waitForRequest(/\/api\/sign-in\/passkey-options/);
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/auth\/signin/);
  await isLive;
};

const logInWithPassword = async (page: Page, password: string) => {
  await page.getByPlaceholder('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
};

test('sets, uses, changes and removes a password', async ({ page, scenario, db, browser }) => {
  // Many steps, each of which the development server may first have to compile
  test.slow();
  const email = scenario.owner.email!;
  await page.goto('/en/account');
  await expect(page.getByText(/can now also sign in with a password/)).toBeVisible();
  await page.getByRole('link', { name: 'Set them up' }).click();
  await page.getByRole('button', { name: 'Set a password' }).click();
  await confirmWithCode(page, email);
  await savePassword(page, 'password123');
  await expect(page.getByText(/too easy to guess/)).toBeVisible();
  await savePassword(page, PASSWORD);
  await expect(page.getByText(/^Set (?!a password)/)).toBeVisible();
  await expect.poll(async () => (await getMails(email)).at(-1)?.text).toMatch(/password was added/);

  await logOut(page);
  await page.getByPlaceholder('Enter your email').fill(email);
  await page.getByRole('button', { name: 'Log in with password' }).click();
  await expect(page.getByPlaceholder('Enter your email')).toHaveValue(email);
  await logInWithPassword(page, 'wrong password');
  await expect(page.getByText(/email and password don't match/)).toBeVisible();
  await page.getByRole('button', { name: 'Use a code instead' }).click();
  await expect(page.getByPlaceholder('Enter your email')).toHaveValue(email);
  await page.getByRole('button', { name: 'Log in with password' }).click();
  await logInWithPassword(page, PASSWORD);
  // Back to where they logged out
  await expect(page).toHaveURL(/\/en\/account$/);

  // A second device, which the change signs out
  const token = `other-${scenario.owner.id}`;
  await db.session.create({
    data: {
      userId: scenario.owner.id,
      sessionToken: token,
      expires: new Date(Date.now() + 3_600_000),
    },
  });
  await page.goto('/en/account/security');
  await expect(page.getByText(/signed in on 1 other device/)).toBeVisible();
  // Signing in with the password a moment ago already proved who it is
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await savePassword(page, NEW_PASSWORD);
  await expect(page.getByText('You are only signed in here.')).toBeVisible();
  expect(await db.session.count({ where: { sessionToken: token } })).toBe(0);
  expect(await getSessionCookie(page)).toBeDefined();

  // Later on, the password itself can prove who it is
  await db.sessionConfirmation.deleteMany({ where: { session: { userId: scenario.owner.id } } });
  await page.reload();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Use my password' }).click();
  await dialog.getByPlaceholder('Password', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog.getByText('That password is wrong.')).toBeVisible();
  await dialog.getByPlaceholder('Password', { exact: true }).fill(NEW_PASSWORD);
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Set a password' })).toBeVisible();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const other = await context.newPage();
    await requestCode(other, email);
  } finally {
    await context.close();
  }
});

test('password and provider sign-in set the same cookie as NextAuth', async ({
  page,
  scenario,
}) => {
  const email = scenario.owner.email!;
  await page.goto('/en/account/security');
  await page.getByRole('button', { name: 'Set a password' }).click();
  await confirmWithCode(page, email);
  await savePassword(page, PASSWORD);
  await expect(page.getByText(/^Set (?!a password)/)).toBeVisible();

  const signInAndReadCookie = async (signIn: () => Promise<unknown>) => {
    // A session check still under way would put the old cookie back
    await page.waitForLoadState('networkidle');
    await page.goto('about:blank');
    await page.context().clearCookies();
    await signIn();
    await expect.poll(() => getSessionCookie(page)).toBeDefined();
    const { value: _value, expires, ...cookie } = (await getSessionCookie(page))!;
    return { ...cookie, days: Math.round((expires * 1000 - Date.now()) / 86_400_000) };
  };
  const fromNextAuth = await signInAndReadCookie(async () => {
    await requestCode(page, email);
    await page.goto(getLink((await getMails(email)).at(-1)!));
  });
  const fromPassword = await signInAndReadCookie(async () => {
    await page.goto('/en/auth/signin');
    await page.getByPlaceholder('Enter your email').fill(email);
    await page.getByRole('button', { name: 'Log in with password' }).click();
    await logInWithPassword(page, PASSWORD);
  });
  expect(fromPassword).toEqual(fromNextAuth);
  expect(fromPassword).toMatchObject({ days: 365, httpOnly: true, sameSite: 'Lax', path: '/' });
});

test('resets a forgotten password from the emailed link', async ({ page, scenario, db }) => {
  const email = scenario.owner.email!;
  await page.goto('about:blank');
  await page.context().clearCookies();
  await page.goto('/en/auth/signin');
  await page.getByPlaceholder('Enter your email').fill(email);
  await page.getByRole('button', { name: 'Log in with password' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByPlaceholder('Enter your email')).toHaveValue(email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByText(/If that account exists, we've sent an email/)).toBeVisible();

  const link = getLink(await waitForMail(email));
  // A mail app that opens the link by itself doesn't use it up
  await page.goto(link);
  await page.goto('about:blank');
  await page.goto(link);
  await savePassword(page, 'short');
  await expect(page.getByText('Use at least 10 characters.')).toBeVisible();
  await savePassword(page, PASSWORD);
  await expect(page.getByText(/Your password is changed/)).toBeVisible();
  expect(await db.session.count({ where: { userId: scenario.owner.id } })).toBe(0);

  await page.goto('about:blank');
  await page.goto(link);
  await savePassword(page, NEW_PASSWORD);
  await expect(page.getByText(/expired or was already used/)).toBeVisible();

  await page.getByRole('link', { name: 'Back to sign-in' }).click();
  await page.getByRole('button', { name: 'Log in with password' }).click();
  await expect(page.getByPlaceholder('Enter your email')).toHaveValue(email);
  await logInWithPassword(page, PASSWORD);
  await expect(page).toHaveURL(/\/balances$/);
});

test('answers the same for an address without an account', async ({ page, uniqueName }) => {
  const email = `nobody-${uniqueName.slice(4)}@example.test`;
  await page.goto('/en/auth/forgot-password');
  await page.getByPlaceholder('Enter your email').fill(email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByText(/If that account exists, we've sent an email/)).toBeVisible();
  expect(await getMails(email)).toEqual([]);
});

test('adds, uses, renames and removes a passkey', async ({ page, scenario, db }) => {
  const email = scenario.owner.email!;
  // Without suggestions on the email field, which the test device would answer before the button
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });
  const device = await addPasskeyDevice(page);
  await page.goto('/en/account/security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await confirmWithCode(page, email);
  await page.getByPlaceholder('Name').fill('My phone');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('My phone')).toBeVisible();
  await expect(page.getByText(/never used/)).toBeVisible();
  expect(await device.getPasskeys()).toMatchObject([
    { isResidentCredential: true, rpId: 'localhost' },
  ]);

  // The same device can't hold a second one
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(/already has a passkey/)).toBeVisible();
  await page.keyboard.press('Escape');

  await logOut(page);
  await page.getByRole('button', { name: 'Use a passkey' }).click();
  await expect(page).toHaveURL(/\/en\/account$/);
  await page.goto('/en/account/security');
  await expect(page.getByText(/last used/)).toBeVisible();

  // Later on, the passkey itself can prove who it is
  await db.sessionConfirmation.deleteMany({ where: { session: { userId: scenario.owner.id } } });
  await page.reload();
  await page.getByRole('button', { name: 'Rename My phone' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use a passkey' }).click();
  await page.getByPlaceholder('Name').fill('Old phone');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Old phone')).toBeVisible();

  await page.getByRole('button', { name: 'Remove Old phone' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Old phone', { exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await getMails(email)).map(({ text }) => text).join())
    .toMatch(/passkey was added[^]*passkey was removed/);
});

test('signs in with a passkey the browser suggests on the email field', async ({
  page,
  scenario,
  db,
}) => {
  const device = await addPasskeyDevice(page);
  await page.goto('/en/account/security');
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await confirmWithCode(page, scenario.owner.email!);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(/never used/)).toBeVisible();
  await page.goto('about:blank');
  await page.context().clearCookies();
  // The test device picks the suggestion at once
  await page.goto('/en/auth/signin');
  await expect(page).toHaveURL(/\/balances$/);
  expect(await device.getPasskeys()).toHaveLength(1);
  expect(await db.passkey.findFirstOrThrow({ where: { userId: scenario.owner.id } })).toMatchObject(
    {
      lastUsedAt: expect.any(Date),
    },
  );
});

test('hides passkeys where the browser does not support them', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'PublicKeyCredential');
  });
  await page.goto('/en/account/security');
  await expect(page.getByText("This browser doesn't support passkeys.")).toBeVisible();
  await page.goto('about:blank');
  await page.context().clearCookies();
  await page.goto('/en/auth/signin');
  await expect(page.getByRole('button', { name: 'Log in with password' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use a passkey' })).toHaveCount(0);
});

test('signs out everywhere else, and the hint stays dismissed', async ({ page, scenario, db }) => {
  await db.session.create({
    data: {
      userId: scenario.owner.id,
      sessionToken: `other-${scenario.owner.id}`,
      expires: new Date(Date.now() + 3_600_000),
    },
  });
  await page.goto('/en/account');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await page.reload();
  await expect(page.getByText(scenario.owner.email!)).toBeVisible();
  await expect(page.getByText(/can now also sign in/)).toHaveCount(0);
  await page.getByRole('link', { name: 'Sign-in and security' }).click();
  await page.getByRole('button', { name: 'Sign out everywhere else' }).click();
  await expect(page.getByText('You are only signed in here.')).toBeVisible();
  expect(await db.session.count({ where: { userId: scenario.owner.id } })).toBe(1);
});

test('never sends hashes or keys to the browser', async ({ page, scenario, db }) => {
  const userId = scenario.owner.id;
  await db.userPassword.create({ data: { userId, hash: '$argon2id$LEAKED' } });
  await db.passkey.create({
    data: {
      userId,
      credentialId: `LEAKED-${userId}`,
      publicKey: Buffer.from('LEAKED'),
      counter: 0,
      name: 'Phone',
    },
  });
  const token = (await getSessionCookie(page))!.value;
  const secrets = ['LEAKED', 'argon2', Buffer.from('LEAKED').toString('base64'), token];
  const bodies: Promise<{ url: string; text: string }>[] = [];
  page.on('response', (response) => {
    const url = response.url();
    if (/\/api\/|\/_next\/data\//.test(url) || 'document' === response.request().resourceType()) {
      bodies.push(
        response
          .text()
          .catch(() => '')
          .then((text) => ({ url, text })),
      );
    }
  });
  const paths = ['balances', 'groups', 'activity', 'account', `groups/${scenario.group.id}`];
  await paths.reduce(async (previous, path) => {
    await previous;
    await page.goto(`/en/${path}`);
    await page.waitForLoadState('networkidle');
  }, Promise.resolve());
  await page.goto('/en/account/security');
  await expect(page.getByText('Phone', { exact: true })).toBeVisible();
  const seen = await Promise.all(bodies);
  expect(seen.some(({ url, text }) => url.includes('/api/auth/session') && '{}' !== text)).toBe(
    true,
  );
  expect(seen.some(({ url }) => url.includes('security.getStatus'))).toBe(true);
  expect(
    seen
      .filter(({ text }) => secrets.some((secret) => text.includes(secret)))
      .map(({ url }) => url),
  ).toEqual([]);
});
