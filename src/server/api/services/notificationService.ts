import { BillReminderStatus, SplitType } from '@prisma/client';
import { DEFAULT_CURRENCY, isCurrencyCode } from '~/lib/currency';
import { SubscriptionEndpointSchema } from '~/types/notifications';
import { type PushMessage } from '~/types';

import { env } from '~/env';
import { db } from '~/server/db';
import { sendCombinedPaymentReminderEmail, sendPaymentReminderEmail } from '~/server/mailer';
import { pushNotification } from '~/server/notification';
import { getCurrencyHelpers } from '~/utils/numbers';
import { NON_SPENDING_SPLIT_TYPES } from '~/lib/splitTypes';
import { getUserBalances } from './balanceQuery';
import { refreshOverdueStatuses } from './billReminderService';
import { isPerExpenseMode } from './outstandingService';
import {
  CREATOR_OVERDUE_COPY,
  CREATOR_OVERDUE_THRESHOLDS,
  CREATOR_PROMPT_COPY,
  CREATOR_THRESHOLDS,
  MEMBER_NOTICE_COPY,
  MEMBER_THRESHOLDS,
  PERSONAL_DUE_TODAY_COPY,
  creatorOverdueDayOffset,
  daysUntil,
  isReminderHour,
  memberNoticeDayOffset,
} from '~/lib/billReminder';

export const getSubscriptionEndpoint = (subscription: string) => {
  try {
    const parsed: unknown = JSON.parse(subscription);
    const validated = SubscriptionEndpointSchema.safeParse(parsed);
    return validated.success ? validated.data.endpoint : null;
  } catch {
    return null;
  }
};

const removeStalePushSubscriptions = async (
  subscriptions: { userId: number; endpoint: string }[],
) => {
  if (0 === subscriptions.length) {
    return;
  }

  await db.pushNotification.deleteMany({
    where: {
      OR: subscriptions.map((subscription) => ({
        userId: subscription.userId,
        endpoint: subscription.endpoint,
      })),
    },
  });
};

const isPermanentPushFailure = (statusCode: number | undefined) =>
  404 === statusCode || 410 === statusCode;

export const sendPushNotificationToUsers = async (userIds: number[], pushData: PushMessage) => {
  if (0 === userIds.length) {
    return { sentCount: 0, error: undefined };
  }

  const subscriptions = await db.pushNotification.findMany({
    where: {
      userId: {
        in: userIds,
      },
    },
  });

  if (0 === subscriptions.length) {
    return { sentCount: 0, error: 'No push subscription found for this device/account' };
  }

  const pushResults = await Promise.all(
    subscriptions.map(async (s) => {
      const result = await pushNotification(s.subscription, pushData);
      return Object.assign(result, { userId: s.userId, endpoint: s.endpoint });
    }),
  );

  await removeStalePushSubscriptions(
    pushResults
      .filter((result) => !result.ok && isPermanentPushFailure(result.statusCode))
      .map((result) => ({ userId: result.userId, endpoint: result.endpoint })),
  );

  const firstFailure = pushResults.find((result) => !result.ok);

  return {
    sentCount: pushResults.filter((result) => result.ok).length,
    error: firstFailure && !firstFailure.ok ? firstFailure.error : undefined,
  };
};

