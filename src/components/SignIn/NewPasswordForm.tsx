import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { PasswordInput } from '~/components/SignIn/PasswordInput';
import { Button } from '~/components/ui/button';
import { getPasswordLengthProblem } from '~/lib/passwordRules';

interface NewPasswordFormProps {
  /** Lets password managers save the password under the right account. */
  email?: string | null;
  /** Saves it. Returns what to tell the person if that fails. */
  onSave: (password: string) => Promise<string | null>;
}

export const NewPasswordForm: React.FC<NewPasswordFormProps> = ({ email, onSave }) => {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const problem = getPasswordLengthProblem(password);
    if (problem) {
      setError(t(`errors.password_${problem}`));
      return;
    }
    setSaving(true);
    setError(await onSave(password));
    setSaving(false);
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {email && (
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
      )}
      <PasswordInput
        name="new-password"
        autoFocus
        autoComplete="new-password"
        placeholder={t('auth.new_password')}
        aria-label={t('auth.new_password')}
        aria-describedby="new-password-hint"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <p id="new-password-hint" className="text-muted-foreground text-sm">
        {t('auth.new_password_hint')}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving}>
        {t('auth.save_password')}
      </Button>
    </form>
  );
};
