import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import React, { useState } from 'react';
import { toast } from 'sonner';

import { ConfirmIdentity } from '~/components/Account/Security/ConfirmIdentity';
import { PasskeyNameForm } from '~/components/Account/Security/PasskeyNameForm';
import { NewPasswordForm } from '~/components/SignIn/NewPasswordForm';
import { Button } from '~/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog';
import { LoadingSpinner } from '~/components/ui/spinner';
import { useTranslationWithUtils } from '~/hooks/useTranslationWithUtils';
import { getDeviceName, isPasskeyAlreadyAdded, isPasskeyCancelled } from '~/lib/passkey';
import { getPushSubscription } from '~/lib/pushSubscription';
import { describeSecurityError, needsConfirmation } from '~/lib/securityError';
import { api } from '~/utils/api';

interface NamedPasskey {
  id: string;
  name: string;
}

/** What the open dialog is for. It first asks who they are, unless they just proved it. */
type Task =
  | { type: 'password' | 'remove-password' | 'add-passkey' }
  | { type: 'rename-passkey' | 'remove-passkey'; passkey: NamedPasskey };

const Section: React.FC<React.PropsWithChildren<{ title: string; details: string }>> = ({
  title,
  details,
  children,
}) => (
  <section className="flex flex-col gap-3">
    <div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-muted-foreground text-sm">{details}</p>
    </div>
    {children}
  </section>
);

