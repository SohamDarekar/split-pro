import { Undo2 } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import React from 'react';
import { toast } from 'sonner';

import { api } from '~/utils/api';

import { Button } from '../ui/button';

export const RestoreExpense: React.FC<{ expenseId: string }> = ({ expenseId }) => {
  const { t } = useTranslation();
  const apiUtils = api.useUtils();
  const restoreMutation = api.expense.restoreExpense.useMutation();

  const handleRestore = async () => {
    try {
      await restoreMutation.mutateAsync({ expenseId });
      await apiUtils.invalidate();
      toast.success(t('expense_details.restore_expense_details.restored'));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('expense_details.restore_expense_details.failed'),
      );
    }
  };

  return (
    <Button
      variant="ghost"
      onClick={() => void handleRestore()}
      disabled={restoreMutation.isPending}
    >
      <Undo2 className="mr-1 size-4" />
      {t('actions.restore')}
    </Button>
  );
};
