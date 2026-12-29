import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { CodeInput } from '~/components/SignIn/CodeInput';
import { PasswordInput } from '~/components/SignIn/PasswordInput';
import { Button } from '~/components/ui/button';
import { DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { LOGIN_CODE_LENGTH } from '~/lib/loginCode';
import { isPasskeyCancelled } from '~/lib/passkey';
import { describeSecurityError } from '~/lib/securityError';
import { api } from '~/utils/api';

interface ConfirmIdentityProps {
  email: string;
  canEmailCode: boolean;
  hasPassword: boolean;
  hasPasskey: boolean;
  onConfirmed: () => Promise<unknown>;
}

/** Asks for proof that it's them, as a session can last a year on a phone someone else picks up. */
export const ConfirmIdentity: React.FC<ConfirmIdentityProps> = ({
  email,
  canEmailCode,
  hasPassword,
  hasPasskey,
  onConfirmed,
}) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<'choose' | 'code' | 'password'>('choose');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sendCode = api.security.sendConfirmationCode.useMutation();
  const confirmWithCode = api.security.confirmWithCode.useMutation();
  const confirmWithPassword = api.security.confirmWithPassword.useMutation();
  const getPasskeyConfirmation = api.security.getPasskeyConfirmation.useMutation();
  const confirmWithPasskey = api.security.confirmWithPasskey.useMutation();

  const attempt = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      if (!isPasskeyCancelled(failure)) {
        setError(describeSecurityError(failure, t));
      }
      setSecret('');
    }
    setBusy(false);
  };

  const onSendCode = () =>
    attempt(async () => {
      await sendCode.mutateAsync();
      setStep('code');
    });

  const onUsePasskey = () =>
    attempt(async () => {
      const { options, challengeToken } = await getPasskeyConfirmation.mutateAsync();
      const response = await startAuthentication({ optionsJSON: options });
      await confirmWithPasskey.mutateAsync({ challengeToken, response: { ...response } });
      await onConfirmed();
    });

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      await ('code' === step
        ? confirmWithCode.mutateAsync({ code: secret })
        : confirmWithPassword.mutateAsync({ password: secret }));
      await onConfirmed();
    });
  };

  const canUsePasskey = hasPasskey && browserSupportsWebAuthn();
  const hasMethod = canEmailCode || hasPassword || canUsePasskey;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('security.confirm.title')}</DialogTitle>
        <DialogDescription>
          {'code' === step
            ? t('security.confirm.code_sent', { email })
            : t(hasMethod ? 'security.confirm.details' : 'security.confirm.unavailable')}
        </DialogDescription>
      </DialogHeader>
      {'choose' === step ? (
        <div className="flex flex-col gap-3">
          {canEmailCode && (
            <Button variant="secondary" disabled={busy} onClick={onSendCode}>
              {t('security.confirm.email_code')}
            </Button>
          )}
          {hasPassword && (
            <Button variant="secondary" disabled={busy} onClick={() => setStep('password')}>
              {t('security.confirm.use_password')}
            </Button>
          )}
          {canUsePasskey && (
            <Button variant="secondary" disabled={busy} onClick={onUsePasskey}>
              {t('auth.use_passkey')}
            </Button>
          )}
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {'code' === step ? (
            <CodeInput
              aria-label={t('security.confirm.code')}
              value={secret}
              onChange={setSecret}
            />
          ) : (
            <PasswordInput
              name="current-password"
              autoFocus
              autoComplete="current-password"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
          )}
          <Button
            type="submit"
            disabled={
              busy || ('code' === step ? LOGIN_CODE_LENGTH !== secret.length : '' === secret)
            }
          >
            {t('actions.confirm')}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setStep('choose');
              setSecret('');
              setError(null);
            }}
          >
            {t('security.confirm.another_way')}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </>
  );
};
