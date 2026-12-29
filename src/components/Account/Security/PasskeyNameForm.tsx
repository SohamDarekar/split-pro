import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';

interface PasskeyNameFormProps {
  initialName: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<string | null>;
}

export const PasskeyNameForm: React.FC<PasskeyNameFormProps> = ({
  initialName,
  submitLabel,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(await onSubmit(name));
    setSaving(false);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <Input
        className="text-lg"
        maxLength={50}
        required
        placeholder={t('security.passkeys.name')}
        aria-label={t('security.passkeys.name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving || '' === name.trim()}>
        {submitLabel}
      </Button>
    </form>
  );
};
