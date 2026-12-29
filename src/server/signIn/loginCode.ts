import { randomInt, timingSafeEqual } from 'node:crypto';

import { LOGIN_CODE_LENGTH } from '~/lib/loginCode';
import { db } from '~/server/db';
import { sendSignUpEmail } from '~/server/mailer';

import { getAppUrl } from './config';
import { createToken, hashLinkToken, hashSecret } from './secrets';

export const CODE_LIFETIME_MS = 10 * 60 * 1000;
export const CODE_MAX_WRONG_ATTEMPTS = 5;
const LINK_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** A code for one purpose never works for the other. */
export type CodePurpose = 'sign-in' | 'confirm';

const hashCode = (purpose: CodePurpose, email: string, code: string) =>
  hashSecret(`code:${purpose}:${email}`, code);

/** Creates a code, which replaces any earlier one for this address and purpose. */
export const issueLoginCode = async (email: string, purpose: CodePurpose = 'sign-in') => {
  const code = randomInt(10 ** LOGIN_CODE_LENGTH)
    .toString()
    .padStart(LOGIN_CODE_LENGTH, '0');
  const data = {
    codeHash: hashCode(purpose, email, code),
    expires: new Date(Date.now() + CODE_LIFETIME_MS),
    wrongAttempts: 0,
  };
  await db.loginCode.upsert({
    where: { identifier_purpose: { identifier: email, purpose } },
    create: { identifier: email, purpose, ...data },
    update: data,
  });
  return code;
};

/** Checks a code and uses it up. A wrong one counts against it. */
export const redeemLoginCode = (email: string, code: string, purpose: CodePurpose = 'sign-in') =>
  db.$transaction(async (tx) => {
    const where = { identifier_purpose: { identifier: email, purpose } };
    await tx.$queryRaw`SELECT 1 FROM "LoginCode" WHERE "identifier" = ${email} AND "purpose" = ${purpose} FOR UPDATE`;
    const stored = await tx.loginCode.findUnique({ where });
    if (
      !stored ||
      stored.expires <= new Date() ||
      CODE_MAX_WRONG_ATTEMPTS <= stored.wrongAttempts
    ) {
      return false;
    }
    if (
      !timingSafeEqual(Buffer.from(stored.codeHash), Buffer.from(hashCode(purpose, email, code)))
    ) {
      await tx.loginCode.update({ where, data: { wrongAttempts: { increment: 1 } } });
      return false;
    }
    await tx.loginCode.delete({ where });
    return true;
  });

/**
 * Creates the address of a one-time NextAuth sign-in link, which replaces any earlier one. NextAuth
 * then does the sign-in itself, including new accounts.
 */
export const createSignInLink = async (
  email: string,
  callbackPath: string | null,
  lifetimeMs = LINK_LIFETIME_MS,
) => {
  const token = createToken();
  await db.$transaction([
    db.verificationToken.deleteMany({ where: { identifier: email } }),
    db.verificationToken.create({
      data: {
        identifier: email,
        token: hashLinkToken(token),
        expires: new Date(Date.now() + lifetimeMs),
      },
    }),
  ]);
  const url = new URL('/api/auth/callback/email', getAppUrl());
  url.search = new URLSearchParams({
    callbackUrl: new URL(callbackPath ?? '/', getAppUrl()).toString(),
    token,
    email,
  }).toString();
  return url.toString();
};

/** Sends the same email as asking for a code on the sign-in page. */
export const sendSignInEmail = async (email: string) => {
  const [url, code] = [await createSignInLink(email, null), await issueLoginCode(email)];
  return sendSignUpEmail(email, url, code);
};
