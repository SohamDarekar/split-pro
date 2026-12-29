import { WebAuthnError } from '@simplewebauthn/browser';

/** The person closed the browser's dialog, or another request replaced it. Not worth an error. */
export const isPasskeyCancelled = (error: unknown) => {
  const names = [error, error instanceof WebAuthnError ? error.cause : null].map((item) =>
    item instanceof Error ? item.name : null,
  );
  return names.some((name) => 'NotAllowedError' === name || 'AbortError' === name);
};

export const isPasskeyAlreadyAdded = (error: unknown) =>
  error instanceof WebAuthnError && 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' === error.code;

/** A first name for a new passkey, which people can change. */
export const getDeviceName = (userAgent: string) =>
  (
    [
      [/iPhone/, 'iPhone'],
      [/iPad/, 'iPad'],
      [/Android/, 'Android'],
      [/Macintosh/, 'Mac'],
      [/Windows/, 'Windows'],
      [/CrOS/, 'Chromebook'],
      [/Linux/, 'Linux'],
    ] as const
  ).find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Passkey';
