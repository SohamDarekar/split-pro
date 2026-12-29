import { type GetServerSideProps, type NextPage } from 'next';
import Link from 'next/link';
import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { NewPasswordForm } from '~/components/SignIn/NewPasswordForm';
import { SignInLayout } from '~/components/SignIn/SignInLayout';
import { SignInRequestError, describeSignInError, postSignIn } from '~/lib/signInRequest';
import { customServerSideTranslations } from '~/utils/i18n/server';

const PASSWORD_PROBLEMS = ['too_short', 'too_long', 'too_common'];

/** Opening this page changes nothing, because some mail apps open links by themselves. */
const ResetPasswordPage: NextPage = () => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'open' | 'done' | 'invalid'>('open');

  const onSave = async (password: string) => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    try {
      await postSignIn('/api/password-reset/complete', { token: token ?? '', password });
      setStatus('done');
      return null;
    } catch (error) {
      const code = error instanceof SignInRequestError ? error.code : '';
      if (PASSWORD_PROBLEMS.includes(code)) {
        return t(`errors.password_${code}`);
      }
      if (['invalid_token', 'invalid_input'].includes(code)) {
        setStatus('invalid');
        return null;
      }
      return describeSignInError(error, t) ?? t('errors.signin_failed');
    }
  };

  return (
    <SignInLayout title={t('auth.reset_title')}>
      {'open' === status && <NewPasswordForm onSave={onSave} />}
      {'done' === status && <p role="status">{t('auth.reset_done')}</p>}
      {'invalid' === status && (
        <>
          <p role="alert">{t('errors.reset_link_invalid')}</p>
          <Link href="/auth/forgot-password" className="text-primary underline">
            {t('auth.send_reset_link')}
          </Link>
        </>
      )}
    </SignInLayout>
  );
};

export const getServerSideProps: GetServerSideProps = async (context) => ({
  props: await customServerSideTranslations(context.locale, ['common']),
});

export default ResetPasswordPage;
