import type { BalanceView } from '@prisma/client';

import { simplifyDebts } from '~/lib/simplify';

const debt = (userId: number, friendId: number, amount: bigint, currency = 'AUD') =>
  [
    { userId, friendId, amount },
    { userId: friendId, friendId: userId, amount: -amount },
  ].map(
    (balance): BalanceView => ({
      ...balance,
      currency,
      groupId: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }),
  );

const open = (balances: BalanceView[]) => balances.filter(({ amount }) => 0n !== amount);
const pairs = (balances: BalanceView[]) =>
  open(balances).map(({ userId, friendId, currency }) => `${userId}:${friendId}:${currency}`);
const totals = (balances: BalanceView[]) =>
  Object.fromEntries(
    [...new Set(balances.map(({ userId, currency }) => `${userId}:${currency}`))]
      .toSorted()
      .map((key) => [
        key,
        balances
          .filter(({ userId, currency }) => key === `${userId}:${currency}`)
          .reduce((sum, { amount }) => sum + amount, 0n),
      ]),
  );

describe('simplifyDebts with guests', () => {
  const [ann, ben, cat, guest] = [1, 2, 3, 9];
  const members = new Set([ann, ben, cat]);

  it('should not move a guest debt to someone else, and still simplify the members', () => {
    // The guest owes ann, ann owes ben, ben owes cat
    const balances = [...debt(ann, guest, 10n), ...debt(ben, ann, 10n), ...debt(cat, ben, 10n)];
    expect(pairs(simplifyDebts(balances))).toContain(`${cat}:${guest}:AUD`);

    const result = simplifyDebts(balances, members);
    expect(pairs(result).toSorted()).toEqual(
      pairs([...debt(ann, guest, 10n), ...debt(cat, ann, 10n)]).toSorted(),
    );
    expect(totals(result)).toEqual(totals(balances));
  });

  it('should keep a former member who left settled up free of debts', () => {
    const balances = [...debt(ann, guest, 10n), ...debt(guest, ben, 10n)];
    const result = simplifyDebts(balances, members);
    expect(open(result).filter(({ userId }) => guest === userId)).toEqual([]);
    expect(totals(result)).toEqual(totals(balances));
  });

  it('should match plain simplification when everyone is a member', () => {
    const balances = [...debt(ann, ben, 5n), ...debt(ben, cat, 7n), ...debt(cat, ann, 1n)];
    expect(simplifyDebts(balances, members)).toEqual(simplifyDebts(balances));
  });

  it('should keep totals and invent no guest pairs in many random groups', () => {
    // Fixed sequence, so a failure can be repeated
    let state = 42;
    const next = (max: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * max);
    };
    Array.from({ length: 500 }).forEach(() => {
      const people = Array.from({ length: 3 + next(6) }, (_, i) => i + 1);
      const memberIds = new Set(people.filter((id) => 1 === id || 0 < next(3)));
      const balances = people.flatMap((a) =>
        people
          .filter((b) => a < b && 0 < next(3))
          .flatMap((b) => debt(a, b, BigInt(next(9) - 4), 0 === next(2) ? 'AUD' : 'INR')),
      );
      const result = simplifyDebts(balances, memberIds);
      expect(totals(result)).toEqual(totals(balances));
      const known = new Set(pairs(balances));
      const guestPairs = pairs(
        result.filter(({ userId, friendId }) => !memberIds.has(userId) || !memberIds.has(friendId)),
      );
      expect(guestPairs.filter((pair) => !known.has(pair))).toEqual([]);
    });
  });
});