export async function sendExpensePushNotification(
  expenseId: string,
  editorId?: number,
  previousParticipantIds: number[] = [],
) {
  const expense = await db.expense.findUnique({
    where: {
      id: expenseId,
    },
    select: {
      paidBy: true,
      amount: true,
      currency: true,
      addedBy: true,
      name: true,
      deletedBy: true,
      splitType: true,
      deletedByUser: {
        select: {
          name: true,
          email: true,
        },
      },
      expenseParticipants: {
        select: {
          userId: true,
          amount: true,
        },
      },
      paidByUser: {
        select: {
          name: true,
          email: true,
        },
      },
      addedByUser: {
        select: {
          name: true,
          email: true,
        },
      },
      updatedByUser: {
        select: {
          name: true,
          email: true,
        },
      },
      conversionTo: {
        select: {
          currency: true,
          amount: true,
        },
      },
    },
  });

  if (!expense) {
    return;
  }

  const participants = expense.deletedBy
    ? expense.expenseParticipants.filter(
        ({ userId, amount }) => userId !== expense.deletedBy && 0n !== amount,
      )
    : expense.expenseParticipants.filter(
        ({ userId, amount }) => userId !== expense.addedBy && 0n !== amount,
      );

  // A way to localize it and reuse our utils would be ideal
  const getUserDisplayName = (user: { name: string | null; email: string | null } | null) =>
    user?.name ?? user?.email ?? '';

  const formatAmount = (currency: string, amount: bigint) => {
    const { toUIString } = getCurrencyHelpers({
      currency: isCurrencyCode(currency) ? currency : DEFAULT_CURRENCY,
    });
    return toUIString(amount);
  };

  const getNotificationContent = (): { title: string; message: string } => {
    const payer = getUserDisplayName(expense.paidByUser);
    const adder = getUserDisplayName(expense.addedByUser);
    const amount = formatAmount(expense.currency, expense.amount);

    // Deleted expense
    if (expense.deletedBy) {
      return {
        title: getUserDisplayName(expense.deletedByUser),
        message: `Deleted ${expense.name}`,
      };
    }

    // Updated expense
    if (expense.updatedByUser) {
      return {
        title: getUserDisplayName(expense.updatedByUser),
        message: `Updated ${expense.name} ${amount}`,
      };
    }

    // Currency conversion
    if (expense.splitType === SplitType.CURRENCY_CONVERSION && expense.conversionTo) {
      const toAmount = formatAmount(expense.conversionTo.currency, expense.conversionTo.amount);
      return {
        title: adder,
        message: `${payer} converted ${amount} → ${toAmount}`,
      };
    }

    // Settlement
    if (expense.splitType === SplitType.SETTLEMENT) {
      return {
        title: adder,
        message: `${payer} settled up ${amount}`,
      };
    }

    // Regular expense
    return {
      title: adder,
      message: `${payer} paid ${amount} for ${expense.name}`,
    };
  };

  const pushData = {
    ...getNotificationContent(),
    data: {
      url: `/expenses/${expenseId}`,
    },
  };

  const recipients =
    undefined !== editorId
      ? [
          ...new Set([
            expense.paidBy,
            ...expense.expenseParticipants.map((p) => p.userId),
            ...previousParticipantIds,
          ]),
        ].filter((id) => id !== editorId)
      : participants.map((p) => p.userId);
  await sendPushNotificationToUsers(recipients, pushData);
}

export async function sendGroupSimplifyDebtsToggleNotification(
  groupId: number,
  togglerUserId: number,
  newState: boolean,
) {
  try {
    const group = await db.group.findUnique({
      where: {
        id: groupId,
      },
      select: {
        name: true,
        groupUsers: {
          select: {
            userId: true,
            user: {
              select: {
                name: true,
                email: true,
              },
            },
          },
        },
      },
    });

    if (!group) {
      return;
    }

    const togglerUser = await db.user.findUnique({
      where: {
        id: togglerUserId,
      },
      select: {
        name: true,
        email: true,
      },
    });

    if (!togglerUser) {
      return;
    }

    // Filter out the toggler from recipients
    const recipients = group.groupUsers.filter((gu) => gu.userId !== togglerUserId);

    if (recipients.length === 0) {
      return;
    }

    const getUserDisplayName = (user: { name: string | null; email: string | null } | null) =>
      user?.name ?? user?.email ?? '';

    const togglerName = getUserDisplayName(togglerUser);
    const stateText = newState ? 'on' : 'off';

    const pushData = {
      title: togglerName,
      message: `turned ${stateText} debt simplification for ${group.name}`,
      data: {
        url: `/groups/${groupId}`,
      },
    };

    await sendPushNotificationToUsers(
      recipients.map((r) => r.userId),
      pushData,
    );
  } catch (error) {
    console.error('Error sending group simplify debts toggle notifications', error);
  }
}

