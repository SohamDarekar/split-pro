import { ChevronLeftIcon } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';

import { BillRemindersContent } from '~/components/Account/BillReminders/BillReminders';
import MainLayout from '~/components/Layout/MainLayout';
import { type NextPageWithUser } from '~/types';
import { withI18nStaticProps } from '~/utils/i18n/server';

// Header follows the exact pattern used by every other full-page sub-view in
// This app (src/pages/recurring.tsx, expenses/[expenseId].tsx,
// Balances/[friendId].tsx): a Link back to the known parent route wrapped
// Around a ChevronLeft, not router.back() — router.back() in this app is
// Reserved for "cancel out of an in-progress flow" (AddExpense, DeleteExpense),
// Which isn't what this is; Bill Reminders' parent is always /account.
const BillRemindersPage: NextPageWithUser = () => (
  <>
    <Head>
      <title>Bill Reminders</title>
    </Head>
    <MainLayout
      title={
        <div className="flex items-center gap-2">
          <Link href="/account">
            <ChevronLeftIcon className="mr-1 h-6 w-6" />
          </Link>
          <p className="text-[16px] font-normal">Bill Reminders</p>
        </div>
      }
    >
      <BillRemindersContent />
    </MainLayout>
  </>
);

BillRemindersPage.auth = true;

export const getStaticProps = withI18nStaticProps(['common', 'currencies']);

export default BillRemindersPage;
