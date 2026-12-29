import { isIP } from 'node:net';

import { env } from '~/env';

export const SESSION_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

/** The app's public address. Always from the configuration, never from request headers. */
export const getAppUrl = () => new URL(env.NEXTAUTH_URL);

/** Where people go after signing in, unless they were on their way somewhere else. */
export const getHomePath = () =>
  '/home' === env.DEFAULT_HOMEPAGE ? '/balances' : env.DEFAULT_HOMEPAGE;

/** The ids of the outside providers that are set up, as stored in `Account.provider`. */
export const getProviderIds = () => [
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? ['google'] : []),
  ...(env.AUTHENTIK_ID && env.AUTHENTIK_SECRET && env.AUTHENTIK_ISSUER ? ['authentik'] : []),
  ...(env.KEYCLOAK_ID && env.KEYCLOAK_SECRET && env.KEYCLOAK_ISSUER ? ['keycloak'] : []),
  ...(env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET && env.OIDC_WELL_KNOWN_URL
    ? [env.OIDC_NAME?.toLowerCase() ?? 'oidc']
    : []),
];

/**
 * Browsers only allow passkeys on https or localhost, and never on a bare IP address. They belong to
 * the domain, so they stop working if the app's address changes.
 */
export const arePasskeysAvailable = () => {
  const { protocol, hostname } = getAppUrl();
  return (
    'localhost' === hostname || ('https:' === protocol && !isIP(hostname.replace(/^\[|\]$/g, '')))
  );
};

/** Emailed codes and reset links need a mail server. */
export const isEmailConfigured = () => Boolean(env.EMAIL_SERVER_HOST);
