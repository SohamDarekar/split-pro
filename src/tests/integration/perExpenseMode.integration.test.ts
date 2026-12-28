import { env } from '~/env';

import { db } from './database';
import { expenseInput, testScenario } from './factories';
import { callerFor } from './trpc';

/** Owner and member owe each other the same amount, on two separate expenses. */
const mirroredExpenses = async () => {
  const scenario = await testScenario();
  const { owner, member, group } = scenario;
  const [ownerPaid] = await callerFor(owner.id).expense.addOrEditExpense(
    expenseInput(owner.id, member.id, { groupId: group.id, name: 'Owner paid' }),
  );
  const [memberPaid] = await callerFor(member.id).expense.addOrEditExpense(
    expenseInput(member.id, owner.id, { groupId: group.id, name: 'Member paid' }),
  );
  return {
    ...scenario,
    ownerPaidId: ownerPaid!.id,
    memberPaidId: memberPaid!.id,
    ownerCaller: callerFor(owner.id),
    memberCaller: callerFor(member.id),
  };
};

const unsettledIds = async (caller: ReturnType<typeof callerFor>, friendId?: number) =>
  new Set((await caller.expense.getUnsettledExpenses({ friendId })).map(({ id }) => id));

describe('per_expense settlement mode', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
  });
  afterEach(() => jest.restoreAllMocks());

  describe('Never netting', () => {
    it('should keep opposite debts apart instead of cancelling them out', async () => {
      const { owner, member, group, ownerCaller, memberCaller, ownerPaidId, memberPaidId } =
        await mirroredExpenses();
      const both = new Set([ownerPaidId, memberPaidId]);
      expect(await unsettledIds(ownerCaller)).toEqual(both);
      expect(await unsettledIds(memberCaller)).toEqual(both);
      expect(await unsettledIds(ownerCaller, member.id)).toEqual(both);

      // No screen may receive a netted figure
      expect((await ownerCaller.expense.getBalances()).balances).toEqual([]);
      expect(await ownerCaller.expense.getCumulatedBalances()).toEqual({ youGet: [], youOwe: [] });
      expect(await ownerCaller.user.getBalancesWithFriend({ friendId: member.id })).toEqual([]);
      expect(await ownerCaller.group.getAllGroupsWithBalances()).toEqual([
        expect.objectContaining({ id: group.id, balances: {} }),
      ]);
      expect(await ownerCaller.group.getGroupDetails({ groupId: group.id })).toMatchObject({
        groupBalances: [],
        unsettledUserIds: expect.arrayContaining([owner.id, member.id]),
      });
    });

    it('should settle one expense without touching the other', async () => {
      const { owner, member, memberCaller, ownerPaidId, memberPaidId } = await mirroredExpenses();
      await memberCaller.expense.settleExpenseForUser({
        expenseId: ownerPaidId,
        userId: member.id,
      });
      expect(await unsettledIds(memberCaller)).toEqual(new Set([memberPaidId]));
      expect(
        await db.expenseParticipant.findMany({
          where: { settledAt: { not: null } },
          select: { expenseId: true, userId: true },
        }),
      ).toEqual([{ expenseId: ownerPaidId, userId: member.id }]);
      await expect(
        memberCaller.expense.settleExpenseForUser({ expenseId: ownerPaidId, userId: owner.id }),
      ).rejects.toBeDefined();
    });

    it('should reject lump-sum payments and currency conversions', async () => {
      const { owner, member, group, ownerCaller } = await mirroredExpenses();
      const count = await db.expense.count();
      await expect(
        ownerCaller.expense.addOrEditExpense(
          expenseInput(owner.id, member.id, {
            groupId: group.id,
            splitType: 'SETTLEMENT',
            amount: 1000n,
            participants: [
              { userId: owner.id, amount: 1000n },
              { userId: member.id, amount: -1000n },
            ],
          }),
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        ownerCaller.expense.addOrEditCurrencyConversion({
          amount: 1000n,
          from: 'USD',
          to: 'EUR',
          rate: 0.9,
          senderId: owner.id,
          receiverId: member.id,
          groupId: group.id,
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      expect(await db.expense.count()).toBe(count);
    });
  });

  describe('Leaving, archiving and deleting groups', () => {
    it('should wait for every expense to be settled', async () => {
      const { owner, member, group, ownerCaller, memberCaller, ownerPaidId, memberPaidId } =
        await mirroredExpenses();
      const { id: groupId } = group;
      await expect(memberCaller.group.leaveGroup({ groupId })).rejects.toBeDefined();
      await expect(ownerCaller.group.toggleArchive({ groupId })).rejects.toBeDefined();
      await expect(ownerCaller.group.delete({ groupId })).rejects.toBeDefined();
      await expect(ownerCaller.user.deleteFriend({ friendId: member.id })).rejects.toBeDefined();

      await memberCaller.expense.settleExpenseForUser({
        expenseId: ownerPaidId,
        userId: member.id,
      });
      await expect(memberCaller.group.leaveGroup({ groupId })).rejects.toBeDefined();
      await ownerCaller.expense.settleExpenseForUser({ expenseId: memberPaidId, userId: owner.id });
      await memberCaller.group.leaveGroup({ groupId });
      await ownerCaller.group.toggleArchive({ groupId });
      expect(await db.group.findUnique({ where: { id: groupId } })).toMatchObject({
        archivedAt: expect.any(Date),
      });
    });
  });
});

describe('accumulated settlement mode', () => {
  it('should still net opposite debts', async () => {
    const { ownerCaller, member } = await mirroredExpenses();
    expect(await ownerCaller.user.getBalancesWithFriend({ friendId: member.id })).toEqual([]);
    expect(await ownerCaller.expense.getCumulatedBalances()).toEqual({ youGet: [], youOwe: [] });
  });
});
