import { getIpBucket } from './clientIp';
import { db } from '~/server/db';

import { SignInError } from './request';
import { hashSecret } from './secrets';

interface AttemptRule {
  /** Attempts before there is any wait. */
  free: number;
  /** The first wait, which doubles with each further attempt. */
  baseSeconds: number;
  maxSeconds: number;
  /** Counting starts again after this long without an attempt. */
  windowSeconds: number;
}

const HOUR = 3600;
const PER_IP: AttemptRule = { free: 20, baseSeconds: 30, maxSeconds: 900, windowSeconds: HOUR };

/**
 * Each method counts on its own, so trying too often slows down that method only. Nothing here
 * affects existing sessions.
 */
const RULES = {
  // The longest wait is shorter than a code lasts, so the last email always holds a working code
  codeRequest: { free: 3, baseSeconds: 30, maxSeconds: 300, windowSeconds: HOUR },
  codeRequestIp: PER_IP,
  // On top of the 5 tries each code allows, so guessing doesn't restart with each new code
  code: { free: 10, baseSeconds: 60, maxSeconds: HOUR, windowSeconds: 24 * HOUR },
  codeIp: PER_IP,
  password: { free: 5, baseSeconds: 30, maxSeconds: 900, windowSeconds: HOUR },
  passwordIp: PER_IP,
  resetRequest: { free: 3, baseSeconds: 30, maxSeconds: 900, windowSeconds: HOUR },
  resetRequestIp: PER_IP,
  // Reset links can't be guessed, so this only limits the work of checking them
  reset: PER_IP,
  resetIp: PER_IP,
  // Passkeys can't be guessed either
  passkey: PER_IP,
  passkeyIp: PER_IP,
  // The sign-in page asks for a challenge when it opens and every few minutes after
  passkeyOptions: { ...PER_IP, free: 200 },
  passkeyOptionsIp: { ...PER_IP, free: 200 },
  // Confirming who you are while signed in
  confirmCodeRequest: { free: 3, baseSeconds: 30, maxSeconds: 300, windowSeconds: HOUR },
  confirmCodeRequestIp: PER_IP,
  confirm: { free: 5, baseSeconds: 30, maxSeconds: 900, windowSeconds: HOUR },
  confirmIp: PER_IP,
} satisfies Record<string, AttemptRule>;

export type AttemptMethod = keyof {
  [Rule in keyof typeof RULES as Rule extends `${string}Ip` ? never : Rule]: true;
};
interface Caller {
  /** An email address or user id. */
  account: string | null;
  ip: string | null;
}

const getKeys = (method: AttemptMethod, { account, ip }: Caller) => ({
  accountKey: account && hashSecret(`attempt:${method}`, account),
  ipKey: ip && hashSecret(`attempt:${method}Ip`, getIpBucket(ip)),
});

/** Not the current time: a request that started a moment earlier would then have to wait. */
const NO_WAIT = new Date(0);

/** Counts one attempt. Returns the seconds to wait if it comes too soon, and doesn't count then. */
const takeAttempt = (key: string, rule: AttemptRule, now: Date) =>
  db.$transaction(async (tx) => {
    // The insert or update locks the row, so attempts sent at the same time are counted in turn
    await tx.authAttempt.upsert({
      where: { key },
      create: { key, count: 0, nextAllowedAt: NO_WAIT, updatedAt: now },
      update: { key },
    });
    const [current] = await tx.$queryRaw<
      { count: number; nextAllowedAt: Date; updatedAt: Date }[]
    >`SELECT "count", "nextAllowedAt", "updatedAt" FROM "AuthAttempt" WHERE "key" = ${key} FOR UPDATE`;
    const wait = Math.ceil((current!.nextAllowedAt.getTime() - now.getTime()) / 1000);
    if (0 < wait) {
      return wait;
    }
    const expired = now.getTime() - current!.updatedAt.getTime() > rule.windowSeconds * 1000;
    const count = (expired ? 0 : current!.count) + 1;
    const delay = Math.min(
      rule.baseSeconds * 2 ** Math.min(count - rule.free, 20),
      rule.maxSeconds,
    );
    const nextAllowedAt = count < rule.free ? NO_WAIT : new Date(now.getTime() + delay * 1000);
    await tx.authAttempt.update({
      where: { key },
      data: { count, nextAllowedAt, updatedAt: now },
    });
    return 0;
  });

/** Call before checking a secret, so attempts sent at once can't get past the limit. */
export const limitAttempts = async (method: AttemptMethod, caller: Caller, now = new Date()) => {
  const { accountKey, ipKey } = getKeys(method, caller);
  const ipWait = ipKey ? await takeAttempt(ipKey, RULES[`${method}Ip`], now) : 0;
  const wait = ipWait || !accountKey ? ipWait : await takeAttempt(accountKey, RULES[method], now);
  if (0 < wait) {
    throw new SignInError('too_many_attempts', 429, wait);
  }
};

/** Call after a correct secret. Only this one attempt is taken off the IP address. */
export const forgiveAttempts = async (method: AttemptMethod, caller: Caller) => {
  const { accountKey, ipKey } = getKeys(method, caller);
  if (accountKey) {
    await db.authAttempt.deleteMany({ where: { key: accountKey } });
  }
  if (ipKey) {
    await db.authAttempt.updateMany({
      where: { key: ipKey, count: { gt: 0 } },
      data: { count: { decrement: 1 }, nextAllowedAt: NO_WAIT },
    });
  }
};
