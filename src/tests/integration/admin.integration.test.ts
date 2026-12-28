import { appRouter } from '~/server/api/root';
import { createInnerTRPCContext } from '~/server/api/trpc';
import { env } from '~/env';

import { db } from './database';
import { expenseInput, testScenario, testUser } from './factories';
import { callerFor, sessionFor } from './trpc';

const adminCaller = async () => {
  const admin = await testUser('Admin');
  await db.user.update({ where: { id: admin.id }, data: { isAdmin: true } });
  const session = sessionFor(admin.id);
  return appRouter.createCaller(
    createInnerTRPCContext({
      session: { ...session, user: { ...session.user, isAdmin: true } },
      db,
      timeZone: 'UTC',
    }),
  ).admin;
};

const debtScenario = async () => {
  const scenario = await testScenario();
  const { owner, member, input } = scenario;
  const [expense] = await callerFor(owner.id).expense.addOrEditExpense(input);
  return { ...scenario, admin: await adminCaller(), owner, member, expenseId: expense!.id };
};

describe('admin panel', () => {
  afterEach(() => jest.restoreAllMocks());

  it('should refuse anyone who is not an admin', async () => {
    const { owner, member } = await debtScenario();
    await expect(callerFor(owner.id).admin.deleteUser({ userId: member.id })).rejects.toMatchObject(
      {
        code: expect.stringMatching(/FORBIDDEN|UNAUTHORIZED/),
      },
    );
  });

  describe('Deleting a user', () => {
    it.each(['accumulated', 'per_expense'] as const)(
      'should block it in %s mode while money is outstanding and show who owes what',
      async (mode) => {
        jest.replaceProperty(env, 'SETTLEMENT_MODE', mode);
        const { admin, owner, member } = await debtScenario();
        const debt = {
          debtor: expect.objectContaining({ id: member.id, name: 'Member' }),
          creditor: expect.objectContaining({ id: owner.id, name: 'Owner' }),
          currency: 'USD',
          amount: 1000n,
        };
        await Promise.all(
          [owner, member].map(async ({ id: userId }) => {
            expect(await admin.getUserOutstandingDebts({ userId })).toEqual([debt]);
            await expect(admin.deleteUser({ userId })).rejects.toMatchObject({
              code: 'PRECONDITION_FAILED',
            });
          }),
        );
        expect(await db.user.count({ where: { deletedAt: { not: null } } })).toBe(0);
      },
    );

    it('should block opposite debts in per_expense mode that would cancel out when netted', async () => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
      const { admin, owner, member, group } = await debtScenario();
      await callerFor(member.id).expense.addOrEditExpense(
        expenseInput(member.id, owner.id, { groupId: group.id }),
      );
      expect(await admin.getUserOutstandingDebts({ userId: member.id })).toHaveLength(2);
      await expect(admin.deleteUser({ userId: member.id })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });
    });

    it('should keep shared expenses and other balances once everything is settled', async () => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
      const { admin, owner, member, outsider, group, expenseId } = await debtScenario();
      await callerFor(owner.id).expense.addOrEditExpense(
        expenseInput(owner.id, outsider.id, { groupId: group.id }),
      );
      await callerFor(member.id).expense.settleExpenseForUser({ expenseId, userId: member.id });
      const participants = await db.expenseParticipant.findMany({ orderBy: { expenseId: 'asc' } });

      await admin.deleteUser({ userId: member.id });

      expect(await db.user.findUnique({ where: { id: member.id } })).toMatchObject({
        deletedAt: expect.any(Date),
        email: null,
        isAdmin: false,
      });
      expect(await db.expense.count({ where: { deletedAt: null } })).toBe(2);
      expect(await db.expenseParticipant.findMany({ orderBy: { expenseId: 'asc' } })).toEqual(
        participants,
      );
      const { users } = await admin.getUsers({});
      expect(users.map(({ id }) => id)).not.toContain(member.id);
      await expect(admin.toggleAdmin({ userId: member.id, isAdmin: true })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  it('should offer force settle only in per_expense mode', async () => {
    const { admin, owner, member } = await debtScenario();
    const input = { userId: member.id, friendId: owner.id, currency: 'USD' };
    await expect(admin.forceSettleBalance(input)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
    expect(await admin.getSettings()).toMatchObject({ settlementMode: 'per_expense' });
    await admin.forceSettleBalance(input);
    expect(await admin.getUserOutstandingDebts({ userId: member.id })).toEqual([]);
  });
});
