import { type Prisma } from '@prisma/client';

import { db } from '~/server/db';

import { arePasskeysAvailable, getProviderIds, isEmailConfigured } from './config';
import { SignInError } from './request';

export const CONFIRMATION_LIFETIME_MS = 10 * 60 * 1000;

type Transaction = Prisma.TransactionClient;

export const isConfirmed = (confirmedAt: Date | undefined, now = new Date()) =>
  undefined !== confirmedAt && now.getTime() - confirmedAt.getTime() < CONFIRMATION_LIFETIME_MS;

export const confirmSession = async (sessionId: string) => {
  const confirmedAt = new Date();
  await db.sessionConfirmation.upsert({
    where: { sessionId },
    create: { sessionId, confirmedAt },
    update: { confirmedAt },
  });
};

/** Ends every other session, and stops push notifications to those devices. */
export const signOutElsewhere = async (
  tx: Transaction,
  userId: number,
  current?: { sessionId: string; pushEndpoint?: string },
) => {
  await tx.session.deleteMany({
    where: { userId, ...(current ? { id: { not: current.sessionId } } : {}) },
  });
  await tx.pushNotification.deleteMany({
    where: {
      userId,
      ...(current?.pushEndpoint ? { endpoint: { not: current.pushEndpoint } } : {}),
    },
  });
};

/**
 * Removes a password or passkey, unless that would leave no way to sign in. Locks the user, so two
 * removals at the same time can't each count on the other method.
 */
export const removeMethod = (userId: number, remove: (tx: Transaction) => Promise<number>) =>
  db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const removed = await remove(tx);
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        email: true,
        password: { select: { userId: true } },
        passkeys: { select: { id: true }, take: 1 },
        accounts: { where: { provider: { in: getProviderIds() } }, select: { id: true } },
      },
    });
    const canUseCode = isEmailConfigured() && null !== user.email;
    const canUsePasskey = arePasskeysAvailable() && 0 < user.passkeys.length;
    if (!canUseCode && !canUsePasskey && !user.password && 0 === user.accounts.length) {
      throw new SignInError('last_method');
    }
    return removed;
  });
