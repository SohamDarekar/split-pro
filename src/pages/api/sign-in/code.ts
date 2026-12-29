import { z } from 'zod';

import { LOGIN_CODE_LENGTH } from '~/lib/loginCode';
import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { emailSchema } from '~/server/signIn/email';
import { createSignInLink, redeemLoginCode } from '~/server/signIn/loginCode';
import { SignInError, getSafePath, signInEndpoint } from '~/server/signIn/request';

/** Swaps a correct code for a one-minute NextAuth link that the browser opens straight away. */
export default signInEndpoint(
  z.object({
    email: emailSchema,
    code: z.string().trim().length(LOGIN_CODE_LENGTH),
    callbackUrl: z.string().optional(),
  }),
  async ({ email, code, callbackUrl }, { ip }) => {
    const caller = { account: email, ip };
    await limitAttempts('code', caller);
    if (!(await redeemLoginCode(email, code))) {
      throw new SignInError('wrong_code');
    }
    await forgiveAttempts('code', caller);
    return { redirectTo: await createSignInLink(email, getSafePath(callbackUrl), 60_000) };
  },
);
