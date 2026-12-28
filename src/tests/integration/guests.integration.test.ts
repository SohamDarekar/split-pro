import { env } from '~/env';

import { db } from './database';
import { expenseInput, testScenario, testUser } from './factories';
import { callerFor } from './trpc';

/** A group of owner and member, with one private expense and one that includes a guest. */
const guestScenario = async () => {
  const scenario = await testScenario();
  const { owner, outsider: guest, group, input } = scenario;
  const caller = callerFor(owner.id);
  const [privateExpense] = await caller.expense.addOrEditExpense({ ...input, name: 'Private' });
  const [sharedExpense] = await caller.expense.addOrEditExpense(
    expenseInput(owner.id, guest.id, { groupId: group.id, name: 'Shared' }),
  );
  return {
    ...scenario,
    guest,
    privateId: privateExpense!.id,
    sharedId: sharedExpense!.id,
    guestCaller: callerFor(guest.id),
  };
};

describe('group expense guests', () => {
  afterEach(() => jest.restoreAllMocks());

  describe('Adding guests', () => {
    it('should let a member add someone outside the group without making them a member', async () => {
      const { guest, group, sharedId } = await guestScenario();
      expect(
        await db.expenseParticipant.findFirst({ where: { expenseId: sharedId, userId: guest.id } }),
      ).toMatchObject({ amount: -1000n });
      expect(await db.groupUser.count({ where: { groupId: group.id, userId: guest.id } })).toBe(0);
    });

    it('should not let a guest or a stranger add expenses to the group', async () => {
      const { owner, guest, group, guestCaller, sharedId } = await guestScenario();
      const input = expenseInput(guest.id, owner.id, { groupId: group.id });
      await expect(guestCaller.expense.addOrEditExpense(input)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(
        guestCaller.expense.addOrEditExpense({ ...input, expenseId: sharedId }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|UNAUTHORIZED/) });
      expect(await db.expense.count()).toBe(2);
    });

    it('should not let a guest delete the expense', async () => {
      const { guestCaller, sharedId } = await guestScenario();
      await expect(
        guestCaller.expense.deleteExpense({ expenseId: sharedId }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|UNAUTHORIZED/) });
      expect(await db.expense.count({ where: { deletedAt: null } })).toBe(2);
    });

    it('should not record a guest who was left out of the split', async () => {
      const { owner, outsider, input } = await testScenario();
      const caller = callerFor(owner.id);
      const participants = [...input.participants, { userId: outsider.id, amount: 0n }];
      const [expense] = await caller.expense.addOrEditExpense({ ...input, participants });
      await caller.expense.addOrEditExpense({ ...input, participants, expenseId: expense!.id });
      expect(await db.expenseParticipant.count({ where: { userId: outsider.id } })).toBe(0);
      expect((await callerFor(outsider.id).expense.getAllExpenses({})).items).toEqual([]);
    });
  });

  describe('Privacy', () => {
    it('should show a guest only the expense they are part of', async () => {
      const { owner, guestCaller, sharedId } = await guestScenario();
      const activity = await guestCaller.expense.getAllExpenses({});
      expect(activity.items.map(({ expenseId }) => expenseId)).toEqual([sharedId]);
      const history = await guestCaller.expense.getExpensesWithFriend({ friendId: owner.id });
      expect(history.items.map(({ id }) => id)).toEqual([sharedId]);
      expect(
        JSON.stringify([activity, history], (_, v) => ('bigint' === typeof v ? `${v}` : v)),
      ).not.toContain('Private');
    });

    it('should reject every way of opening the group or its other expenses', async () => {
      const { guestCaller, group, privateId } = await guestScenario();
      const input = { groupId: group.id };
      const attempts = [
        guestCaller.group.getGroupDetails(input),
        guestCaller.group.getGroupTotals(input),
        guestCaller.expense.getGroupExpenses(input),
        guestCaller.group.getGroupMemberTotals(input),
        guestCaller.expense.addComment({ expenseId: privateId, note: 'Hi' }),
      ];
      const results = await Promise.allSettled(attempts);
      expect(results.map(({ status }) => status)).toEqual(attempts.map(() => 'rejected'));
      expect(await guestCaller.group.getAllGroups()).toEqual([]);
      expect(await guestCaller.group.getAllGroupsWithBalances()).toEqual([]);
    });

    it('should not return the details of an expense the guest is not on', async () => {
      const { guestCaller, privateId } = await guestScenario();
      const outcome = await guestCaller.expense
        .getExpenseDetails({ expenseId: privateId })
        .catch(() => null);
      expect(outcome).toBeNull();
    });

    it('should hide the group on the expense the guest is on', async () => {
      const { owner, guest, group, guestCaller, sharedId } = await guestScenario();
      const details = await guestCaller.expense.getExpenseDetails({ expenseId: sharedId });
      expect(details).toMatchObject({ isViewerGroupMember: false, group: null, groupId: null });
      expect(new Set(details!.expenseParticipants.map(({ userId }) => userId))).toEqual(
        new Set([owner.id, guest.id]),
      );
      const seen = JSON.stringify(
        [
          details,
          await guestCaller.expense.getAllExpenses({}),
          await guestCaller.expense.getExpensesWithFriend({ friendId: owner.id }),
          await guestCaller.user.getBalancesWithFriend({ friendId: owner.id }),
          await guestCaller.user.downloadData(),
        ],
        (_, value) => ('bigint' === typeof value ? `${value}` : value),
      );
      expect(seen).not.toContain(group.name);
      expect(seen).not.toContain(group.publicId);
    });

    it('should not find an expense by the name of a group the guest is not in', async () => {
      const { owner, member, guestCaller, group } = await guestScenario();
      await db.group.update({ where: { id: group.id }, data: { name: 'Zanzibar' } });
      expect((await guestCaller.expense.getAllExpenses({ search: 'zanzibar' })).items).toEqual([]);
      expect(
        (await callerFor(member.id).expense.getAllExpenses({ search: 'zanzibar' })).items,
      ).toHaveLength(1);
      expect(
        (await callerFor(owner.id).expense.getAllExpenses({ search: 'zanzibar' })).items,
      ).toHaveLength(2);
    });
  });

  describe('Simplified debts', () => {
    it('should never show a guest a balance with someone they shared no expense with', async () => {
      const { owner, member, outsider: guest, group } = await testScenario();
      const third = await testUser();
      const caller = callerFor(owner.id);
      await caller.group.addMembers({ groupId: group.id, userIds: [third.id] });
      const add = (payer: number, debtor: number) =>
        caller.expense.addOrEditExpense(expenseInput(payer, debtor, { groupId: group.id }));
      // The guest owes the owner, the owner owes the member, the member owes the third person
      await add(owner.id, guest.id);
      await add(member.id, owner.id);
      await add(third.id, member.id);

      const everyone = [owner, member, guest, third];
      const seen = () =>
        Promise.all(
          everyone.map(async ({ id }) => {
            const { balances } = await callerFor(id).expense.getBalances();
            const open = balances.flatMap(({ friendId, currencies }) =>
              currencies.map(({ amount }) => ({ friendId, amount })),
            );
            return { open, total: open.reduce((sum, { amount }) => sum + amount, 0n) };
          }),
        );
      const before = await seen();
      await db.group.update({ where: { id: group.id }, data: { simplifyDebts: true } });
      const after = await seen();

      expect(after.map(({ total }) => total)).toEqual(before.map(({ total }) => total));
      expect(after[2]!.open).toEqual([{ friendId: owner.id, amount: -1000n }]);
      expect(after[3]!.open).toEqual([{ friendId: owner.id, amount: 1000n }]);
      const details = await caller.group.getGroupDetails({ groupId: group.id });
      expect(
        details!.groupBalances
          .filter(({ userId, amount }) => guest.id === userId && 0n !== amount)
          .map(({ friendId }) => friendId),
      ).toEqual([owner.id]);
    });

    it('should leave a member who left settled up without debts', async () => {
      const { owner, member, group } = await testScenario();
      const third = await testUser();
      const caller = callerFor(owner.id);
      await caller.group.addMembers({ groupId: group.id, userIds: [third.id] });
      await db.group.update({ where: { id: group.id }, data: { simplifyDebts: true } });
      await caller.expense.addOrEditExpense(
        expenseInput(owner.id, member.id, { groupId: group.id }),
      );
      await caller.expense.addOrEditExpense(
        expenseInput(member.id, third.id, { groupId: group.id }),
      );
      await callerFor(member.id).group.leaveGroup({ groupId: group.id });
      const { balances } = await callerFor(member.id).expense.getBalances();
      expect(balances.flatMap(({ currencies }) => currencies)).toEqual([]);
    });
  });

  describe('Settling as a guest', () => {
    it('should settle only their own share in per_expense mode', async () => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
      const { guest, member, guestCaller, sharedId, privateId } = await guestScenario();
      expect((await guestCaller.expense.getUnsettledExpenses()).map(({ id }) => id)).toEqual([
        sharedId,
      ]);
      await expect(
        guestCaller.expense.settleExpenseForUser({ expenseId: privateId, userId: member.id }),
      ).rejects.toBeDefined();
      await guestCaller.expense.settleExpenseForUser({ expenseId: sharedId, userId: guest.id });
      expect(
        await db.expenseParticipant.findMany({
          where: { settledAt: { not: null } },
          select: { expenseId: true, userId: true },
        }),
      ).toEqual([{ expenseId: sharedId, userId: guest.id }]);
    });

    it('should record a payment to someone they share a group expense with', async () => {
      const { owner, member, guest, group, guestCaller } = await guestScenario();
      const payment = (receiverId: number) =>
        expenseInput(guest.id, receiverId, {
          groupId: group.id,
          splitType: 'SETTLEMENT',
          amount: 1000n,
          participants: [
            { userId: guest.id, amount: 1000n },
            { userId: receiverId, amount: -1000n },
          ],
        });
      await expect(guestCaller.expense.addOrEditExpense(payment(member.id))).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await guestCaller.expense.addOrEditExpense(payment(owner.id));
      expect(await guestCaller.user.getBalancesWithFriend({ friendId: owner.id })).toEqual([]);
    });
  });
});
