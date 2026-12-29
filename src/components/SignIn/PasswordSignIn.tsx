import Link from 'next/link';
import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { PasswordInput } from '~/components/SignIn/PasswordInput';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { describeSignInError, postSignIn } from '~/lib/signInRequest';
import { rememberTypedEmail } from '~/lib/typedEmail';

interface PasswordSignInProps {
  email: string;
  onEmailChange: (email: string) => void;
  callbackUrl?: string;
  canResetPassword: boolean;
}

export const PasswordSignIn: React.FC<PasswordSignInProps> = ({
  email,
  onEmailChange,
  callbackUrl,
  canResetPassword,
}) => {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { redirectTo } = await postSignIn<{ redirectTo: string }>('/api/sign-in/password', {
        email,
        password,
        callbackUrl,
      });
      window.location.href = redirectTo;
    } catch (failure) {
      setSubmitting(false);
      setError(describeSignInError(failure, t) ?? t('errors.wrong_password'));
    }
  };

  return (
    <form onSubmit={onSubmit} className="mt-6 flex w-[300px] flex-col gap-4">
      <Input
        type="email"
        name="email"
        required
        autoComplete="username webauthn"
        className="text-lg"
        placeholder={t('auth.email_placeholder')}
        aria-label={t('auth.email_placeholder')}
        value={email}
        onChange={(event) => onEmailChange(event.target.value)}
      />
      <PasswordInput
        name="password"
        required
        autoFocus={'' !== email}
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <Button
        type="submit"
        className="mt-2 w-full bg-white hover:bg-gray-100 focus:bg-gray-100"
        disabled={submitting}
      >
        {submitting ? t('auth.signing_in') : t('auth.log_in')}
      </Button>
      {canResetPassword && (
        <Link
          href="/auth/forgot-password"
          onClick={() => rememberTypedEmail(email)}
          className="text-muted-foreground self-center py-1 text-sm underline"
        >
          {t('auth.forgot_password')}
        </Link>
      )}
    </form>
  );
};
