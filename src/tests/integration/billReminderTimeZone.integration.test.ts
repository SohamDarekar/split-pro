import { env } from '~/env';
import type { sendDueBillReminders as SendDueBillReminders } from '~/server/api/services/notificationService';
import { skipBillReminderCycle } from '~/server/api/services/billReminderService';
import { pushNotification } from '~/server/notification';

import { db } from './database';
import { testScenario } from './factories';

jest.mock('~/server/notification', () => ({ pushNotification: jest.fn() }));

// The shared setup replaces the notification service; this suite tests the real one
const { sendDueBillReminders } = jest.requireActual<{
  sendDueBillReminders: typeof SendDueBillReminders;
}>('~/server/api/services/notificationService');

const HOUR = 3_600_000;

describe('bill reminders in Melbourne time', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'RECURRENCE_TIME_ZONE', 'Australia/Melbourne');
    jest.mocked(pushNotification).mockResolvedValue({ ok: true });
  });
  afterEach(() => jest.restoreAllMocks());

  const createReminder = async (dueDate: Date) => {
    const { owner, member, group } = await testScenario();
    await db.pushNotification.createMany({
      data: [owner, member].map(({ id }) => ({
        userId: id,
        endpoint: `https://push.example.test/${id}`,
        subscription: `${id}`,
      })),
    });
    const reminder = await db.billReminder.create({
      data: {
        title: 'Rent',
        dueDate,
        recurrenceInterval: 'MONTHLY',
        groupId: group.id,
        createdBy: owner.id,
        members: { create: [owner, member].map(({ id }) => ({ userId: id })) },
      },
    });
    return { reminder, owner, member };
  };

  // Due the Tuesday after each change, checked hourly from the Friday before it
  it.each([
    ['April', '2026-04-06T14:00:00Z', ['2026-04-03T22', '2026-04-04T23', '2026-04-05T23']],
    ['October', '2026-10-05T13:00:00Z', ['2026-10-02T23', '2026-10-03T22', '2026-10-04T22']],
  ])(
    'should remind once a day at 9 am through the %s change',
    async (_, due, expectedCreatorHours) => {
      const dueDate = new Date(due);
      const { owner, member } = await createReminder(dueDate);
      const sent: { userId: number; hour: string }[] = [];
      // Each check depends on what earlier checks recorded
      for (let hours = -80; hours < 0; hours++) {
        const now = new Date(dueDate.getTime() + hours * HOUR);
        jest.mocked(pushNotification).mockClear();
        // oxlint-disable-next-line no-await-in-loop
        await sendDueBillReminders(now);
        sent.push(
          ...jest.mocked(pushNotification).mock.calls.map(([subscription]) => ({
            userId: Number(subscription),
            hour: now.toISOString().slice(0, 13),
          })),
        );
      }
      [owner, member].forEach(({ id }) =>
        expect(sent.filter(({ userId }) => userId === id).map(({ hour }) => hour)).toEqual(
          expectedCreatorHours,
        ),
      );
    },
  );

  it('should become past due at Melbourne midnight and move on to the same day next month', async () => {
    const dueDate = new Date('2026-09-30T14:00:00Z'); // 1 October
    const { reminder, owner } = await createReminder(dueDate);
    const status = async () =>
      (await db.billReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status;
    await sendDueBillReminders(new Date(dueDate.getTime() - 1));
    expect(await status()).toBe('UPCOMING');
    await sendDueBillReminders(dueDate);
    expect(await status()).toBe('PAST_DUE');
    const next = await skipBillReminderCycle(reminder.id, owner.id);
    expect(next.dueDate).toEqual(new Date('2026-10-31T13:00:00Z')); // 1 November
  });
});
