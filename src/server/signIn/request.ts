import { type NextApiRequest, type NextApiResponse } from 'next';
import { type z } from 'zod';

import { env } from '~/env';
import { parseIpRanges, resolveClientIp } from './clientIp';

import { getAppUrl } from './config';

type RequestDetails = Pick<NextApiRequest, 'headers'> & {
  socket?: { remoteAddress?: string };
};

let warnedAboutProxy = false;

export const getClientIp = ({ headers, socket }: RequestDetails): string | null => {
  const { ip, unknownProxy } = resolveClientIp(
    socket?.remoteAddress,
    headers['x-forwarded-for'],
    env.TRUSTED_PROXIES ? parseIpRanges(env.TRUSTED_PROXIES) : null,
  );
  if (unknownProxy && !warnedAboutProxy) {
    warnedAboutProxy = true;
    console.warn(
      'The app is behind a proxy, but TRUSTED_PROXIES is not set. Sign-in attempts are limited per account only, not per IP address.',
    );
  }
  return ip;
};

/** Browsers send `Origin` with every POST, so a missing one is refused as well. */
export const isSameOrigin = ({ headers }: Pick<RequestDetails, 'headers'>) =>
  headers.origin === getAppUrl().origin;

/** The path to go to after signing in, or null if it would leave the app. */
export const getSafePath = (target: unknown): string | null => {
  if ('string' !== typeof target || '' === target) {
    return null;
  }
  const { origin } = getAppUrl();
  try {
    const url = new URL(target, origin);
    if (url.origin !== origin) {
      return null;
    }
    // A path that starts with two slashes would be read as another site
    return `/${url.pathname.replace(/^\/+/, '')}${url.search}${url.hash}`;
  } catch {
    return null;
  }
};

export class SignInError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(code: string, status = 400, retryAfterSeconds?: number) {
    super(code);
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A POST endpoint for people who aren't signed in: same origin only, never cached. */
export const signInEndpoint =
  <Schema extends z.ZodType, Result extends object>(
    schema: Schema,
    handler: (
      input: z.output<Schema>,
      context: { req: NextApiRequest; res: NextApiResponse; ip: string | null },
    ) => Promise<Result>,
  ) =>
  async (req: NextApiRequest, res: NextApiResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    if ('POST' !== req.method) {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ error: 'method_not_allowed' });
      return;
    }
    if (!isSameOrigin(req)) {
      res.status(403).json({ error: 'wrong_origin' });
      return;
    }
    const input = schema.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: 'invalid_input' });
      return;
    }
    try {
      res.status(200).json(await handler(input.data, { req, res, ip: getClientIp(req) }));
    } catch (error) {
      if (!(error instanceof SignInError)) {
        console.error('Sign-in request failed', error);
        res.status(500).json({ error: 'unknown' });
        return;
      }
      if (undefined !== error.retryAfterSeconds) {
        res.setHeader('Retry-After', error.retryAfterSeconds);
      }
      res
        .status(error.status)
        .json({ error: error.code, retryAfterSeconds: error.retryAfterSeconds });
    }
  };
