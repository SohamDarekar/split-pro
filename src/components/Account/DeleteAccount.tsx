import { signOut } from 'next-auth/react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '~/components/ui/alert-dialog';
import { Button } from '~/components/ui/button';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { api } from '~/utils/api';

export const DeleteAccount: React.FC<{ userId: number }> = ({ userId }) => {
  const { t, displayName, getCurrencyHelpersCached } = useTranslationWithUtils();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const submitting = useRef(false);
  const mutation = api.user.deleteAccount.useMutation();
  const debtsQuery = api.user.getOutstandingDebts.useQuery(undefined, {
    enabled: open,
    staleTime: 0,
  });
  const debts = debtsQuery.data;
  const checked = undefined !== debts && !debtsQuery.isFetching && !debtsQuery.isError;
  const blocked = checked && 0 < debts.length;

  const onDelete = async () => {
    if (submitting.current) {
      return;
    }
    submitting.current = true;
    setDeleting(true);
    try {
      await mutation.mutateAsync();
    } catch {
      submitting.current = false;
      setDeleting(false);
      toast.error(t('account.deletion.error'));
      // A new balance is the likeliest reason, so check again and show it
      debtsQuery.refetch().catch(console.error);
      return;
    }

    try {
      await signOut({ redirect: false });
    } finally {
      try {
        if ('caches' in window) {
          await window.caches.delete('apis');
        }
      } catch (error) {
        console.error('Failed to clear cached API responses after account deletion', error);
      } finally {
        // A full navigation also discards query caches and in-memory expense drafts.
        // The server has already revoked every session, even if cleanup fails.
        window.location.replace('/auth/signin');
      }
    }
  };

  const describe = () => {
    if (debtsQuery.isError) {
      return t('account.deletion.check_failed');
    }
    if (!checked) {
      return t('account.deletion.checking');
    }
    if (!blocked) {
      return t('account.deletion.description');
    }
    return (
      <>
        {t('account.deletion.blocked')}
        {debts.map(({ debtor, creditor, currency, amount }) => {
          const isDebtor = userId === debtor.id;
          return (
            <span key={`${debtor.id}-${creditor.id}-${currency}`} className="mt-1 block">
              {t(isDebtor ? 'account.deletion.you_owe' : 'account.deletion.owes_you', {
                name: displayName(isDebtor ? creditor : debtor),
                amount: getCurrencyHelpersCached(currency).toUIString(amount),
              })}
            </span>
          );
        })}
      </>
    );
  };

  return (
    <AlertDialog open={open} onOpenChange={(value) => !deleting && setOpen(value)}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className="text-orange-600 hover:text-orange-600/90">
          {t('account.deletion.action')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onEscapeKeyDown={(event) => deleting && event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('account.deletion.title')}</AlertDialogTitle>
          <AlertDialogDescription>{describe()}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t('actions.cancel')}</AlertDialogCancel>
          {!blocked && (
            <Button variant="destructive" disabled={deleting || !checked} onClick={onDelete}>
              {t('account.deletion.confirm')}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
