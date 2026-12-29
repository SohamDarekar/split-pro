const KEY = 'sign-in-email';

/** Keeps the typed address between the sign-in pages without putting it in a URL, and so in logs. */
export const rememberTypedEmail = (email: string) => {
  try {
    sessionStorage.setItem(KEY, email);
  } catch {
    // Storage can be turned off; the address is then typed again
  }
};

export const recallTypedEmail = (): string => {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
};
