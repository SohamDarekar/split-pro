/** This browser's own push subscription, if it has one. */
export const getPushSubscription = async (): Promise<PushSubscription | null> => {
  if ('undefined' === typeof navigator || !('serviceWorker' in navigator)) {
    return null;
  }
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
};
