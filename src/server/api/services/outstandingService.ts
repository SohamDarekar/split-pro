import { simplifyDebts } from '~/lib/simplify';
import { type Prisma, type PrismaClient } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { env } from '~/env';
import { NON_SPENDING_SPLIT_TYPES } from '~/lib/splitTypes';
import { getUserBalances } from '~/server/api/services/balanceQuery';
import { BigMath } from '~/utils/numbers';

type Database = PrismaClient | Prisma.TransactionClient;

export const isPerExpenseMode = () => 'per_expense' === env.SETTLEMENT_MODE;

/** One amount that `debtorId` still owes `creditorId`. `amount` is always positive. */
export interface OutstandingDebt {
  debtorId: number;
  creditorId: number;
  currency: string;
  amount: bigint;
}

/**
 * Unsettled shares between a payer and someone else on the same expense. The payer's own row and
 * zero shares are never debts, and settlements and conversions are not expenses to settle.
 */
export const unsettledShareWhere = {
  settledAt: null,
  amount: { not: 0n },
  expense: { deletedAt: null, splitType: { notIn: [...NON_SPENDING_SPLIT_TYPES] } },
} satisfies Prisma.ExpenseParticipantWhereInput;

const sumDebts = (debts: OutstandingDebt[]): OutstandingDebt[] => {
  const totals = debts.reduce<Map<string, OutstandingDebt>>((acc, debt) => {
    const key = `${debt.debtorId}:${debt.creditorId}:${debt.currency}`;
    const existing = acc.get(key);
    acc.set(key, { ...debt, amount: (existing?.amount ?? 0n) + debt.amount });
    return acc;
  }, new Map());
  return [...totals.values()];
};

/** Amounts are never netted against each other: A owing B and B owing A stay two debts. */
const getUnsettledDebts = async (
  db: Database,
  where: Prisma.ExpenseParticipantWhereInput,
): Promise<OutstandingDebt[]> => {
  const shares = await db.expenseParticipant.findMany({
    where: { AND: [unsettledShareWhere, where] },
    select: {
      userId: true,
      amount: true,
      expense: { select: { paidBy: true, currency: true } },
    },
  });

  return sumDebts(
    shares
      .filter(({ userId, expense }) => userId !== expense.paidBy)
      .map(({ userId, amount, expense: { paidBy, currency } }) =>
        // On a refund the share is positive: the payer holds money that belongs to the participant.
        0n > amount
          ? { debtorId: userId, creditorId: paidBy, currency, amount: -amount }
          : { debtorId: paidBy, creditorId: userId, currency, amount },
      ),
  );
};

/** Everything a user owes or is owed, following the instance's settlement mode. */
export const getUserOutstandingDebts = async (
  db: Database,
  userId: number,
): Promise<OutstandingDebt[]> => {
  if (isPerExpenseMode()) {
    return getUnsettledDebts(db, { OR: [{ userId }, { expense: { paidBy: userId } }] });
  }

  const balances = await getUserBalances(db, userId);
  // Two people can have a balance in several groups
  return sumDebts(
    balances
      .filter(({ amount }) => 0n !== amount)
      .map(({ friendId, currency, amount }) => ({
        debtorId: 0n > amount ? userId : friendId,
        creditorId: 0n > amount ? friendId : userId,
        currency,
        amount: BigMath.abs(amount),
      })),
  );
};

/** The same debts with the people's names, to show why an account can't be deleted yet. */
export const getNamedOutstandingDebts = async (db: Database, userId: number) => {
  const debts = await getUserOutstandingDebts(db, userId);
  const users = await db.user.findMany({
    where: { id: { in: debts.flatMap(({ debtorId, creditorId }) => [debtorId, creditorId]) } },
    select: { id: true, name: true, email: true },
  });
  const people = new Map(users.map((user) => [user.id, user]));
  const toPerson = (id: number) => people.get(id) ?? { id, name: null, email: null };
  return debts.map(({ debtorId, creditorId, currency, amount }) => ({
    debtor: toPerson(debtorId),
    creditor: toPerson(creditorId),
    currency,
    amount,
  }));
};

/** An account can only be deleted, by its owner or an admin, once it owes and is owed nothing. */
export const assertNoOutstandingDebts = async (db: Database, userId: number) => {
  if (0 < (await getUserOutstandingDebts(db, userId)).length) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'This account still has outstanding balances. Settle them before deleting it.',
    });
  }
};

/** Whether two people still have unsettled shares with each other, in per_expense mode. */
export const hasUnsettledSharesBetween = async (db: Database, userId: number, friendId: number) =>
  0 <
  (
    await getUnsettledDebts(db, {
      OR: [
        { userId, expense: { paidBy: friendId } },
        { userId: friendId, expense: { paidBy: userId } },
      ],
    })
  ).length;

/**
 * In per_expense mode, the ids of users with an outstanding share in the group: people with an
 * unsettled share, and payers still waiting on one.
 */
export const getUnsettledUserIds = async (db: Database, groupId: number): Promise<number[]> => {
  const debts = await getUnsettledDebts(db, { expense: { groupId } });
  return [...new Set(debts.flatMap(({ debtorId, creditorId }) => [debtorId, creditorId]))];
};

/** Members and guests who still owe or are owed something in a group, in either settlement mode. */
export const getOutstandingUserIds = async (
  db: Database,
  groupId: number,
  simplify: boolean,
): Promise<number[]> => {
  if (isPerExpenseMode()) {
    return getUnsettledUserIds(db, groupId);
  }
  const [groupBalances, members] = await Promise.all([
    db.balanceView.findMany({ where: { groupId } }),
    db.groupUser.findMany({ where: { groupId }, select: { userId: true } }),
  ]);
  const balances = simplify
    ? simplifyDebts(groupBalances, new Set(members.map(({ userId }) => userId)))
    : groupBalances;
  return balances.filter(({ amount }) => 0n !== amount).map(({ userId }) => userId);
};
