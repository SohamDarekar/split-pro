import { z } from 'zod';

import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { completePasswordReset } from '~/server/signIn/passwordReset';
import { signInEndpoint } from '~/server/signIn/request';

export default signInEndpoint(
  z.object({ token: z.string().min(1).max(256), password: z.string().max(1024) }),
  async ({ token, password }, { ip }) => {
    await limitAttempts('reset', { account: null, ip });
    const email = await completePasswordReset(token, password);
    // They forgot the old password, so failed guesses shouldn't delay the new one
    await forgiveAttempts('password', { account: email, ip: null });
    return {};
  },
);
