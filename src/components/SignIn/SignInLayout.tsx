import Head from 'next/head';
import Link from 'next/link';
import { useTranslation } from 'next-i18next';
import React from 'react';

/** The frame of the smaller pages around signing in. */
export const SignInLayout: React.FC<React.PropsWithChildren<{ title: string }>> = ({
  title,
  children,
}) => {
  const { t } = useTranslation();

  return (
    <>
      <Head>
        <title>{title}</title>
      </Head>
      <main className="flex h-full flex-col justify-center lg:justify-normal">
        <div className="mx-auto flex w-[300px] flex-col gap-4 lg:mt-20">
          <p className="text-primary mb-5 text-center text-3xl">{t('meta.application_name')}</p>
          <h1 className="text-xl font-semibold">{title}</h1>
          {children}
          <Link
            href="/auth/signin"
            className="text-muted-foreground mt-2 self-center py-1 text-sm underline"
          >
            {t('auth.back_to_sign_in')}
          </Link>
        </div>
      </main>
    </>
  );
};
