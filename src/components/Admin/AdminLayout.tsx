import { ChevronLeftIcon } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import React from 'react';

import MainLayout from '~/components/Layout/MainLayout';
import { SimpleConfirmationDialog } from '~/components/SimpleConfirmationDialog';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { cn } from '~/lib/utils';

export const AdminLayout: React.FC<{
  title: string;
  backHref?: string;
  children: React.ReactNode;
}> = ({ title, backHref, children }) => (
  <>
    <Head>
      <title>{`${title} · Admin`}</title>
    </Head>
    <MainLayout
      title={
        <div className="flex items-center gap-2">
          <Link href={backHref ?? '/account'} aria-label="Back">
            <ChevronLeftIcon className="mr-1 h-6 w-6" />
          </Link>
          <p className="text-[16px] font-normal">{title}</p>
        </div>
      }
    >
      <div className="flex flex-col gap-6 pb-8">{children}</div>
    </MainLayout>
  </>
);

export const AdminSection: React.FC<{
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, action, children }) => (
  <section className="flex flex-col gap-2">
    <div className="flex items-center justify-between">
      <h2 className="text-muted-foreground text-sm font-medium">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

/** Bordered list; children should be AdminRow elements. */
export const AdminList: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="divide-border border-border divide-y rounded-xl border">{children}</div>
);

export const AdminRow: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div className={cn('flex items-center justify-between gap-4 px-4 py-3', className)}>
    {children}
  </div>
);

export const AdminTextButton: React.FC<
  React.ComponentProps<typeof Button> & { tone?: 'default' | 'danger' }
> = ({ tone = 'default', className, ...props }) => (
  <Button
    type="button"
    size="sm"
    variant="secondary"
    className={cn('danger' === tone && 'text-red-500', className)}
    {...props}
  />
);

/** Asks for confirmation before a destructive action. */
export const ConfirmAction: React.FC<{
  label: string;
  title: string;
  description: React.ReactNode;
  disabled?: boolean;
  /** Hides the confirm button when the action is not possible; explain why in the description. */
  blocked?: boolean;
  onOpenChange?: (open: boolean) => void;
  onConfirm: () => void;
}> = ({ label, title, description, disabled = false, blocked, onOpenChange, onConfirm }) => {
  const [open, setOpen] = React.useState(false);
  const handleOpenChange = (value: boolean) => {
    setOpen(value);
    onOpenChange?.(value);
  };

  return (
    <SimpleConfirmationDialog
      title={title}
      description={description}
      hasPermission={!blocked}
      loading={disabled}
      variant="destructive"
      open={open}
      onOpenChange={handleOpenChange}
      onConfirm={onConfirm}
    >
      <AdminTextButton tone="danger" disabled={disabled}>
        {label}
      </AdminTextButton>
    </SimpleConfirmationDialog>
  );
};

export const AdminSearch: React.FC<{
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}> = ({ value, placeholder, onChange }) => (
  <Input
    placeholder={placeholder}
    aria-label={placeholder}
    value={value}
    onChange={(e) => onChange(e.target.value)}
  />
);

export const AdminPagination: React.FC<{
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}> = ({ page, pageSize, total, onPageChange }) => {
  if (total <= pageSize) {
    return null;
  }

  return (
    <div className="text-muted-foreground flex items-center justify-between text-sm">
      <span>
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <span className="flex gap-4">
        <AdminTextButton disabled={1 === page} onClick={() => onPageChange(page - 1)}>
          Previous
        </AdminTextButton>
        <AdminTextButton disabled={page * pageSize >= total} onClick={() => onPageChange(page + 1)}>
          Next
        </AdminTextButton>
      </span>
    </div>
  );
};

export const AdminEmpty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-muted-foreground py-6 text-center text-sm">{children}</p>
);
