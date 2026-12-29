import { type GetServerSideProps, type NextPage } from 'next';
import { useTranslation } from 'next-i18next';
import React, { useState, useSyncExternalStore } from 'react';

import { SignInLayout } from '~/components/SignIn/SignInLayout';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { describeSignInError, postSignIn } from '~/lib/signInRequest';
import { recallTypedEmail, rememberTypedEmail } from '~/lib/typedEmail';
import { isEmailConfigured } from '~/server/signIn/config';
import { customServerSideTranslations } from '~/utils/i18n/server';

const subscribeToNothing = () => () => undefined;

const ForgotPasswordPage: NextPage = () => {
  const { t } = useTranslation();
  const [typedEmail, setEmail] = useState<string | null>(null);
  const rememberedEmail = useSyncExternalStore(subscribeToNothing, recallTypedEmail, () => '');
  const email = typedEmail ?? rememberedEmail;
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setStatus('sending');
    setError(null);
    rememberTypedEmail(email);
    try {
      await postSignIn('/api/password-reset/request', { email });
      setStatus('sent');
    } catch (failure) {
      setStatus('idle');
      setError(describeSignInError(failure, t) ?? t('errors.signin_failed'));
    }
  };

  return (
    <SignInLayout title={t('auth.forgot_password_title')}>
      {'sent' === status ? (
        <p role="status">{t('auth.reset_link_sent')}</p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <p className="text-muted-foreground text-sm">{t('auth.forgot_password_details')}</p>
          <Input
            type="email"
            name="email"
            required
            autoComplete="email"
            className="text-lg"
            placeholder={t('auth.email_placeholder')}
            aria-label={t('auth.email_placeholder')}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="bg-white hover:bg-gray-100 focus:bg-gray-100"
            disabled={'sending' === status}
          >
            {t('auth.send_reset_link')}
          </Button>
        </form>
      )}
    </SignInLayout>
  );
};

export const getServerSideProps: GetServerSideProps = async (context) =>
  isEmailConfigured()
    ? { props: await customServerSideTranslations(context.locale, ['common']) }
    : { redirect: { destination: '/auth/signin', permanent: false } };

export default ForgotPasswordPage;
