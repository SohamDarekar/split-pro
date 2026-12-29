import type { sendDuePaymentReminders as SendDuePaymentReminders } from '~/server/api/services/notificationService';
import { sendCombinedPaymentReminderEmail, sendPaymentReminderEmail } from '~/server/mailer';
import { pushNotification } from '~/server/notification';
import { env } from '~/env';

import { db } from './database';
import { expenseInput, testScenario } from './factories';
import { callerFor } from './trpc';

jest.mock('~/server/mailer', () => ({
  sendPaymentReminderEmail: jest.fn(),
  sendCombinedPaymentReminderEmail: jest.fn(),
}));
jest.mock('~/server/notification', () => ({ pushNotification: jest.fn() }));

// The shared setup replaces the notification service; this suite tests the real one
const { sendDuePaymentReminders } = jest.requireActual<{
  sendDuePaymentReminders: typeof SendDuePaymentReminders;
}>('~/server/api/services/notificationService');

const CREATED = new Date('2026-03-01T00:00:00Z');
const onDay = (day: number, hour = 9) =>
  new Date(CREATED.getTime() + day * 86_400_000 + hour * 3_600_000);

const pushes = () =>
  jest.mocked(pushNotification).mock.calls.map(([subscription, { title, message }]) => ({
    userId: Number(subscription),
    text: `${title} ${message}`,
  }));
const emails = () => jest.mocked(sendPaymentReminderEmail).mock.calls;

const combinedEmails = () => jest.mocked(sendCombinedPaymentReminderEmail).mock.calls;

/** Owner paid 30.00 for three people, so the other two owe 10.00 each. */
const reminderScenario = async () => {
  const scenario = await testScenario();
  const { owner, member, outsider, group } = scenario;
  const users = [owner, member, outsider];
  await callerFor(owner.id).group.addMembers({ groupId: group.id, userIds: [outsider.id] });
  await db.pushNotification.createMany({
    data: users.map(({ id }) => ({
      userId: id,
      endpoint: `https://push.example.test/${id}`,
      subscription: `${id}`,
    })),
  });
  const input = {
    ...expenseInput(owner.id, member.id, { groupId: group.id, amount: 3000n }),
    participants: [
      { userId: owner.id, amount: 2000n },
      { userId: member.id, amount: -1000n },
      { userId: outsider.id, amount: -1000n },
    ],
  };
  const add = async (expense: typeof input) => {
    const [created] = await callerFor(owner.id).expense.addOrEditExpense(expense);
    await db.expense.update({ where: { id: created!.id }, data: { createdAt: CREATED } });
    return created!.id;
  };
  return { ...scenario, input, add };
};

