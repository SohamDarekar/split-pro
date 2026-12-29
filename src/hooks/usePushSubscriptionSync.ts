import { useEffect } from 'react';

import { getPushSubscription } from '~/lib/pushSubscription';
import { api } from '~/utils/api';

/**
 * Signing out everywhere else also stops push notifications to those devices. This starts them again
 * once someone signs back in on a device that still has them turned on.
 */
export const usePushSubscriptionSync = (enabled: boolean) => {
  const { mutate } = api.user.updatePushNotification.useMutation();

  useEffect(() => {
    if (!enabled) {
      return;
    }
    getPushSubscription()
      .then((subscription) => {
        if (subscription) {
          mutate({ subscription: JSON.stringify(subscription) });
        }
      })
      .catch(console.error);
  }, [enabled, mutate]);
};
