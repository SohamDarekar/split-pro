import { env } from '~/env';
import optionsEndpoint from '~/pages/api/sign-in/passkey-options';
import passkeyEndpoint from '~/pages/api/sign-in/passkey';
import { sendSecurityEmail } from '~/server/mailer';
import { deleteExpiredSignInData } from '~/server/signIn/cleanUp';
import { arePasskeysAvailable } from '~/server/signIn/config';
import { APP_ORIGIN, callApi } from '~/tests/helpers/apiRequest';
import { TestAuthenticator } from '~/tests/helpers/authenticator';

import { db } from './database';
import { testUser } from './factories';
import { securityCallerFor } from './trpc';

jest.mock('~/server/mailer', () => ({ sendSecurityEmail: jest.fn().mockResolvedValue(true) }));

type Options = Awaited<ReturnType<typeof getOptions>>;

const getOptions = async () => {
  const { body } = await callApi(optionsEndpoint, { body: {} });
  return body as unknown as {
    challengeToken: string;
    options: { challenge: string; rpId: string; userVerification: string };
  };
};
const submit = (challengeToken: string, response: object, request = {}) =>
  callApi(passkeyEndpoint, { body: { challengeToken, response }, ...request });

const withPasskey = async (name = 'iPhone') => {
  const user = await testUser();
  const caller = await securityCallerFor(user.id, { confirmed: true });
  const device = new TestAuthenticator();
  const { options, challengeToken } = await caller.getPasskeyRegistration();
  await caller.addPasskey({
    challengeToken,
    response: device.register({ challenge: options.challenge }),
    name,
  });
  await db.session.deleteMany();
  return { user, device };
};
const signInWith = async (
  device: TestAuthenticator,
  change: Partial<Parameters<TestAuthenticator['authenticate']>[0]> = {},
  options?: Options,
) => {
  const { challengeToken, options: asked } = options ?? (await getOptions());
  return submit(challengeToken, device.authenticate({ challenge: asked.challenge, ...change }));
};

beforeEach(() => {
  jest.replaceProperty(env, 'NEXTAUTH_URL', APP_ORIGIN);
  jest.replaceProperty(env, 'EMAIL_SERVER_HOST', 'smtp.example.test');
});
afterEach(() => jest.restoreAllMocks());

