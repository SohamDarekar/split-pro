import { env } from '~/env';
import { db } from '~/server/db';

interface SignInAttempt {
  email?: string | null;
  account: { provider: string; providerAccountId: string; type: string } | null;
}

/** Whether signing in this way would use an account that is already there. */
const hasAccount = async ({ email, account }: SignInAttempt) => {
  if (email && (await db.user.count({ where: { email } }))) {
    return true;
  }
  if (!account || 'email' === account.type) {
    return false;
  }
  const { provider, providerAccountId } = account;
  return 0 < (await db.account.count({ where: { provider, providerAccountId } }));
};

/** The admin setting that stops new accounts, however they are created. */
export const areRegistrationsDisabled = async () => {
  const setting = await db.appMetadata.findUnique({ where: { key: 'registrations_disabled' } });
  return 'true' === setting?.value;
};

/** Whether this sign-in must be refused because it would create an account. */
export const isSignUpBlocked = async (attempt: SignInAttempt) => {
  const isEmail = 'email' === attempt.account?.type;
  const closed = (isEmail && env.DISABLE_EMAIL_SIGNUP) || (await areRegistrationsDisabled());
  return closed && !(await hasAccount(attempt));
};
