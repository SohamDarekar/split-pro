import { randomBytes } from 'node:crypto';
import { type IncomingMessage, type ServerResponse } from 'node:http';

import { db } from '~/server/db';

import { SESSION_MAX_AGE_SECONDS, getAppUrl } from './config';

type CookieRequest = Pick<IncomingMessage, 'headers'> & {
  cookies?: Partial<Record<string, string>>;
};
type CookieResponse = Pick<ServerResponse, 'appendHeader'>;

const isSecure = () => 'https:' === getAppUrl().protocol;

/** The name NextAuth gives its session cookie. It depends on whether the app's address is https. */
export const getSessionCookieName = () => `${isSecure() ? '__Secure-' : ''}next-auth.session-token`;

export const getSessionToken = ({ cookies }: CookieRequest): string | null =>
  cookies?.[getSessionCookieName()] ?? null;

/**
 * Signs someone in the way NextAuth does: a `Session` row and the same cookie. Call it only after
 * checking who they are. `confirmed` means they just proved it with a password or passkey, which also
 * lets them change their sign-in methods for a while. Returns null, and signs nobody in, if the account is deleted or missing.
 */
export const createUserSession = async (
  req: CookieRequest,
  res: CookieResponse,
  userId: number,
  { confirmed = false } = {},
): Promise<{ id: string } | null> => {
  const sessionToken = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const previousToken = getSessionToken(req);

  const session = await db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { deletedAt: true } });
    if (!user || user.deletedAt) {
      return null;
    }
    if (previousToken) {
      await tx.session.deleteMany({ where: { sessionToken: previousToken } });
    }
    return tx.session.create({
      data: {
        sessionToken,
        userId,
        expires,
        ...(confirmed ? { confirmation: { create: { confirmedAt: new Date() } } } : {}),
      },
      select: { id: true },
    });
  });
  if (!session) {
    return null;
  }

  const attributes = [
    `${getSessionCookieName()}=${sessionToken}`,
    'Path=/',
    `Expires=${expires.toUTCString()}`,
    'HttpOnly',
    ...(isSecure() ? ['Secure'] : []),
    'SameSite=Lax',
  ];
  res.appendHeader('Set-Cookie', attributes.join('; '));
  return session;
};
