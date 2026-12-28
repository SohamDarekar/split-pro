import { expect, test } from './fixtures';

test('switches and persists the locale through the compiled language selector', async ({
  page,
}) => {
  // This fork has no public home page; signed-out visitors choose a language when signing in
  await page.context().clearCookies();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/en/auth/signin');
  await page.getByRole('button', { name: /English/ }).click();
  await page.getByRole('button', { name: 'Français', exact: true }).click();

  await expect(page).toHaveURL(/\/fr\/auth\/signin$/);
  await expect(page.getByRole('button', { name: /Français/ })).toHaveCount(1);
  expect(await page.context().cookies()).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: 'NEXT_LOCALE', value: 'fr' })]),
  );

  await page.reload();
  await expect(page.getByRole('button', { name: /Français/ })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
