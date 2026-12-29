import { z } from 'zod';

import { limitAttempts } from '~/server/signIn/attempts';
import { createAuthenticationOptions } from '~/server/signIn/passkeys';
import { signInEndpoint } from '~/server/signIn/request';

export default signInEndpoint(z.object({}), async (_, { ip }) => {
  await limitAttempts('passkeyOptions', { account: null, ip });
  return createAuthenticationOptions('sign-in');
});
