import { z } from 'zod';

import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { getHomePath } from '~/server/signIn/config';
import { emailSchema } from '~/server/signIn/email';
import { checkPasswordSignIn } from '~/server/signIn/password';
import { SignInError, getSafePath, signInEndpoint } from '~/server/signIn/request';
import { createUserSession } from '~/server/signIn/session';

export default signInEndpoint(
  z.object({
    email: emailSchema,
    password: z.string().min(1).max(1024),
    callbackUrl: z.string().optional(),
  }),
  async ({ email, password, callbackUrl }, { req, res, ip }) => {
    const caller = { account: email, ip };
    await limitAttempts('password', caller);
    const userId = await checkPasswordSignIn(email, password);
    // The same answer whether the address is unknown, has no password or the password is wrong
    if (null === userId || !(await createUserSession(req, res, userId, { confirmed: true }))) {
      throw new SignInError('wrong_password');
    }
    await forgiveAttempts('password', caller);
    return { redirectTo: getSafePath(callbackUrl) ?? getHomePath() };
  },
);
