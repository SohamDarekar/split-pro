import { env } from '~/env';

export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

/** The app's public address. Always from the configuration, never from request headers. */
export const getAppUrl = () => new URL(env.NEXTAUTH_URL);

/** Emailed codes and reset links need a mail server. */
export const isEmailConfigured = () => Boolean(env.EMAIL_SERVER_HOST);
