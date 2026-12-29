import {
  type AuthenticationResponseJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  WebAuthnAbortService,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
} from '@simplewebauthn/browser';
import { useTranslation } from 'next-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useIsClient } from '~/hooks/useIsClient';
import { isPasskeyCancelled } from '~/lib/passkey';
import { describeSignInError, postSignIn } from '~/lib/signInRequest';

interface PasskeyRequest {
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeToken: string;
}

/** Challenges last 5 minutes, and the page can stay open for longer. */
const REFRESH_MS = 4 * 60 * 1000;

/**
 * Signs in with a passkey, from a button or from the browser's suggestions on the email field. The
 * field needs `autoComplete="username webauthn"`.
 */
export const usePasskeySignIn = (available: boolean, callbackUrl?: string) => {
  const { t } = useTranslation();
  const isClient = useIsClient();
  const supported = available && isClient && browserSupportsWebAuthn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  // Safari only opens its dialog straight after a tap, so the button needs a request that is ready
  const readyRef = useRef<PasskeyRequest | null>(null);

  const askingRef = useRef(false);

  const submit = useCallback(
    async (challengeToken: string, response: AuthenticationResponseJSON) => {
      setBusy(true);
      const { redirectTo } = await postSignIn<{ redirectTo: string }>('/api/sign-in/passkey', {
        challengeToken,
        response,
        callbackUrl,
      });
      window.location.href = redirectTo;
    },
    [callbackUrl],
  );

  const fail = useCallback(
    (failure: unknown) => {
      setBusy(false);
      if (!isPasskeyCancelled(failure)) {
        setError(describeSignInError(failure, t) ?? t('errors.passkey_failed'));
      }
    },
    [t],
  );

  useEffect(() => {
    if (!supported) {
      return undefined;
    }
    let stopped = false;
    const suggest = async () => {
      const request = await postSignIn<PasskeyRequest>('/api/sign-in/passkey-options', {});
      if (stopped) {
        return;
      }
      readyRef.current = request;
      if (!(await browserSupportsWebAuthnAutofill())) {
        return;
      }
      const response = await startAuthentication({
        optionsJSON: request.options,
        useBrowserAutofill: true,
      });
      await submit(request.challengeToken, response).catch((failure: unknown) => {
        fail(failure);
        setRound((value) => value + 1);
      });
    };
    // Nobody asked for the suggestions, so it doesn't matter if they fail or are cancelled
    suggest().catch(() => undefined);
    const timer = setTimeout(() => {
      if (!askingRef.current) {
        setRound((value) => value + 1);
      }
    }, REFRESH_MS);
    return () => {
      stopped = true;
      readyRef.current = null;
      clearTimeout(timer);
      WebAuthnAbortService.cancelCeremony();
    };
  }, [supported, round, submit, fail]);

  const onUsePasskey = useCallback(async () => {
    setError(null);
    setBusy(true);
    askingRef.current = true;
    try {
      const request =
        readyRef.current ?? (await postSignIn<PasskeyRequest>('/api/sign-in/passkey-options', {}));
      readyRef.current = null;
      const response = await startAuthentication({ optionsJSON: request.options });
      await submit(request.challengeToken, response);
    } catch (failure) {
      fail(failure);
      // Starts the suggestions again, which the button stopped
      setRound((value) => value + 1);
    } finally {
      askingRef.current = false;
    }
  }, [fail, submit]);

  return { supported, busy, error, onUsePasskey };
};
