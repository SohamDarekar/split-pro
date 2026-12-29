import { env } from '~/env';
import passwordEndpoint from '~/pages/api/sign-in/password';
import { sendConfirmationEmail, sendSecurityEmail } from '~/server/mailer';
import { issueLoginCode } from '~/server/signIn/loginCode';
import { DUMMY_HASH, getPasswordProblem, hashPassword } from '~/server/signIn/password';
import { APP_ORIGIN, callApi } from '~/tests/helpers/apiRequest';

import { db } from './database';
import { testUser } from './factories';
import { securityCallerFor } from './trpc';

jest.mock('~/server/mailer', () => ({
  sendConfirmationEmail: jest.fn().mockResolvedValue(true),
  sendSecurityEmail: jest.fn().mockResolvedValue(true),
}));

const PASSWORD = 'correct horse battery';
const logIn = (email: string, password: string, request = {}) =>
  callApi(passwordEndpoint, { body: { email, password }, ...request });
const withPassword = async (password = PASSWORD) => {
  const user = await testUser();
  await db.userPassword.create({
    data: { userId: user.id, hash: await hashPassword(password) },
  });
  return user as typeof user & { email: string };
};
const pushDevice = (userId: number, endpoint: string) =>
  db.pushNotification.create({ data: { userId, endpoint, subscription: '{}' } });

beforeEach(() => {
  jest.replaceProperty(env, 'NEXTAUTH_URL', APP_ORIGIN);
  jest.replaceProperty(env, 'EMAIL_SERVER_HOST', 'smtp.example.test');
});
afterEach(() => jest.restoreAllMocks());

