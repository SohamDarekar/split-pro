import { hash, verify } from '@node-rs/argon2';

import { type PasswordProblem, getPasswordLengthProblem } from '~/lib/passwordRules';
import { db } from '~/server/db';
import { sendSecurityEmail } from '~/server/mailer';

import commonPasswords from './commonPasswords.json';
import { signOutElsewhere } from './methods';

/** Argon2id is the library's default algorithm. These costs are OWASP's recommendation. */
const HASH_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

/** Hash of a random password nobody knows, with the options above. */
export const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$N9h06iqvcZZRVS5jKbZB5g$f7M0JgUONt/wOHzzscAqzjB4/CXUjMaXsgL0lZV6jtw';

/** Passwords of 10 or more characters from the frequency list of zxcvbn-ts (MIT licence). */
const common = new Set(commonPasswords);

/** The same characters typed on different devices can be encoded differently. */
const normalise = (password: string) => password.normalize('NFKC');

export const hashPassword = (password: string) => hash(normalise(password), HASH_OPTIONS);

/** Takes as long without a hash as with one, so timing doesn't show who has a password. */
export const verifyPassword = async (stored: string | undefined, password: string) => {
  const matches = await verify(stored ?? DUMMY_HASH, normalise(password));
  return undefined !== stored && matches;
};

const isSequence = (password: string) => {
  const codes = [...password].map((character) => character.codePointAt(0)!);
  const step = codes[1]! - codes[0]!;
  return 1 >= Math.abs(step) && codes.every((code, i) => 0 === i || step === code - codes[i - 1]!);
};

/** One to three characters over and over, like "abcabcabcabc". */
const isRepetition = (password: string) => /^(.{1,3}?)\1+.{0,2}$/u.test(password);

export const getPasswordProblem = (
  password: string,
  email: string | null,
): PasswordProblem | null => {
  const lengthProblem = getPasswordLengthProblem(password);
  if (lengthProblem) {
    return lengthProblem;
  }
  const simple = normalise(password).toLowerCase();
  const isGuessable =
    common.has(simple) ||
    isSequence(simple) ||
    isRepetition(simple) ||
    simple === email ||
    simple === email?.split('@')[0];
  return isGuessable ? 'too_common' : null;
};

/** The user's id if the email address and password match, whatever the reason they don't. */
export const checkPasswordSignIn = async (email: string, password: string) => {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, deletedAt: true, password: { select: { hash: true } } },
  });
  const matches = await verifyPassword(user?.password?.hash, password);
  return user && !user.deletedAt && matches ? user.id : null;
};

interface PasswordOwner {
  id: number;
  email: string | null;
}

/** Sets or changes a password. A change signs out every session but the current one. */
export const savePassword = async (
  user: PasswordOwner,
  password: string,
  current: { sessionId: string; pushEndpoint?: string },
) => {
  const newHash = await hashPassword(password);
  const changed = await db.$transaction(async (tx) => {
    const existing = await tx.userPassword.findUnique({ where: { userId: user.id } });
    await tx.userPassword.upsert({
      where: { userId: user.id },
      create: { userId: user.id, hash: newHash },
      update: { hash: newHash },
    });
    if (existing) {
      await signOutElsewhere(tx, user.id, current);
    }
    return Boolean(existing);
  });
  notifySecurityChange(user.email, changed ? 'password_changed' : 'password_added');
};

/** Doesn't wait for the mail server, and never fails the change that was already made. */
export const notifySecurityChange = (
  email: string | null,
  change: Parameters<typeof sendSecurityEmail>[1],
) => {
  if (email) {
    sendSecurityEmail(email, change).catch((error: unknown) => {
      console.error('Failed to send security email', error);
    });
  }
};
