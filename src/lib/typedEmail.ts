const KEY = 'sign-in-email';

/** Keeps the typed address between the sign-in pages without putting it in a URL, and so in logs. */
export const rememberTypedEmail = (email: string) => {
  try {
    sessionStorage.setItem(KEY, email);
  } catch {
    // Storage can be turned off; the address is then typed again
  }
};

/**
 * What to put in a page's email field when its scripts start: what someone or their password manager
 * already typed while the page was loading, or else the address from the previous page.
 */
export const getStartingEmail = (field: HTMLInputElement | null) =>
  field?.value || recallTypedEmail();

export const recallTypedEmail = (): string => {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
};