export const SecuritySettings: React.FC<{ email: string }> = ({ email }) => {
  const { t, toUIDate } = useTranslationWithUtils();
  const statusQuery = api.security.getStatus.useQuery(undefined, { staleTime: 0 });
  const status = statusQuery.data;
  const [task, setTask] = useState<Task | null>(null);

  const setPassword = api.security.setPassword.useMutation();
  const removePassword = api.security.removePassword.useMutation();
  const getPasskeyRegistration = api.security.getPasskeyRegistration.useMutation();
  const addPasskey = api.security.addPasskey.useMutation();
  const renamePasskey = api.security.renamePasskey.useMutation();
  const removePasskey = api.security.removePasskey.useMutation();
  const signOutElsewhere = api.security.signOutElsewhere.useMutation();

  if (!status) {
    return statusQuery.isError ? (
      <p role="alert">{t('errors.something_went_wrong')}</p>
    ) : (
      <LoadingSpinner className="text-primary mx-auto" />
    );
  }

  /** Runs the change. Returns what to tell the person if it fails, and closes the dialog if not. */
  const run = async (action: () => Promise<unknown>, done: string): Promise<string | null> => {
    try {
      await action();
    } catch (error) {
      if (needsConfirmation(error)) {
        // More than 10 minutes passed, so the dialog asks again
        await statusQuery.refetch();
        return null;
      }
      if (isPasskeyCancelled(error)) {
        return null;
      }
      return isPasskeyAlreadyAdded(error)
        ? t('security.errors.passkey_exists')
        : describeSecurityError(error, t);
    }
    setTask(null);
    toast.success(done);
    await statusQuery.refetch();
    return null;
  };

  const getPushEndpoint = async () => (await getPushSubscription().catch(() => null))?.endpoint;

  const onSavePassword = (password: string) =>
    run(
      async () => setPassword.mutateAsync({ password, pushEndpoint: await getPushEndpoint() }),
      t('security.password.saved'),
    );

  const onAddPasskey = (name: string) =>
    run(async () => {
      const { options, challengeToken } = await getPasskeyRegistration.mutateAsync();
      const response = await startRegistration({ optionsJSON: options });
      await addPasskey.mutateAsync({ challengeToken, response: { ...response }, name });
    }, t('security.passkeys.added_message'));

  const onRemove = async () => {
    const error = await ('remove-passkey' === task?.type
      ? run(
          () => removePasskey.mutateAsync({ id: task.passkey.id }),
          t('security.passkeys.removed_message'),
        )
      : run(() => removePassword.mutateAsync(), t('security.password.removed')));
    if (error) {
      toast.error(error, { duration: 5000 });
    }
  };

  const onSignOutElsewhere = async () => {
    const error = await run(
      async () => signOutElsewhere.mutateAsync({ pushEndpoint: await getPushEndpoint() }),
      t('security.sessions.done'),
    );
    if (error) {
      toast.error(error);
    }
  };

  const hasPassword = null !== status.passwordUpdatedAt;
  const canAddPasskey = status.passkeysAvailable && browserSupportsWebAuthn();
  const formatDate = (date: Date) => toUIDate(date, { year: true });

  const renderTask = (current: Task) => {
    switch (current.type) {
      case 'password':
        return (
          <>
            <DialogHeader>
              <DialogTitle>
                {t(hasPassword ? 'security.password.change_title' : 'security.password.set_title')}
              </DialogTitle>
              <DialogDescription>
                {t(hasPassword ? 'security.password.change_details' : 'security.password.details')}
              </DialogDescription>
            </DialogHeader>
            <NewPasswordForm email={email} onSave={onSavePassword} />
          </>
        );
      case 'add-passkey':
        return (
          <>
            <DialogHeader>
              <DialogTitle>{t('security.passkeys.add')}</DialogTitle>
              <DialogDescription>{t('security.passkeys.add_details')}</DialogDescription>
            </DialogHeader>
            <PasskeyNameForm
              initialName={getDeviceName(navigator.userAgent)}
              submitLabel={t('security.passkeys.continue')}
              onSubmit={onAddPasskey}
            />
          </>
        );
      case 'rename-passkey':
        return (
          <>
            <DialogHeader>
              <DialogTitle>{t('security.passkeys.rename_title')}</DialogTitle>
              <DialogDescription>{t('security.passkeys.rename_details')}</DialogDescription>
            </DialogHeader>
            <PasskeyNameForm
              initialName={current.passkey.name}
              submitLabel={t('actions.save')}
              onSubmit={(name) =>
                run(
                  () => renamePasskey.mutateAsync({ id: current.passkey.id, name }),
                  t('security.passkeys.renamed_message'),
                )
              }
            />
          </>
        );
      default:
        return (
          <>
            <DialogHeader>
              <DialogTitle>
                {'remove-passkey' === current.type
                  ? t('security.passkeys.remove_title', { name: current.passkey.name })
                  : t('security.password.remove_title')}
              </DialogTitle>
              <DialogDescription>
                {t(
                  'remove-passkey' === current.type
                    ? 'security.passkeys.remove_details'
                    : 'security.password.remove_details',
                )}
              </DialogDescription>
            </DialogHeader>
            <Button
              variant="destructive"
              disabled={removePassword.isPending || removePasskey.isPending}
              onClick={onRemove}
            >
              {t('security.remove')}
            </Button>
          </>
        );
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <Section title={t('auth.password')} details={t('security.password.details')}>
        <div className="flex flex-wrap items-center gap-2">
          {status.passwordUpdatedAt && (
            <span className="mr-auto text-sm">
              {t('security.password.set_on', { date: formatDate(status.passwordUpdatedAt) })}
            </span>
          )}
          <Button variant="secondary" size="sm" onClick={() => setTask({ type: 'password' })}>
            {t(hasPassword ? 'security.password.change' : 'security.password.set')}
          </Button>
          {hasPassword && (
            <Button
              variant="ghost"
              size="sm"
              className="text-red-500"
              onClick={() => setTask({ type: 'remove-password' })}
            >
              {t('security.remove')}
            </Button>
          )}
        </div>
      </Section>

      {(status.passkeysAvailable || 0 < status.passkeys.length) && (
        <Section title={t('security.passkeys.title')} details={t('security.passkeys.details')}>
          {0 < status.passkeys.length && (
            <ul className="divide-y">
              {status.passkeys.map((passkey) => (
                <li key={passkey.id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="mr-auto min-w-0">
                    <p className="truncate font-medium">{passkey.name}</p>
                    <p className="text-muted-foreground text-sm">
                      {t('security.passkeys.added', { date: formatDate(passkey.createdAt) })}
                      {' · '}
                      {passkey.lastUsedAt
                        ? t('security.passkeys.last_used', {
                            date: formatDate(passkey.lastUsedAt),
                          })
                        : t('security.passkeys.never_used')}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('security.passkeys.rename_named', { name: passkey.name })}
                    onClick={() => setTask({ type: 'rename-passkey', passkey })}
                  >
                    {t('security.passkeys.rename')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-red-500"
                    aria-label={t('security.passkeys.remove_named', { name: passkey.name })}
                    onClick={() => setTask({ type: 'remove-passkey', passkey })}
                  >
                    {t('security.remove')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {canAddPasskey ? (
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={() => setTask({ type: 'add-passkey' })}
            >
              {t('security.passkeys.add')}
            </Button>
          ) : (
            <p className="text-muted-foreground text-sm">{t('security.passkeys.unsupported')}</p>
          )}
        </Section>
      )}

      <Section
        title={t('security.sessions.title')}
        details={t('security.sessions.details', { count: status.otherSessions })}
      >
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={0 === status.otherSessions || signOutElsewhere.isPending}
          onClick={onSignOutElsewhere}
        >
          {t('security.sessions.sign_out')}
        </Button>
      </Section>

      <Dialog open={null !== task} onOpenChange={(open) => !open && setTask(null)}>
        <DialogContent>
          {task && !status.confirmed && (
            <ConfirmIdentity
              email={email}
              canEmailCode={status.canEmailCode}
              hasPassword={hasPassword}
              hasPasskey={status.passkeysAvailable && 0 < status.passkeys.length}
              onConfirmed={() => statusQuery.refetch()}
            />
          )}
          {task && status.confirmed && renderTask(task)}
        </DialogContent>
      </Dialog>
    </div>
  );
};
