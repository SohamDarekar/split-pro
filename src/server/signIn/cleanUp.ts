import { db } from '~/server/db';

const HOUR_MS = 60 * 60 * 1000;
/** Longer than any window in which attempts are counted. */
const ATTEMPT_LIFETIME_MS = 48 * HOUR_MS;

/** Removes codes, links, challenges and counters that no longer do anything. */
export const deleteExpiredSignInData = async (now = new Date()) => {
  const expired = { expires: { lt: now } };
  await db.loginCode.deleteMany({ where: expired });
  await db.passwordResetToken.deleteMany({ where: expired });
  await db.passkeyChallenge.deleteMany({ where: expired });
  await db.authAttempt.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - ATTEMPT_LIFETIME_MS) } },
  });
};

export const checkExpiredSignInData = async () => {
  try {
    await deleteExpiredSignInData();
  } catch (error) {
    console.error('Error deleting expired sign-in data', error);
  } finally {
    setTimeout(checkExpiredSignInData, HOUR_MS);
  }
};