describe('Adding a passkey', () => {
  it('should ask for a discoverable one with user verification, and tell the person', async () => {
    const user = await testUser();
    const caller = await securityCallerFor(user.id, { confirmed: true });
    const { options, challengeToken } = await caller.getPasskeyRegistration();
    expect(options).toMatchObject({
      rp: { id: 'localhost' },
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const device = new TestAuthenticator();
    const response = device.register({ challenge: options.challenge });
    await caller.addPasskey({ challengeToken, response, name: ' iPhone ' });
    expect(sendSecurityEmail).toHaveBeenCalledWith(user.email, 'passkey_added');

    const { passkeys } = await caller.getStatus();
    expect(passkeys).toEqual([
      { id: expect.any(String), name: 'iPhone', createdAt: expect.any(Date), lastUsedAt: null },
    ]);
    // The challenge is used up, and the device offers its passkey only once
    await expect(
      caller.addPasskey({ challengeToken, response, name: 'Again' }),
    ).rejects.toMatchObject({ cause: { code: 'challenge_expired' } });
    const again = await caller.getPasskeyRegistration();
    expect(again.options.excludeCredentials).toMatchObject([
      { id: device.id.toString('base64url') },
    ]);
  });

  it('should need fresh proof of who is asking', async () => {
    const caller = await securityCallerFor((await testUser()).id);
    const refused = { cause: { code: 'confirmation_required' } };
    await expect(caller.getPasskeyRegistration()).rejects.toMatchObject(refused);
    await expect(caller.removePasskey({ id: 'x' })).rejects.toMatchObject(refused);
    await expect(caller.renamePasskey({ id: 'x', name: 'y' })).rejects.toMatchObject(refused);
  });

  it.each([
    ['another site', { origin: 'https://evil.test' }],
    ['another domain', { rpId: 'evil.test' }],
    ['no user verification', { verified: false }],
    ['another challenge', { challenge: 'bm90IHRoZSBjaGFsbGVuZ2U' }],
  ])('should refuse one made with %s', async (_, change) => {
    const caller = await securityCallerFor((await testUser()).id, { confirmed: true });
    const { options, challengeToken } = await caller.getPasskeyRegistration();
    const response = new TestAuthenticator().register({ challenge: options.challenge, ...change });
    await expect(caller.addPasskey({ challengeToken, response, name: 'x' })).rejects.toMatchObject({
      cause: { code: 'wrong_passkey' },
    });
    expect(await db.passkey.count()).toBe(0);
  });

  it('should refuse a challenge made for another person or for signing in', async () => {
    const [ann, ben] = [
      await securityCallerFor((await testUser()).id, { confirmed: true }),
      await securityCallerFor((await testUser()).id, { confirmed: true }),
    ];
    const forBen = await ben.getPasskeyRegistration();
    const signIn = await getOptions();
    for (const { options, challengeToken } of [forBen, signIn]) {
      const response = new TestAuthenticator().register({ challenge: options.challenge });
      // oxlint-disable-next-line no-await-in-loop
      await expect(ann.addPasskey({ challengeToken, response, name: 'x' })).rejects.toMatchObject({
        cause: { code: 'challenge_expired' },
      });
    }
  });
});

describe('Signing in with a passkey', () => {
  it('should create a session and record when it was used', async () => {
    const { user, device } = await withPasskey();
    const result = await signInWith(device, { counter: 1 });
    expect(result).toMatchObject({ status: 200, body: { redirectTo: expect.any(String) } });
    expect(result.cookies).toHaveLength(1);
    expect(await db.session.findFirstOrThrow({ include: { confirmation: true } })).toMatchObject({
      userId: user.id,
      confirmation: { confirmedAt: expect.any(Date) },
    });
    expect(await db.passkey.findFirstOrThrow()).toMatchObject({
      lastUsedAt: expect.any(Date),
      counter: 1n,
    });
  });

  it.each([
    ['another site', { origin: 'https://evil.test' }],
    ['another domain', { rpId: 'evil.test' }],
    ['no user verification', { verified: false }],
    ['another challenge', { challenge: 'bm90IHRoZSBjaGFsbGVuZ2U' }],
  ])('should refuse a response with %s', async (_, change) => {
    const { device } = await withPasskey();
    expect(await signInWith(device, change)).toMatchObject({
      status: 400,
      body: { error: 'wrong_passkey' },
      cookies: [],
    });
    expect(await db.session.count()).toBe(0);
  });

  it('should refuse reused, expired and swapped challenges', async () => {
    const { user, device } = await withPasskey();
    const used = await getOptions();
    expect((await signInWith(device, {}, used)).status).toBe(200);
    expect((await signInWith(device, {}, used)).body).toEqual({ error: 'challenge_expired' });

    const expired = await getOptions();
    await db.passkeyChallenge.updateMany({ data: { expires: new Date(Date.now() - 1000) } });
    expect((await signInWith(device, {}, expired)).body).toEqual({ error: 'challenge_expired' });

    const confirm = await (await securityCallerFor(user.id)).getPasskeyConfirmation();
    expect((await signInWith(device, {}, confirm as unknown as Options)).body).toEqual({
      error: 'challenge_expired',
    });
  });

  it('should refuse a copied passkey whose counter goes back', async () => {
    const { device } = await withPasskey();
    expect((await signInWith(device, { counter: 5 })).status).toBe(200);
    expect((await signInWith(device, { counter: 4 })).status).toBe(400);
  });

  it('should refuse unknown and removed passkeys, and deleted people', async () => {
    expect((await signInWith(new TestAuthenticator())).status).toBe(400);
    const { user, device } = await withPasskey();
    await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
    expect((await signInWith(device)).status).toBe(400);
    await db.user.update({ where: { id: user.id }, data: { deletedAt: null } });
    const caller = await securityCallerFor(user.id, { confirmed: true });
    await caller.removePasskey({ id: (await db.passkey.findFirstOrThrow()).id });
    expect((await signInWith(device)).status).toBe(400);
    expect(sendSecurityEmail).toHaveBeenLastCalledWith(user.email, 'passkey_removed');
  });

  it('should be unavailable where browsers do not allow it', async () => {
    const isAvailable = (url: string) => {
      jest.replaceProperty(env, 'NEXTAUTH_URL', url);
      return arePasskeysAvailable();
    };
    expect(isAvailable('https://split.example.test')).toBe(true);
    expect(isAvailable('http://localhost:3000')).toBe(true);
    expect(isAvailable('http://split.example.test')).toBe(false);
    expect(isAvailable('https://192.168.1.10')).toBe(false);
    expect(isAvailable('http://127.0.0.1:3000')).toBe(false);
    const { status, body } = await callApi(optionsEndpoint, {
      body: {},
      headers: { origin: 'http://127.0.0.1:3000' },
    });
    expect({ status, body }).toEqual({ status: 400, body: { error: 'passkeys_unavailable' } });
  });
});

describe('Managing passkeys', () => {
  it('should confirm with your own passkey only', async () => {
    const [ann, ben] = [await withPasskey(), await withPasskey()];
    const caller = await securityCallerFor(ann.user.id);
    const confirmWith = async (device: TestAuthenticator) => {
      const { options, challengeToken } = await caller.getPasskeyConfirmation();
      const response = device.authenticate({ challenge: options.challenge });
      return caller.confirmWithPasskey({ challengeToken, response });
    };
    await expect(confirmWith(ben.device)).rejects.toMatchObject({
      cause: { code: 'wrong_passkey' },
    });
    expect(await caller.getStatus()).toMatchObject({ confirmed: false });
    await confirmWith(ann.device);
    expect(await caller.getStatus()).toMatchObject({ confirmed: true });
  });

  it('should not let anyone rename or remove another person’s passkey', async () => {
    await withPasskey();
    const { id } = await db.passkey.findFirstOrThrow();
    const stranger = await securityCallerFor((await testUser()).id, { confirmed: true });
    await expect(stranger.renamePasskey({ id, name: 'Mine' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(stranger.removePasskey({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await db.passkey.findFirstOrThrow()).toMatchObject({ name: 'iPhone' });
  });

  it('should never remove the last way to sign in, even with two removals at once', async () => {
    jest.replaceProperty(env, 'EMAIL_SERVER_HOST', undefined);
    const { user } = await withPasskey();
    const caller = await securityCallerFor(user.id, { confirmed: true });
    await caller.setPassword({ password: 'correct horse battery' });
    const { id } = await db.passkey.findFirstOrThrow();
    const results = await Promise.allSettled([
      caller.removePasskey({ id }),
      caller.removePassword(),
    ]);
    expect(results.filter(({ status }) => 'fulfilled' === status)).toHaveLength(1);
    expect((await db.passkey.count()) + (await db.userPassword.count())).toBe(1);
  });
});

describe('deleteExpiredSignInData', () => {
  it('should remove only what no longer does anything', async () => {
    const [past, future] = [new Date(Date.now() - 1000), new Date(Date.now() + 60_000)];
    const user = await testUser();
    await Promise.all(
      [past, future].map(async (expires, index) => {
        const id = String(index);
        await db.loginCode.create({
          data: { identifier: id, purpose: 'sign-in', codeHash: id, expires },
        });
        await db.passwordResetToken.create({ data: { tokenHash: id, userId: user.id, expires } });
        await db.passkeyChallenge.create({
          data: { tokenHash: id, challenge: id, purpose: 'sign-in', expires },
        });
        await db.authAttempt.create({
          data: {
            key: id,
            count: 1,
            nextAllowedAt: past,
            updatedAt: new Date(Date.now() - (0 === index ? 49 : 1) * 3_600_000),
          },
        });
      }),
    );
    await deleteExpiredSignInData();
    expect(await db.loginCode.findMany()).toMatchObject([{ identifier: '1' }]);
    expect(await db.passwordResetToken.findMany()).toMatchObject([{ tokenHash: '1' }]);
    expect(await db.passkeyChallenge.findMany()).toMatchObject([{ tokenHash: '1' }]);
    expect(await db.authAttempt.findMany()).toMatchObject([{ key: '1' }]);
  });
});
