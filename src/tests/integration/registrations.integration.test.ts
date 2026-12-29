import { type Account, type User } from 'next-auth';

import { env } from '~/env';
import type { authOptions as AuthOptions } from '~/server/auth';

import { db } from './database';
import { testUser } from './factories';

const { authOptions } = jest.requireActual<{ authOptions: typeof AuthOptions }>('~/server/auth');

const google = (providerAccountId: string): Account => ({
  provider: 'google',
  type: 'oauth',
  providerAccountId,
});
const email = (address: string): Account => ({
  provider: 'email',
  type: 'email',
  providerAccountId: address,
});
const signIn = (address: string, account: Account, verificationRequest = false) =>
  authOptions.callbacks!.signIn!({
    user: { id: 'from-provider', email: address } as unknown as User,
    account,
    ...(verificationRequest ? { email: { verificationRequest } } : {}),
  });
const REFUSED = 'https://split.example.test/auth/signin?error=SignupDisabled';
const NEW = 'new@example.test';

describe('Registrations', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', 'https://split.example.test');
    jest.replaceProperty(env, 'DISABLE_EMAIL_SIGNUP', false);
    jest.replaceProperty(env, 'INVITE_ONLY', false);
  });
  afterEach(() => jest.restoreAllMocks());
  const turnOff = () =>
    db.appMetadata.create({ data: { key: 'registrations_disabled', value: 'true' } });

  it('should let anyone in while registrations are on', async () => {
    expect(await signIn(NEW, google('g1'))).toBe(true);
    expect(await signIn(NEW, email(NEW), true)).toBe(true);
    expect(await signIn(NEW, email(NEW))).toBe(true);
  });

  it('should refuse a new account from every method once turned off', async () => {
    await turnOff();
    expect(await signIn(NEW, google('g1'))).toBe(REFUSED);
    expect(await signIn(NEW, email(NEW), true)).toBe(REFUSED);
    // A code requested before registrations were turned off
    expect(await signIn(NEW, email(NEW))).toBe(REFUSED);
    await expect(
      authOptions.adapter!.createUser!({ email: NEW, emailVerified: null }),
    ).rejects.toThrow('Registrations are disabled');
    expect(await db.user.count()).toBe(0);
  });

  it('should still let in existing people, by address or linked account', async () => {
    await turnOff();
    const user = await testUser();
    await db.account.create({
      data: { userId: user.id, type: 'oauth', provider: 'google', providerAccountId: 'g1' },
    });
    expect(await signIn(user.email!, email(user.email!), true)).toBe(true);
    expect(await signIn(user.email!, email(user.email!))).toBe(true);
    expect(await signIn(user.email!, google('g2'))).toBe(true);
    // Their Google address changed since
    expect(await signIn('renamed@example.test', google('g1'))).toBe(true);
  });

  it('should keep DISABLE_EMAIL_SIGNUP to email only', async () => {
    jest.replaceProperty(env, 'DISABLE_EMAIL_SIGNUP', true);
    expect(await signIn(NEW, email(NEW), true)).toBe(REFUSED);
    expect(await signIn(NEW, email(NEW))).toBe(REFUSED);
    expect(await signIn(NEW, google('g1'))).toBe(true);
  });

  it('should create nobody in invite-only mode, but let invited people in', async () => {
    jest.replaceProperty(env, 'INVITE_ONLY', true);
    const invited = await testUser();
    expect(await signIn(invited.email!, email(invited.email!))).toBe(true);
    await expect(
      authOptions.adapter!.createUser!({ email: NEW, emailVerified: null }),
    ).rejects.toThrow('Invite Only');
  });
});
