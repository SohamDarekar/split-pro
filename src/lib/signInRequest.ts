import { type TFunction } from 'next-i18next';

export class SignInRequestError extends Error {
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(code: string, retryAfterSeconds?: number) {
    super(code);
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Calls one of the sign-in endpoints. Throws a `SignInRequestError` with the server's reason. */
export const postSignIn = async <Result>(path: string, body: object): Promise<Result> => {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    retryAfterSeconds?: number;
  };
  if (!response.ok) {
    throw new SignInRequestError(data.error ?? 'unknown', data.retryAfterSeconds);
  }
  return data as Result;
};

/** The message for an error any sign-in step can give, or null for one the caller must explain. */
export const describeSignInError = (error: unknown, t: TFunction): string | null => {
  if (!(error instanceof SignInRequestError)) {
    return t('errors.signin_failed');
  }
  if ('too_many_attempts' === error.code) {
    return t('errors.too_many_attempts', {
      minutes: Math.ceil((error.retryAfterSeconds ?? 60) / 60),
    });
  }
  return ['unknown', 'invalid_input', 'wrong_origin'].includes(error.code)
    ? t('errors.signin_failed')
    : null;
};
