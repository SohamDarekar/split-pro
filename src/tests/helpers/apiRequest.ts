import { type NextApiHandler, type NextApiRequest, type NextApiResponse } from 'next';

interface ApiRequest {
  body?: unknown;
  query?: Record<string, string | string[]>;
  cookies?: Record<string, string>;
  headers?: Record<string, string>;
  method?: string;
  ip?: string;
}

export interface ApiResult {
  status: number;
  body: Record<string, unknown>;
  headers: Record<string, unknown>;
  cookies: string[];
  redirect: string | null;
}

export const APP_ORIGIN = 'http://localhost:3000';

/** Runs a Next.js API route without a server. */
export const callApi = async (
  handler: NextApiHandler | ((req: NextApiRequest, res: NextApiResponse) => Promise<unknown>),
  { body, query, cookies, headers, method, ip }: ApiRequest = {},
): Promise<ApiResult> => {
  const result: ApiResult = { status: 200, body: {}, headers: {}, cookies: [], redirect: null };
  const setHeader = (name: string, value: unknown) => {
    result.headers[name.toLowerCase()] = value;
    if ('set-cookie' === name.toLowerCase()) {
      result.cookies = [value].flat() as string[];
    }
    if ('location' === name.toLowerCase()) {
      result.redirect = String(value);
    }
    return res;
  };
  const res = {
    status: (status: number) => {
      result.status = status;
      return res;
    },
    json: (value: Record<string, unknown>) => {
      result.body = value;
    },
    send: () => undefined,
    end: () => undefined,
    setHeader,
    getHeader: (name: string) => result.headers[name.toLowerCase()],
    appendHeader: (name: string, value: string) => setHeader(name, [...result.cookies, value]),
    redirect: (first: number | string, second?: string) => {
      result.status = 'number' === typeof first ? first : 307;
      result.redirect = second ?? String(first);
    },
  } as unknown as NextApiResponse;
  await handler(
    {
      method: method ?? 'POST',
      body,
      query: query ?? {},
      cookies: cookies ?? {},
      headers: { origin: APP_ORIGIN, ...headers },
      socket: { remoteAddress: ip ?? '203.0.113.7' },
    } as unknown as NextApiRequest,
    res,
  );
  return result;
};