describe('payment reminders', () => {
  beforeEach(() => {
    jest.mocked(pushNotification).mockResolvedValue({ ok: true });
  });
  afterEach(() => jest.restoreAllMocks());

  describe.each(['accumulated', 'per_expense'] as const)('In %s mode', (mode) => {
    beforeEach(() => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', mode);
    });

    it('should quote each person their own share by push and email', async () => {
      const { add, input, member, outsider } = await reminderScenario();
      await add(input);
      await sendDuePaymentReminders(onDay(10));
      expect(new Set(pushes().map(({ userId }) => userId))).toEqual(
        new Set([member.id, outsider.id]),
      );
      pushes().forEach(({ text }) => {
        expect(text).toContain('$10');
        expect(text).not.toContain('$30');
      });
      expect(emails()).toHaveLength(2);
      emails().forEach(([, details]) => expect(details.share).toBe('$10'));
    });

    it('should follow the schedule, once a day, and stay daily after day 30', async () => {
      const { add, input } = await reminderScenario();
      await add(input);
      // Each day depends on what earlier days recorded
      // oxlint-disable no-await-in-loop
      const days: number[] = [];
      for (let day = 0; day <= 40; day++) {
        const before = pushes().length;
        await sendDuePaymentReminders(onDay(day));
        await sendDuePaymentReminders(onDay(day));
        const sent = pushes().length - before;
        expect([0, 2]).toContain(sent);
        if (0 < sent) {
          days.push(day);
        }
      }
      // oxlint-enable no-await-in-loop
      expect(days).toEqual([
        1, 3, 5, 7, 10, 15, 20, 25, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40,
      ]);
    });

    it('should never remind someone who is owed a refund', async () => {
      const { add, input } = await reminderScenario();
      await add({
        ...input,
        amount: -input.amount,
        participants: input.participants.map((p) => ({ ...p, amount: -p.amount })),
      });
      await sendDuePaymentReminders(onDay(35));
      expect(pushes()).toEqual([]);
      expect(emails()).toEqual([]);
    });

    it('should not remind or name people with a deleted account', async () => {
      const { add, input, member, owner } = await reminderScenario();
      await add(input);
      await db.user.update({ where: { id: member.id }, data: { deletedAt: new Date() } });
      await sendDuePaymentReminders(onDay(1));
      expect(pushes().map(({ userId }) => userId)).not.toContain(member.id);
      expect(pushes()).toHaveLength(1);
      await db.user.update({ where: { id: owner.id }, data: { deletedAt: new Date() } });
      await sendDuePaymentReminders(onDay(3));
      expect(pushes()).toHaveLength(1);
    });
  });

  describe('Time of day', () => {
    // Added at 11.30 pm in Melbourne on 2 April; the clocks go back on 5 April 2026
    const lateNight = new Date('2026-04-02T12:30:00Z');

    it('should wait for 9 am in the instance time zone, also when the clocks change', async () => {
      jest.replaceProperty(env, 'RECURRENCE_TIME_ZONE', 'Australia/Melbourne');
      const { add, input } = await reminderScenario();
      const expenseId = await add(input);
      await db.expense.update({ where: { id: expenseId }, data: { createdAt: lateNight } });
      const hours: string[] = [];
      // Each check depends on what earlier checks recorded
      for (let hour = 0; hour < 24 * 6; hour++) {
        const now = new Date(lateNight.getTime() + hour * 3_600_000);
        const before = pushes().length;
        // oxlint-disable-next-line no-await-in-loop
        await sendDuePaymentReminders(now);
        if (before < pushes().length) {
          hours.push(now.toISOString().slice(0, 16));
        }
      }
      // Days 1, 3 and 5: 9.30 am on 3, 5 and 7 April
      expect(hours).toEqual(['2026-04-02T22:30', '2026-04-04T23:30', '2026-04-06T23:30']);
    });
  });

  describe('First start after an upgrade', () => {
    it('should send one reminder for an old expense, however many were missed', async () => {
      const { add, input, member, outsider } = await reminderScenario();
      await add(input);
      await sendDuePaymentReminders(onDay(400));
      expect(pushes()).toHaveLength(2);
      expect(new Set(pushes().map(({ userId }) => userId))).toEqual(
        new Set([member.id, outsider.id]),
      );
      // Hourly checks and restarts for the rest of the day
      for (let hour = 10; hour < 24; hour++) {
        // oxlint-disable-next-line no-await-in-loop
        await sendDuePaymentReminders(onDay(400, hour));
      }
      expect(pushes()).toHaveLength(2);
      await sendDuePaymentReminders(onDay(401));
      expect(pushes()).toHaveLength(4);
    });

    it('should not repeat what the old version sent today under another day number', async () => {
      const { add, input, member, outsider } = await reminderScenario();
      const expenseId = await add(input);
      // Added late in the day, so the old version was still counting day 44 this morning
      await db.expense.update({ where: { id: expenseId }, data: { createdAt: onDay(0, 23) } });
      await db.paymentReminder.create({
        data: { expenseId, userId: member.id, dayOffset: 44, sentAt: onDay(45, 0) },
      });
      await sendDuePaymentReminders(onDay(45));
      expect(pushes().map(({ userId }) => userId)).toEqual([outsider.id]);
      await sendDuePaymentReminders(onDay(46));
      expect(pushes().filter(({ userId }) => userId === member.id)).toHaveLength(1);
    });

    it('should not send twice when two instances check at once', async () => {
      const { add, input } = await reminderScenario();
      await add(input);
      await Promise.all([sendDuePaymentReminders(onDay(60)), sendDuePaymentReminders(onDay(60))]);
      expect(pushes()).toHaveLength(2);
      expect(emails()).toHaveLength(2);
    });
  });

  describe('One message a day', () => {
    const addOnDays = async (
      { add, input }: Awaited<ReturnType<typeof reminderScenario>>,
      days: number[],
    ) => {
      // One at a time, as each gets its own date afterwards
      for (const [index, day] of days.entries()) {
        // oxlint-disable-next-line no-await-in-loop
        const id = await add({ ...input, name: `Expense ${index}` });
        // oxlint-disable-next-line no-await-in-loop
        await db.expense.update({ where: { id }, data: { createdAt: onDay(day, 0) } });
      }
    };

    it('should combine everything due into one push and one email per person', async () => {
      const scenario = await reminderScenario();
      // On day 40 these are 40, 39, 15, 10 and 3 days old, and the last isn't due
      await addOnDays(scenario, [0, 1, 25, 30, 37, 38]);
      await sendDuePaymentReminders(onDay(40));
      const { member, outsider } = scenario;
      expect(pushes()).toHaveLength(2);
      expect(new Set(pushes().map(({ userId }) => userId))).toEqual(
        new Set([member.id, outsider.id]),
      );
      expect(pushes()[0]!.text).toBe(
        '5 expenses to settle You owe $10 to Owner for "Expense 0", $10 to Owner for "Expense 1", $10 to Owner for "Expense 2" and 2 more.',
      );
      expect(emails()).toEqual([]);
      expect(combinedEmails()).toHaveLength(2);
      // Email only covers what is at least 10 days old, oldest first
      combinedEmails().forEach(([, { expenses }]) =>
        expect(expenses.map(({ daysOutstanding }) => daysOutstanding)).toEqual([40, 39, 15, 10]),
      );
      expect(await db.paymentReminder.count()).toBe(10);
      await sendDuePaymentReminders(onDay(40, 12));
      expect(pushes()).toHaveLength(2);
      await sendDuePaymentReminders(onDay(41));
      expect(pushes()).toHaveLength(4);
    });

    it('should not send a second message for an expense that becomes due later that day', async () => {
      const scenario = await reminderScenario();
      await addOnDays(scenario, [0]);
      await sendDuePaymentReminders(onDay(40));
      await addOnDays(scenario, [1]);
      await sendDuePaymentReminders(onDay(40, 14));
      expect(pushes()).toHaveLength(2);
      await sendDuePaymentReminders(onDay(41));
      expect(
        pushes()
          .slice(2)
          .map(({ text }) => text),
      ).toEqual([expect.stringContaining('2 expenses'), expect.stringContaining('2 expenses')]);
    });

    it('should send one message when two instances check many expenses at once', async () => {
      await addOnDays(await reminderScenario(), [0, 1, 2, 3, 4]);
      await Promise.all([1, 2, 3].map(() => sendDuePaymentReminders(onDay(60))));
      expect(pushes()).toHaveLength(2);
      expect(combinedEmails()).toHaveLength(2);
    });

    it('should still reach the others when one person’s message fails', async () => {
      const { add, input } = await reminderScenario();
      await add(input);
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      jest.mocked(pushNotification).mockRejectedValueOnce(new Error('broken'));
      await sendDuePaymentReminders(onDay(10));
      expect(emails()).toHaveLength(1);
      expect(pushes()).toHaveLength(2);
    });
  });

  describe('Skipping people who no longer owe the payer', () => {
    it('should stop once the share is paid in per_expense mode', async () => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
      const { add, input, member, outsider } = await reminderScenario();
      const expenseId = await add(input);
      await callerFor(member.id).expense.settleExpenseForUser({ expenseId, userId: member.id });
      await sendDuePaymentReminders(onDay(1));
      expect(pushes().map(({ userId }) => userId)).toEqual([outsider.id]);
    });

    it('should stop once the balance is paid in accumulated mode', async () => {
      const { add, input, owner, member, outsider, group } = await reminderScenario();
      await add(input);
      const pay = async (amount: bigint) =>
        callerFor(member.id).expense.addOrEditExpense({
          ...expenseInput(member.id, owner.id, { groupId: group.id, amount }),
          splitType: 'SETTLEMENT',
          participants: [
            { userId: member.id, amount },
            { userId: owner.id, amount: -amount },
          ],
        });
      await pay(400n);
      await sendDuePaymentReminders(onDay(1));
      expect(pushes().map(({ userId }) => userId)).toContain(member.id);
      jest.mocked(pushNotification).mockClear();
      await pay(600n);
      await sendDuePaymentReminders(onDay(3));
      expect(pushes().map(({ userId }) => userId)).toEqual([outsider.id]);
    });

    it('should still remind about each expense in per_expense mode when debts would cancel out', async () => {
      jest.replaceProperty(env, 'SETTLEMENT_MODE', 'per_expense');
      const { add, input, owner, member, group } = await reminderScenario();
      await add(input);
      await callerFor(member.id).expense.addOrEditExpense(
        expenseInput(member.id, owner.id, { groupId: group.id, amount: 9000n }),
      );
      await sendDuePaymentReminders(onDay(1));
      expect(pushes().map(({ userId }) => userId)).toContain(member.id);
    });
  });
});
