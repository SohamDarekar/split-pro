import { type NextApiRequest, type NextApiResponse } from 'next';
import NextAuth from 'next-auth';

import { authOptions } from '~/server/auth';
import { limitAttempts } from '~/server/signIn/attempts';
import { getAppUrl } from '~/server/signIn/config';
import { emailSchema } from '~/server/signIn/email';
import { SignInError, getClientIp, isSameOrigin } from '~/server/signIn/request';
import { getSessionCookieName } from '~/server/signIn/session';

const handler = NextAuth(authOptions);

/** Codes from before the update were this short and had no limit on guesses. */
const MIN_LINK_TOKEN_LENGTH = 32;

const getErrorUrl = (error: string) => {
  const url = new URL('/auth/signin', getAppUrl());
  url.searchParams.set('error', error);
  return url.toString();
};

const nextAuth = async (req: NextApiRequest, res: NextApiResponse) => {
  const [action, provider] = [req.query.nextauth].flat();

  if ('callback' === action && 'email' === provider) {
    const [token] = [req.query.token].flat();
    if (token && MIN_LINK_TOKEN_LENGTH > token.length) {
      res.redirect(getErrorUrl('Verification'));
      return undefined;
    }
  }

  if ('callback' === action && 'email' !== provider) {
    // NextAuth links the provider's account to whoever is signed in, whatever its email address.
    // A borrowed phone would be enough to add a way in, so match by email address only.
    const cookies = { ...req.cookies };
    delete cookies[getSessionCookieName()];
    Object.defineProperty(req, 'cookies', { value: cookies, configurable: true });
  }

  // Requests from other sites are left for NextAuth to refuse, and don't count
  if ('signin' === action && 'email' === provider && 'POST' === req.method && isSameOrigin(req)) {
    const body = req.body as { email?: unknown; json?: unknown } | undefined;
    const email = emailSchema.safeParse(body?.email);
    try {
      await limitAttempts('codeRequest', {
        account: email.success ? email.data : null,
        ip: getClientIp(req),
      });
    } catch (error) {
      if (!(error instanceof SignInError)) {
        throw error;
      }
      const url = getErrorUrl('TooManyAttempts');
      if ('true' === body?.json) {
        res.status(429).json({ url });
        return undefined;
      }
      res.redirect(303, url);
      return undefined;
    }
  }

  // oxlint-disable-next-line typescript/no-unsafe-return
  return handler(req, res);
};

export default nextAuth;
