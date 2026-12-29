import { db } from '~/server/db';
import { sendPasswordResetEmail } from '~/server/mailer';

import { getAppUrl } from './config';
import { signOutElsewhere } from './methods';
import { getPasswordProblem, hashPassword, notifySecurityChange } from './password';
import { SignInError } from './request';
import { createToken, hashSecret } from './secrets';

const RESET_LIFETIME_MS = 30 * 60 * 1000;

const hashResetToken = (token: string) => hashSecret('password-reset', token);

/** Emails a link if the account exists. Never tell the person asking whether it did. */
export const sendPasswordReset = async (email: string) => {
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, deletedAt: true },
  });
  if (!user || user.deletedAt) {
    return;
  }
  const token = createToken();
  // Earlier links keep working, so a stranger asking again can't cancel the one just sent
  await db.passwordResetToken.create({
    data: {
      tokenHash: hashResetToken(token),
      userId: user.id,
      expires: new Date(Date.now() + RESET_LIFETIME_MS),
    },
  });
  const url = new URL('/auth/reset-password', getAppUrl());
  // Browsers don't send the part after # to the server, so the token stays out of its logs
  url.hash = `token=${token}`;
  await sendPasswordResetEmail(email, url.toString());
};

/** Sets a new password, uses up every reset link and signs out every session. */
export const completePasswordReset = async (token: string, password: string) => {
  const where = { tokenHash: hashResetToken(token), expires: { gt: new Date() } };
  const stored = await db.passwordResetToken.findFirst({
    where: { ...where, user: { deletedAt: null } },
    select: { user: { select: { id: true, email: true, emailVerified: true } } },
  });
  if (!stored) {
    throw new SignInError('invalid_token');
  }
  const { user } = stored;
  // A password that can't be used doesn't use up the link
  const problem = getPasswordProblem(password, user.email);
  if (problem) {
    throw new SignInError(problem);
  }
  const hash = await hashPassword(password);

  await db.$transaction(async (tx) => {
    const { count } = await tx.passwordResetToken.deleteMany({ where });
    if (0 === count) {
      throw new SignInError('invalid_token');
    }
    await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await tx.userPassword.upsert({
      where: { userId: user.id },
      create: { userId: user.id, hash },
      update: { hash },
    });
    // The link only reached them because the address is theirs
    if (!user.emailVerified) {
      await tx.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });
    }
    await signOutElsewhere(tx, user.id);
  });
  notifySecurityChange(user.email, 'password_reset');
  return user.email;
};
