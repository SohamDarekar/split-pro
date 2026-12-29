import { X } from 'lucide-react';
import { useTranslation } from 'next-i18next';
import Link from 'next/link';
import React, { useState } from 'react';

import { useIsClient } from '~/hooks/useIsClient';
import { api } from '~/utils/api';

const DISMISSED_KEY = 'security_hint_dismissed';

/** Mentions passwords and passkeys to people who have neither, until they close it. */
export const SecurityHint: React.FC = () => {
  const { t } = useTranslation();
  const isClient = useIsClient();
  const [dismissed, setDismissed] = useState(false);
  const isVisible = isClient && !dismissed && !localStorage.getItem(DISMISSED_KEY);
  const { data: status } = api.security.getStatus.useQuery(undefined, { enabled: isVisible });

  if (!isVisible || !status || status.passwordUpdatedAt || 0 < status.passkeys.length) {
    return null;
  }

  return (
    <div className="bg-muted/60 mt-6 flex items-start gap-2 rounded-xl p-3 text-sm">
      <p className="flex-1">
        {t('security.hint.text')}{' '}
        <Link href="/account/security" className="text-primary underline">
          {t('security.hint.link')}
        </Link>
      </p>
      <button
        type="button"
        aria-label={t('security.hint.dismiss')}
        className="text-muted-foreground -m-1 p-1"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, '1');
          setDismissed(true);
        }}
      >
        <X className="size-4" />
      </button>
    </div>
  );
};
