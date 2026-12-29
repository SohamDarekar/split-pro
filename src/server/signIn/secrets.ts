import { createHash, createHmac, randomBytes } from 'node:crypto';

import { env } from '~/env';

/** NextAuth demands a secret in production; the fallback only serves local development. */
export const getAuthSecret = () => env.NEXTAUTH_SECRET ?? 'splitpro-development-secret';

export const createToken = () => randomBytes(32).toString('hex');

/** For anything stored that must not be readable or guessable from a copy of the database. */
export const hashSecret = (purpose: string, value: string) =>
  createHmac('sha256', getAuthSecret()).update(`${purpose}:${value}`).digest('hex');

/** How NextAuth stores the token of an emailed link. */
export const hashLinkToken = (token: string) =>
  createHash('sha256').update(`${token}${getAuthSecret()}`).digest('hex');
