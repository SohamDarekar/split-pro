import { env } from '~/env';
import completeEndpoint from '~/pages/api/password-reset/complete';
import requestEndpoint from '~/pages/api/password-reset/request';
import passwordEndpoint from '~/pages/api/sign-in/password';
import { sendPasswordResetEmail, sendSecurityEmail } from '~/server/mailer';
import { hashPassword } from '~/server/signIn/password';
import { sendPasswordReset } from '~/server/signIn/passwordReset';
import { APP_ORIGIN, callApi } from '~/tests/helpers/apiRequest';

import { db } from './database';
import { testUser } from './factories';
import { securityCallerFor } from './trpc';

jest.mock('~/server/mailer', () => ({
  sendPasswordResetEmail: jest.fn().mockResolvedValue(true),
  sendSecurityEmail: jest.fn().mockResolvedValue(true),
}));

const PASSWORD = 'correct horse battery';
const requestLink = (email: string) => callApi(requestEndpoint, { body: { email } });
const complete = (token: string, password = PASSWORD) =>
  callApi(completeEndpoint, { body: { token, password } });
const sentUrls = () =>
  jest.mocked(sendPasswordResetEmail).mock.calls.map(([, url]) => new URL(url));
const issueToken = async (email: string) => {
  await sendPasswordReset(email);
  return new URLSearchParams(sentUrls().at(-1)!.hash.slice(1)).get('token')!;
};

describe('Password reset', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', APP_ORIGIN);
    jest.replaceProperty(env, 'EMAIL_SERVER_HOST', 'smtp.example.test');
  });
  afterEach(() => jest.restoreAllMocks());

  it('should answer the same whether or not the account exists', async () => {
    const user = await testUser();
    const [known, unknown] = [
      await requestLink(user.email!),
      await requestLink('nobody@example.test'),
    ];
    expect(known).toEqual(unknown);
    expect(known).toMatchObject({ status: 200, body: {} });
    // The email goes out after the answer
    const deadline = Date.now() + 5000;
    while (0 === sentUrls().length && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop
      await db.$queryRaw`SELECT 1`;
    }
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    const [url] = sentUrls();
    expect(url!.origin + url!.pathname + url!.search).toBe(`${APP_ORIGIN}/auth/reset-password`);
    const stored = await db.passwordResetToken.findFirstOrThrow();
    expect(url!.hash).not.toContain(stored.tokenHash);
    expect((stored.expires.getTime() - Date.now()) / 60_000).toBeCloseTo(30, 1);
  });

  it('should give someone without a password their first one, once', async () => {
    const user = await testUser();
    await Promise.all([securityCallerFor(user.id), securityCallerFor(user.id)]);
    await db.pushNotification.create({
      data: { userId: user.id, endpoint: 'phone', subscription: '{}' },
    });
    const stranger = await testUser();
    await securityCallerFor(stranger.id);
    const token = await issueToken(user.email!);

    expect((await complete(token)).status).toBe(200);
    expect(await db.session.findMany()).toMatchObject([{ userId: stranger.id }]);
    expect(await db.pushNotification.count()).toBe(0);
    expect(sendSecurityEmail).toHaveBeenCalledWith(user.email, 'password_reset');
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      emailVerified: expect.any(Date),
    });
    expect(await complete(token, 'another good password')).toMatchObject({
      status: 400,
      body: { error: 'invalid_token' },
    });
    const signIn = await callApi(passwordEndpoint, {
      body: { email: user.email, password: PASSWORD },
    });
    expect(signIn.status).toBe(200);
  });

  it('should not be used up by a password that is refused', async () => {
    const token = await issueToken((await testUser()).email!);
    expect((await complete(token, 'short')).body).toEqual({ error: 'too_short' });
    expect((await complete(token, 'password123')).body).toEqual({ error: 'too_common' });
    expect((await complete(token)).status).toBe(200);
  });

  it('should set one password when the same link is sent twice at once', async () => {
    const token = await issueToken((await testUser()).email!);
    const results = await Promise.all([complete(token), complete(token)]);
    expect(results.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 400]);
  });

  it('should reject expired and made-up links, and those of deleted accounts', async () => {
    const user = await testUser();
    const expired = await issueToken(user.email!);
    await db.passwordResetToken.updateMany({ data: { expires: new Date(Date.now() - 1000) } });
    expect((await complete(expired)).body).toEqual({ error: 'invalid_token' });
    const [row] = await db.passwordResetToken.findMany();
    expect((await complete(row!.tokenHash)).body).toEqual({ error: 'invalid_token' });

    const token = await issueToken(user.email!);
    await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
    expect((await complete(token)).body).toEqual({ error: 'invalid_token' });
    expect(await db.userPassword.count()).toBe(0);
  });

  it('should only change the account the link was sent to', async () => {
    const [ann, ben] = [await testUser(), await testUser()];
    await db.userPassword.create({
      data: { userId: ben.id, hash: await hashPassword('ben’s own one') },
    });
    await complete(await issueToken(ann.email!));
    const signIn = await callApi(passwordEndpoint, {
      body: { email: ben.email, password: PASSWORD },
    });
    expect(signIn.status).toBe(400);
  });

  it('should be unavailable without a mail server', async () => {
    jest.replaceProperty(env, 'EMAIL_SERVER_HOST', undefined);
    expect((await requestLink('ann@example.test')).body).toEqual({ error: 'email_unavailable' });
  });

  it('should limit how often it emails someone, without saying so', async () => {
    const user = await testUser();
    for (let index = 0; index < 6; index++) {
      // oxlint-disable-next-line no-await-in-loop
      expect((await requestLink(user.email!)).status).toBe(200);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);
  });
});
