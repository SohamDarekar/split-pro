import { createDatabaseExpense, expect, expenseInput, test } from './fixtures';

// Runs with SETTLEMENT_MODE=per_expense: `pnpm test:e2e:per-expense`

/** The owner lent 10.00 and borrowed 4.00, which running balances would net to 6.00. */
const opposite = async (
  db: Parameters<typeof createDatabaseExpense>[0],
  {
    owner,
    member,
    group,
  }: { owner: { id: number }; member: { id: number }; group: { id: number } },
) => {
  const lent = await createDatabaseExpense(
    db,
    expenseInput(owner.id, member.id, { groupId: group.id, name: 'Lent', amount: 2000n }),
  );
  const borrowed = await createDatabaseExpense(
    db,
    expenseInput(member.id, owner.id, { groupId: group.id, name: 'Borrowed', amount: 800n }),
  );
  return { lent, borrowed };
};

(['balances', 'friend', 'group'] as const).forEach((screen) => {
  test(`${screen} screen lists opposite debts apart and offers no lump-sum payment`, async ({
    page,
    scenario,
    db,
  }) => {
    await opposite(db, scenario);
    await page.goto(
      {
        balances: '/en/balances',
        friend: `/en/balances/${scenario.member.id}`,
        group: `/en/groups/${scenario.group.id}`,
      }[screen],
    );
    if ('group' === screen) {
      await page.getByRole('tab', { name: 'Balances' }).click();
    }
    await expect(page.getByRole('button', { name: 'Mark settled' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Settle for me' })).toHaveCount(1);
    await expect(page.getByText(/E2E Member — \$10$/)).toBeVisible();
    await expect(page.getByText(/You owe \$4$/)).toBeVisible();
    await expect(page.getByText(/\$6(?![\d.])/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Settle up$/i })).toHaveCount(0);
  });
});

test('settling one expense leaves the other owed', async ({ page, scenario, db }) => {
  const { lent, borrowed } = await opposite(db, scenario);
  await page.goto('/en/balances');
  await page.getByRole('button', { name: 'Settle for me' }).click();
  await expect(page.getByRole('button', { name: 'Settle for me' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark settled' })).toHaveCount(1);

  const settledAt = async (expenseId: string, userId: number) =>
    (await db.expenseParticipant.findFirstOrThrow({ where: { expenseId, userId } })).settledAt;
  expect(await settledAt(borrowed.id, scenario.owner.id)).toBeInstanceOf(Date);
  expect(await settledAt(lent.id, scenario.member.id)).toBeNull();
  expect(await db.expense.count({ where: { groupId: scenario.group.id } })).toBe(2);
});

test('the payer can settle and reopen a share on the expense page', async ({
  page,
  scenario,
  db,
}) => {
  const { lent } = await opposite(db, scenario);
  await db.expenseParticipant.updateMany({
    where: { expenseId: lent.id, userId: scenario.member.id },
    data: { settledAt: new Date() },
  });
  await page.goto(`/en/expenses/${lent.id}`);
  await expect(page.getByText(/E2E Member paid \$10/)).toBeVisible();
  await page.getByRole('button', { name: 'Unsettle' }).click();
  await expect(page.getByText(/E2E Member owes \$10/)).toBeVisible();
  await expect
    .poll(
      async () =>
        (
          await db.expenseParticipant.findFirstOrThrow({
            where: { expenseId: lent.id, userId: scenario.member.id },
          })
        ).settledAt,
    )
    .toBeNull();
});

test('renaming an expense keeps its paid share paid', async ({ page, scenario, db }) => {
  const { lent } = await opposite(db, scenario);
  const paid = { expenseId: lent.id, userId: scenario.member.id };
  await db.expenseParticipant.updateMany({ where: paid, data: { settledAt: new Date() } });
  await page.goto(`/en/expenses/${lent.id}`);
  await page.locator('a[href*="/add?expenseId="]').click();
  const description = page.getByPlaceholder(/description/i);
  await expect(description).toHaveValue('Lent');
  await description.fill('Lent, renamed');
  await page
    .getByRole('button', { name: /^save$/i })
    .last()
    .click();
  await expect(page.getByText('Lent, renamed', { exact: true })).toBeVisible();
  expect((await db.expenseParticipant.findFirstOrThrow({ where: paid })).settledAt).toBeInstanceOf(
    Date,
  );
});
