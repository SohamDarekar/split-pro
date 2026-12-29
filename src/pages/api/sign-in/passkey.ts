import { z } from 'zod';

import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { getHomePath } from '~/server/signIn/config';
import { passkeyResponseSchema, verifyPasskey } from '~/server/signIn/passkeys';
import { SignInError, getSafePath, signInEndpoint } from '~/server/signIn/request';
import { createUserSession } from '~/server/signIn/session';

export default signInEndpoint(
  passkeyResponseSchema.extend({ callbackUrl: z.string().optional() }),
  async ({ callbackUrl, ...response }, { req, res, ip }) => {
    const caller = { account: null, ip };
    await limitAttempts('passkey', caller);
    const userId = await verifyPasskey(response, 'sign-in');
    if (null === userId || !(await createUserSession(req, res, userId, { confirmed: true }))) {
      throw new SignInError('wrong_passkey');
    }
    await forgiveAttempts('passkey', caller);
    return { redirectTo: getSafePath(callbackUrl) ?? getHomePath() };
  },
);