describe('Signing in with a password', () => {
  it('should create a session that also counts as confirmed', async () => {
    const user = await withPassword();
    const result = await logIn(` ${user.email.toUpperCase()}`, PASSWORD);
    expect(result).toMatchObject({ status: 200, body: { redirectTo: expect.any(String) } });
    expect(result.cookies).toHaveLength(1);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(await db.session.findFirstOrThrow({ include: { confirmation: true } })).toMatchObject({
      userId: user.id,
      confirmation: { confirmedAt: expect.any(Date) },
    });
  });

  it('should answer the same for every reason it fails', async () => {
    const user = await withPassword();
    const without = await testUser();
    const results = [
      await logIn(user.email, 'wrong password'),
      await logIn(without.email!, PASSWORD),
      await logIn('nobody@example.test', PASSWORD),
    ];
    results.forEach((result) => {
      expect(result).toEqual(results[0]);
      expect(result).toMatchObject({ status: 400, body: { error: 'wrong_password' }, cookies: [] });
    });
    expect(await db.session.count()).toBe(0);
  });

  it('should do the same work with and without a password', () => {
    // Same algorithm and costs, or the timing would differ
    expect(DUMMY_HASH).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    return expect(hashPassword(PASSWORD)).resolves.toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('should refuse deleted accounts and other sites', async () => {
    const user = await withPassword();
    expect(
      (await logIn(user.email, PASSWORD, { headers: { origin: 'https://evil.test' } })).status,
    ).toBe(403);
    await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
    expect((await logIn(user.email, PASSWORD)).status).toBe(400);
    expect(await db.session.count()).toBe(0);
  });

  it('should slow down guessing, even with the right password, but nothing else', async () => {
    const user = await withPassword();
    const existing = await securityCallerFor(user.id);
    for (let index = 0; index < 5; index++) {
      // Different addresses each time, so this is the limit per account
      // oxlint-disable-next-line no-await-in-loop
      await logIn(user.email, 'wrong password', { ip: `203.0.113.${index}` });
    }
    const blocked = await logIn(user.email, PASSWORD, { ip: '203.0.113.99' });
    expect(blocked).toMatchObject({ status: 429, body: { error: 'too_many_attempts' } });
    expect(blocked.headers['retry-after']).toBeGreaterThan(0);
    // The existing session and the other ways to prove who they are still work
    await existing.confirmWithCode({ code: await issueLoginCode(user.email, 'confirm') });
    expect(await existing.getStatus()).toMatchObject({ confirmed: true });
  });

  it('should limit unknown addresses the same way, which would otherwise reveal them', async () => {
    const statuses = [];
    for (let index = 0; index < 6; index++) {
      // oxlint-disable-next-line no-await-in-loop
      statuses.push((await logIn('nobody@example.test', PASSWORD)).status);
    }
    expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
  });

  it('should accept the same password typed on a device that encodes it differently', async () => {
    const user = await withPassword('crème brûlée'.normalize('NFC'));
    expect((await logIn(user.email, 'crème brûlée'.normalize('NFD'))).status).toBe(200);
  });
});

describe('Password rules', () => {
  it.each([
    ['short', 'too_short'],
    ['x'.repeat(129), 'too_long'],
    ['Password123', 'too_common'],
    ['1234567890', 'too_common'],
    ['abcdefghijkl', 'too_common'],
    ['aaaaaaaaaaaa', 'too_common'],
    ['xyzxyzxyzxyz', 'too_common'],
    ['ann.smith@example.test', 'too_common'],
    ['ann.smith1x', null],
    ['correct horse battery', null],
    ['nosymbolshere', null],
    ['🦆🦆🐝🐝🦊🦊🐻🐼🐨🐯', null],
    [`a1${'b2'.repeat(3)}${'x7q'.repeat(40)}`, null],
  ])('should judge %s as %s', (password, problem) => {
    expect(getPasswordProblem(password, 'ann.smith@example.test')).toBe(problem);
  });
});

describe('Changing sign-in methods', () => {
  it('should need fresh proof, which lasts 10 minutes and only counts in this session', async () => {
    const user = await testUser();
    const [here, elsewhere] = [await securityCallerFor(user.id), await securityCallerFor(user.id)];
    const refused = { cause: { code: 'confirmation_required' } };
    await expect(here.setPassword({ password: PASSWORD })).rejects.toMatchObject(refused);
    await expect(here.removePassword()).rejects.toMatchObject(refused);

    await here.sendConfirmationCode();
    const [address, code] = jest.mocked(sendConfirmationEmail).mock.calls[0]!;
    expect(address).toBe(user.email);
    await here.confirmWithCode({ code });
    await expect(elsewhere.setPassword({ password: PASSWORD })).rejects.toMatchObject(refused);
    await here.setPassword({ password: PASSWORD });

    await db.sessionConfirmation.updateMany({
      data: { confirmedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await expect(here.removePassword()).rejects.toMatchObject(refused);
  });

  it('should not accept a sign-in code, another person’s code or a wrong password', async () => {
    const [user, other] = [await withPassword(), await testUser()];
    const caller = await securityCallerFor(user.id);
    const codes = [
      await issueLoginCode(user.email, 'sign-in'),
      await issueLoginCode(other.email!, 'confirm'),
    ];
    for (const code of codes) {
      // oxlint-disable-next-line no-await-in-loop
      await expect(caller.confirmWithCode({ code })).rejects.toMatchObject({
        cause: { code: 'wrong_code' },
      });
    }
    await expect(caller.confirmWithPassword({ password: 'wrong' })).rejects.toMatchObject({
      cause: { code: 'wrong_password' },
    });
    expect(await db.sessionConfirmation.count()).toBe(0);
    await caller.confirmWithPassword({ password: PASSWORD });
    expect(await caller.getStatus()).toMatchObject({ confirmed: true });
  });

  it('should slow down guessing in a borrowed session', async () => {
    const caller = await securityCallerFor((await withPassword()).id);
    for (let index = 0; index < 5; index++) {
      // oxlint-disable-next-line no-await-in-loop
      await caller.confirmWithPassword({ password: 'wrong' }).catch(() => null);
    }
    await expect(caller.confirmWithPassword({ password: PASSWORD })).rejects.toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      cause: { code: 'too_many_attempts' },
    });
  });

  it('should refuse other sites and missing sessions', async () => {
    const user = await testUser();
    const foreign = await securityCallerFor(user.id, { confirmed: true, sameOrigin: false });
    await expect(foreign.setPassword({ password: PASSWORD })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(foreign.signOutElsewhere({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await db.session.deleteMany();
    await expect(foreign.getStatus()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('should keep other sessions when a password is added, and end them when it changes', async () => {
    const user = await testUser();
    const here = await securityCallerFor(user.id, { confirmed: true });
    const { id } = await db.session.findFirstOrThrow();
    await securityCallerFor(user.id);
    const stranger = await securityCallerFor((await testUser()).id);
    await Promise.all(['here', 'phone'].map((endpoint) => pushDevice(user.id, endpoint)));

    await here.setPassword({ password: PASSWORD, pushEndpoint: 'here' });
    expect(await db.session.count({ where: { userId: user.id } })).toBe(2);
    expect(sendSecurityEmail).toHaveBeenLastCalledWith(user.email, 'password_added');

    await here.setPassword({ password: `${PASSWORD} staple`, pushEndpoint: 'here' });
    expect(await db.session.findMany({ where: { userId: user.id } })).toMatchObject([{ id }]);
    expect(await db.pushNotification.findMany()).toMatchObject([{ endpoint: 'here' }]);
    expect(sendSecurityEmail).toHaveBeenLastCalledWith(user.email, 'password_changed');
    expect(await stranger.getStatus()).toBeTruthy();

    await here.removePassword();
    expect(sendSecurityEmail).toHaveBeenLastCalledWith(user.email, 'password_removed');
    expect(await here.getStatus()).toMatchObject({ passwordUpdatedAt: null });
  });

  it('should still change the password when the notice cannot be sent', async () => {
    jest.spyOn(console, 'error').mockImplementation();
    jest.mocked(sendSecurityEmail).mockRejectedValueOnce(new Error('SMTP down'));
    const caller = await securityCallerFor((await testUser()).id, { confirmed: true });
    await caller.setPassword({ password: PASSWORD });
    expect(await db.userPassword.count()).toBe(1);
  });

  it('should sign out everywhere else on request', async () => {
    const user = await testUser();
    const here = await securityCallerFor(user.id);
    await Promise.all([securityCallerFor(user.id), pushDevice(user.id, 'phone')]);
    expect(await here.getStatus()).toMatchObject({ otherSessions: 1 });
    await here.signOutElsewhere({});
    expect(await here.getStatus()).toMatchObject({ otherSessions: 0 });
    expect(await db.pushNotification.count()).toBe(0);
  });

  it('should refuse to remove the last way to sign in when there is no email', async () => {
    jest.replaceProperty(env, 'EMAIL_SERVER_HOST', undefined);
    jest.replaceProperty(env, 'GOOGLE_CLIENT_ID', undefined);
    const user = await withPassword();
    const caller = await securityCallerFor(user.id, { confirmed: true });
    const link = (provider: string) =>
      db.account.create({
        data: { userId: user.id, type: 'oauth', provider, providerAccountId: provider },
      });
    // A provider that is no longer set up doesn't help
    await link('google');
    await expect(caller.removePassword()).rejects.toMatchObject({ cause: { code: 'last_method' } });
    expect(await db.userPassword.count()).toBe(1);

    jest.replaceProperty(env, 'GOOGLE_CLIENT_ID', 'id');
    jest.replaceProperty(env, 'GOOGLE_CLIENT_SECRET', 'secret');
    await caller.removePassword();
    expect(await db.userPassword.count()).toBe(0);
    await expect(caller.sendConfirmationCode()).rejects.toMatchObject({
      cause: { code: 'email_unavailable' },
    });
  });
});
