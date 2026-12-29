import { env } from '~/env';
import { getProviders } from '~/server/auth';
import { getProviderIds } from '~/server/signIn/config';

jest.mock('~/server/db', () => ({ db: {} }));

describe('getProviderIds', () => {
  afterEach(() => jest.restoreAllMocks());

  // A provider missing here would make the app think someone has another way to sign in, or none
  it('should match the providers NextAuth offers', () => {
    const settings = {
      GOOGLE_CLIENT_ID: 'x',
      GOOGLE_CLIENT_SECRET: 'x',
      AUTHENTIK_ID: 'x',
      AUTHENTIK_SECRET: 'x',
      AUTHENTIK_ISSUER: 'https://a.example.test',
      KEYCLOAK_ID: 'x',
      KEYCLOAK_SECRET: 'x',
      KEYCLOAK_ISSUER: 'https://k.example.test',
      OIDC_NAME: 'My Login',
      OIDC_CLIENT_ID: 'x',
      OIDC_CLIENT_SECRET: 'x',
      OIDC_WELL_KNOWN_URL: 'https://o.example.test',
    } as const;
    Object.entries(settings).forEach(([name, value]) =>
      jest.replaceProperty(env, name as keyof typeof settings, value),
    );
    const offered = getProviders()
      .map((provider) => (provider as { options?: { id?: string } }).options?.id ?? provider.id)
      .filter((id) => 'email' !== id);
    expect(getProviderIds().toSorted()).toEqual(offered.toSorted());
    expect(offered).toHaveLength(4);
  });
});