export async function sendExpenseUnsettledNotification(expenseId: string, debtorId: number) {
  try {
    const participant = await db.expenseParticipant.findUnique({
      where: { expenseId_userId: { expenseId, userId: debtorId } },
      select: {
        amount: true,
        expense: {
          select: {
            name: true,
            currency: true,
            paidByUser: { select: { name: true, email: true } },
          },
        },
      },
    });

    if (!participant) {
      return;
    }

    const { expense } = participant;
    const { toUIString } = getCurrencyHelpers({
      currency: isCurrencyCode(expense.currency) ? expense.currency : 'USD',
    });
    const payerName = expense.paidByUser.name ?? expense.paidByUser.email ?? 'Someone';

    await sendPushNotificationToUsers([debtorId], {
      title: 'Payment pending',
      message: `${payerName} marked your payment of ${toUIString(-participant.amount)} for "${expense.name}" as unpaid. You have a payment pending.`,
      data: { url: `/expenses/${expenseId}` },
    });
  } catch (error) {
    console.error('Error sending expense unsettled notification', error);
  }
}

export async function checkRecurrenceNotifications() {
  try {
    const recurrences = await db.expenseRecurrence.findMany({
      where: {
        NOT: {
          notified: true,
        },
      },
      include: {
        expense: {
          select: { id: true },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    await Promise.all(
      recurrences
        .filter((r) => r.expense[0])
        .map(async (r) => {
          await sendExpensePushNotification(r.expense[0]!.id);
          await db.expenseRecurrence.update({
            where: {
              id: r.id,
            },
            data: {
              notified: true,
            },
          });
        }),
    );
  } catch (e) {
    console.error('Error sending recurrence notifications', e);
  } finally {
    setTimeout(checkRecurrenceNotifications, 1000 * 60); // Check every minute
  }
}

const REMINDER_DAYS = [1, 3, 5, 7, 10, 15, 20, 25, 30];

const getReminderDayOffset = (daysElapsed: number): number | null => {
  if (daysElapsed <= 0) {
    return null;
  }
  // Exact match for scheduled days up to 30
  if (REMINDER_DAYS.includes(daysElapsed)) {
    return daysElapsed;
  }
  // Daily after day 30
  if (daysElapsed > 30) {
    return daysElapsed;
  }
  return null;
};

/** `share` is what this person owes, never the full amount of the bill. */
const getReminderContent = (
  payerName: string,
  expenseName: string,
  share: string,
  daysOutstanding: number,
): { title: string; message: string } => {
  if (daysOutstanding <= 1) {
    return {
      title: `Reminder from ${payerName}`,
      message: `${payerName} paid for "${expenseName}". Your share is ${share}. Settle up when you get a chance!`,
    };
  }
  if (daysOutstanding <= 3) {
    return {
      title: `Just a heads-up from ${payerName}`,
      message: `${payerName} is still waiting on your share of ${share} for "${expenseName}". No rush, but please settle soon.`,
    };
  }
  if (daysOutstanding <= 5) {
    return {
      title: `${payerName} is waiting`,
      message: `It's been ${daysOutstanding} days since ${payerName} paid for "${expenseName}". Your share is ${share}. Please settle up.`,
    };
  }
  if (daysOutstanding <= 7) {
    return {
      title: `Please settle up with ${payerName}`,
      message: `A week has passed since ${payerName} paid for "${expenseName}". Kindly reimburse your share of ${share} soon.`,
    };
  }
  if (daysOutstanding <= 10) {
    return {
      title: `Action needed: ${share} owed to ${payerName}`,
      message: `${daysOutstanding} days overdue — you owe ${payerName} ${share} for "${expenseName}". Please settle this now.`,
    };
  }
  if (daysOutstanding <= 15) {
    return {
      title: `Overdue: ${share} owed to ${payerName}`,
      message: `${payerName} paid for "${expenseName}" ${daysOutstanding} days ago and you still owe ${share}. This needs to be settled immediately.`,
    };
  }
  if (daysOutstanding <= 25) {
    return {
      title: `OVERDUE: Pay ${payerName} ${share}`,
      message: `${daysOutstanding} days overdue. You owe ${payerName} ${share} for "${expenseName}". Stop ignoring this — settle now.`,
    };
  }
  return {
    title: `URGENT: ${daysOutstanding} days overdue`,
    message: `You owe ${payerName} ${share} for "${expenseName}". This is ${daysOutstanding} days overdue. Settle immediately.`,
  };
};

/**
 * Unpaid shares whose reminder is due today and has not gone out yet. Only people who owe the payer
 * are included: on a refund the share is positive, as the money belongs to the participant.
 */
const getDuePaymentReminders = async (now: Date) => {
  const unpaidShares = await db.expenseParticipant.findMany({
    where: {
      settledAt: null,
      amount: { lt: 0n },
      // A deleted account can neither pay nor be paid, so nobody is reminded about it
      user: { deletedAt: null },
      expense: {
        deletedAt: null,
        splitType: { notIn: [...NON_SPENDING_SPLIT_TYPES] },
        paidByUser: { deletedAt: null },
      },
    },
    include: {
      user: { select: { id: true, name: true, email: true } },
      expense: {
        select: {
          id: true,
          name: true,
          currency: true,
          createdAt: true,
          paidBy: true,
          paidByUser: { select: { name: true, email: true } },
        },
      },
    },
  });

  const dueToday = unpaidShares
    .filter(({ userId, expense }) => userId !== expense.paidBy)
    .flatMap((share) => {
      // Calendar days, so a reminder is due from the morning whatever time the expense was added
      const daysElapsed = -daysUntil(share.expense.createdAt, now, env.RECURRENCE_TIME_ZONE);
      const dayOffset = getReminderDayOffset(daysElapsed);
      return null === dayOffset ? [] : [{ ...share, daysElapsed, dayOffset }];
    });
  if (0 === dueToday.length) {
    return [];
  }

  const sent = await db.paymentReminder.findMany({
    where: { expenseId: { in: [...new Set(dueToday.map(({ expenseId }) => expenseId))] } },
    select: { expenseId: true, userId: true, dayOffset: true, sentAt: true },
  });
  const sentKeys = new Set(sent.map((r) => `${r.expenseId}:${r.userId}:${r.dayOffset}`));
  // Versions that counted 24-hour periods may have sent today's reminder under the day before
  const sentToday = new Set(
    sent
      .filter(({ sentAt }) => 0 === daysUntil(sentAt, now, env.RECURRENCE_TIME_ZONE))
      .map((r) => `${r.expenseId}:${r.userId}`),
  );
  const unsent = dueToday.filter(
    (r) =>
      !sentKeys.has(`${r.expenseId}:${r.userId}:${r.dayOffset}`) &&
      !sentToday.has(`${r.expenseId}:${r.userId}`),
  );
  if (isPerExpenseMode()) {
    return unsent;
  }

  // Payments are not tied to an expense here, so the running balance decides who still owes whom
  const balances = await Promise.all(
    [...new Set(unsent.map(({ userId }) => userId))].map((userId) => getUserBalances(db, userId)),
  );
  const owed = balances.flat().reduce<Map<string, bigint>>((acc, balance) => {
    const key = `${balance.userId}:${balance.friendId}:${balance.currency}`;
    return acc.set(key, (acc.get(key) ?? 0n) + balance.amount);
  }, new Map());
  return unsent.filter(
    ({ userId, expense }) =>
      0n > (owed.get(`${userId}:${expense.paidBy}:${expense.currency}`) ?? 0n),
  );
};

type DuePaymentReminder = Awaited<ReturnType<typeof getDuePaymentReminders>>[number];

const EMAIL_FROM_DAY = 10;
/** Phones cut long notifications off. */
const MAX_EXPENSES_IN_PUSH = 3;

/**
 * Records today's reminders for one person. Returns false if they already had their message today,
 * from this version, an older one or a second app instance. Recorded before sending, so a restart
 * cannot send it again.
 */
const claimDailyReminder = (userId: number, reminders: DuePaymentReminder[], now: Date) =>
  db.$transaction(async (tx) => {
    // Two instances checking at once take turns here
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const latest = await tx.paymentReminder.findFirst({
      where: { userId },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    });
    if (latest && 0 === daysUntil(latest.sentAt, now, env.RECURRENCE_TIME_ZONE)) {
      return false;
    }
    await tx.paymentReminder.createMany({
      data: reminders.map(({ expenseId, dayOffset }) => ({
        expenseId,
        userId,
        dayOffset,
        sentAt: now,
      })),
      skipDuplicates: true,
    });
    return true;
  });

const sendDailyReminder = async (reminders: DuePaymentReminder[]) => {
  const { user } = reminders[0]!;
  const appUrl = process.env.NEXTAUTH_URL ?? '';
  const items = reminders
    .toSorted((a, b) => b.daysElapsed - a.daysElapsed)
    .map(({ expense, amount, daysElapsed }) => {
      const { toUIString } = getCurrencyHelpers({
        currency: isCurrencyCode(expense.currency) ? expense.currency : DEFAULT_CURRENCY,
      });
      return {
        payerName: expense.paidByUser.name ?? expense.paidByUser.email ?? 'Someone',
        expenseName: expense.name,
        share: toUIString(-amount),
        expenseUrl: `${appUrl}/expenses/${expense.id}`,
        path: `/expenses/${expense.id}`,
        daysOutstanding: daysElapsed,
      };
    });

  const [first] = items;
  if (1 === items.length) {
    const { payerName, expenseName, share, daysOutstanding, path } = first!;
    await sendPushNotificationToUsers([user.id], {
      ...getReminderContent(payerName, expenseName, share, daysOutstanding),
      data: { url: path },
    });
  } else {
    const lines = items
      .slice(0, MAX_EXPENSES_IN_PUSH)
      .map((item) => `${item.share} to ${item.payerName} for "${item.expenseName}"`);
    const hidden = items.length - lines.length;
    await sendPushNotificationToUsers([user.id], {
      title: `${items.length} expenses to settle`,
      message: `You owe ${lines.join(', ')}${0 < hidden ? ` and ${hidden} more` : ''}.`,
      data: { url: '/balances' },
    });
  }

  const emailed = items.filter(({ daysOutstanding }) => EMAIL_FROM_DAY <= daysOutstanding);
  if (0 === emailed.length || !user.email) {
    return;
  }
  const recipientName = user.name ?? user.email;
  if (1 === emailed.length) {
    await sendPaymentReminderEmail(user.email, { recipientName, ...emailed[0]! });
    return;
  }
  await sendCombinedPaymentReminderEmail(user.email, {
    recipientName,
    expenses: emailed,
    balancesUrl: `${appUrl}/balances`,
  });
};

/**
 * Sends each person at most one push and one email a day, covering every expense whose reminder is
 * due. Any missed while the app was down are never caught up. Starts at the same hour as bill
 * reminders.
 */
export async function sendDuePaymentReminders(now = new Date()) {
  if (!isReminderHour(now, env.RECURRENCE_TIME_ZONE)) {
    return;
  }
  const reminders = await getDuePaymentReminders(now);
  const byPerson = reminders.reduce(
    (acc, reminder) => acc.set(reminder.userId, [...(acc.get(reminder.userId) ?? []), reminder]),
    new Map<number, DuePaymentReminder[]>(),
  );

  const results = await Promise.allSettled(
    [...byPerson].map(async ([userId, theirs]) => {
      if (await claimDailyReminder(userId, theirs, now)) {
        await sendDailyReminder(theirs);
      }
    }),
  );
  // One person's failure must not stop the others
  results.forEach((result) => {
    if ('rejected' === result.status) {
      console.error('Error sending a payment reminder', result.reason);
    }
  });
}

export async function checkPaymentReminders() {
  try {
    await sendDuePaymentReminders();
  } catch (e) {
    console.error('Error checking payment reminders', e);
  } finally {
    // Re-check every hour
    setTimeout(checkPaymentReminders, 1000 * 60 * 60);
  }
}

async function sendBillReminderNotificationOnce(
  billReminderId: number,
  userId: number,
  dayOffset: number,
  pushData: PushMessage,
) {
  try {
    await db.billReminderNotification.create({ data: { billReminderId, userId, dayOffset } });
  } catch {
    // Unique constraint violation = already sent for this cycle, skip.
    return;
  }
  await sendPushNotificationToUsers([userId], pushData);
}

/**
 * Debug-only: fires a real push through the same sendPushNotificationToUsers
 * pipeline and the same copy generator checkBillReminderNotifications uses,
 * against a genuine reminder the caller owns/is part of — bypassing the
 * day-count/threshold gate so it fires immediately. Never fabricates reminder
 * data; throws if the reminder doesn't exist or isn't visible to the caller.
 */
export async function sendBillReminderTestNotification(
  billReminderId: number,
  requestorId: number,
) {
  const reminder = await db.billReminder.findUnique({
    where: { id: billReminderId },
    include: { group: { select: { id: true, name: true } }, members: true },
  });

  if (!reminder) {
    throw new Error('Reminder not found');
  }
  const isVisible =
    reminder.createdBy === requestorId || reminder.members.some((m) => m.userId === requestorId);
  if (!isVisible) {
    throw new Error('Reminder not visible to this user');
  }

  const message =
    reminder.groupId === null || !reminder.group
      ? PERSONAL_DUE_TODAY_COPY(reminder.title)
      : reminder.createdBy === requestorId
        ? CREATOR_PROMPT_COPY[3]!(reminder.title, reminder.group.name)
        : MEMBER_NOTICE_COPY[3]!(reminder.title, reminder.group.name);

  return sendPushNotificationToUsers([requestorId], {
    title: 'Bill Reminder (test)',
    message,
    data: { url: reminder.groupId ? `/groups/${reminder.groupId}` : '/account' },
  });
}

export async function sendDueBillReminders(now = new Date()) {
  await refreshOverdueStatuses(now);
  if (!isReminderHour(now, env.RECURRENCE_TIME_ZONE)) {
    return;
  }

  const reminders = await db.billReminder.findMany({
    where: {
      status: { in: [BillReminderStatus.UPCOMING, BillReminderStatus.PAST_DUE] },
      creator: { deletedAt: null },
    },
    include: {
      group: { select: { id: true, name: true } },
      members: { where: { user: { deletedAt: null } } },
      creator: { select: { id: true } },
    },
  });

  await Promise.all(
    reminders.map(async (reminder) => {
      const daysLeft = daysUntil(reminder.dueDate, now, env.RECURRENCE_TIME_ZONE);

      if (reminder.groupId === null || !reminder.group) {
        // Personal reminder: creator only, on the due date itself.
        if (daysLeft === 0) {
          await sendBillReminderNotificationOnce(reminder.id, reminder.createdBy, 0, {
            title: 'Bill Reminder',
            message: PERSONAL_DUE_TODAY_COPY(reminder.title),
            data: { url: '/account' },
          });
        }
        return;
      }

      const groupName = reminder.group.name;
      const url = `/groups/${reminder.groupId}`;

      if (CREATOR_THRESHOLDS.includes(daysLeft)) {
        const copyFn = CREATOR_PROMPT_COPY[daysLeft]!;
        await sendBillReminderNotificationOnce(reminder.id, reminder.createdBy, daysLeft, {
          title: 'Bill Reminder',
          message: copyFn(reminder.title, groupName),
          data: { url },
        });
      }

      if (MEMBER_THRESHOLDS.includes(daysLeft)) {
        const copyFn = MEMBER_NOTICE_COPY[daysLeft]!;
        const otherMembers = reminder.members.filter((m) => m.userId !== reminder.createdBy);
        await Promise.all(
          otherMembers.map((member) =>
            sendBillReminderNotificationOnce(
              reminder.id,
              member.userId,
              // Member and creator dedupe keys share the same [billReminderId, userId, dayOffset]
              // Space; creator/member never overlap for a given userId since a creator's own
              // Notifications use CREATOR_THRESHOLDS/CREATOR_OVERDUE_THRESHOLDS offsets
              // Exclusively.
              memberNoticeDayOffset(daysLeft),
              {
                title: 'Bill Reminder',
                message: copyFn(reminder.title, groupName),
                data: { url },
              },
            ),
          ),
        );
      }

      // Overdue nudge: creator only, only while unresolved (status stays PAST_DUE
      // Until amount entered or cycle skipped — see refreshOverdueStatuses).
      if (reminder.status === BillReminderStatus.PAST_DUE) {
        const daysOverdue = -daysLeft;
        if (CREATOR_OVERDUE_THRESHOLDS.includes(daysOverdue)) {
          const copyFn = CREATOR_OVERDUE_COPY[daysOverdue]!;
          await sendBillReminderNotificationOnce(
            reminder.id,
            reminder.createdBy,
            creatorOverdueDayOffset(daysOverdue),
            {
              title: 'Bill Reminder',
              message: copyFn(reminder.title, groupName),
              data: { url },
            },
          );
        }
      }
    }),
  );
}

export async function checkBillReminderNotifications() {
  try {
    await sendDueBillReminders();
  } catch (e) {
    console.error('Error checking bill reminder notifications', e);
  } finally {
    // Hourly, as a 24-hour wait can skip a whole day when the clocks change.
    // Each reminder is recorded when sent, so it still goes out only once.
    setTimeout(checkBillReminderNotifications, 1000 * 60 * 60);
  }
}
