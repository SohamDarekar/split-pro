import { z } from 'zod';

import { limitAttempts } from '~/server/signIn/attempts';
import { isEmailConfigured } from '~/server/signIn/config';
import { emailSchema } from '~/server/signIn/email';
import { sendPasswordReset } from '~/server/signIn/passwordReset';
import { SignInError, signInEndpoint } from '~/server/signIn/request';

export default signInEndpoint(z.object({ email: emailSchema }), async ({ email }, { ip }) => {
  if (!isEmailConfigured()) {
    throw new SignInError('email_unavailable');
  }
  await limitAttempts('resetRequest', { account: null, ip });
  // Answers before looking up the account, so neither the answer nor its timing shows if it exists
  limitAttempts('resetRequest', { account: email, ip: null })
    .then(() => sendPasswordReset(email))
    .catch((error: unknown) => {
      if (!(error instanceof SignInError)) {
        console.error('Failed to send password reset', error);
      }
    });
  return {};
});
