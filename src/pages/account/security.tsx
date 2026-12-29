import { ChevronLeftIcon } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import Head from 'next/head';
import Link from 'next/link';

import { SecuritySettings } from '~/components/Account/Security/SecuritySettings';
import MainLayout from '~/components/Layout/MainLayout';
import { type NextPageWithUser } from '~/types';
import { withI18nStaticProps } from '~/utils/i18n/server';

const SecurityPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslation();

  return (
    <>
      <Head>
        <title>{t('security.title')}</title>
      </Head>
      <MainLayout
        title={
          <div className="flex items-center gap-2">
            <Link href="/account" aria-label={t('actions.back')}>
              <ChevronLeftIcon className="mr-1 h-6 w-6" />
            </Link>
            <p className="text-[16px] font-normal">{t('security.title')}</p>
          </div>
        }
      >
        <SecuritySettings email={user.email ?? ''} />
      </MainLayout>
    </>
  );
};

SecurityPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common']);

export default SecurityPage;
