import { useTranslation } from 'next-i18next';
import React, { useState } from 'react';

import { Input, type InputProps } from '~/components/ui/input';

/** A password field that password managers recognise, with a button to show what was typed. */
export const PasswordInput: React.FC<InputProps & { autoComplete: string }> = (props) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  return (
    <Input
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      placeholder={t('auth.password')}
      aria-label={t('auth.password')}
      {...props}
      type={visible ? 'text' : 'password'}
      className="pr-16 text-lg"
      rightIcon={
        <button
          type="button"
          className="text-muted-foreground px-1 py-2 text-sm"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? t('auth.hide') : t('auth.show')}
        </button>
      }
    />
  );
};
