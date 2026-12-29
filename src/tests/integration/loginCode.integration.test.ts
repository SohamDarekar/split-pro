import { env } from '~/env';
import codeEndpoint from '~/pages/api/sign-in/code';
import { sendSignUpEmail } from '~/server/mailer';
import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { createSignInLink, issueLoginCode, redeemLoginCode } from '~/server/signIn/loginCode';
import { APP_ORIGIN, callApi } from '~/tests/helpers/apiRequest';

import { db } from './database';
import { testUser } from './factories';
import { adminCallerFor } from './trpc';

jest.mock('~/server/mailer', () => ({ sendSignUpEmail: jest.fn().mockResolvedValue(true) }));

const EMAIL = 'ann@example.test';
const wrong = (code: string) => (code.startsWith('0') ? `1${code.slice(1)}` : `0${code.slice(1)}`);
const submit = (code: string, extra = {}, request = {}) =>
  callApi(codeEndpoint, { body: { email: EMAIL, code, ...extra }, ...request });

describe('Emailed code', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', APP_ORIGIN);
    jest.spyOn(console, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('should be 6 digits, stored only as a hash, and last 10 minutes', async () => {
    const code = await issueLoginCode(EMAIL);
    expect(code).toMatch(/^\d{6}$/);
    const stored = await db.loginCode.findFirstOrThrow();
    expect(JSON.stringify(stored)).not.toContain(code);
    expect((stored.expires.getTime() - Date.now()) / 60_000).toBeCloseTo(10, 1);
  });

  it('should swap a correct code for a one-time link, once', async () => {
    const code = await issueLoginCode(EMAIL);
    const first = await submit(code, { email: ' ANN@Example.test ', callbackUrl: '/groups/1' });
    expect(first.status).toBe(200);
    const link = new URL(String(first.body.redirectTo));
    expect(link.origin + link.pathname).toBe(`${APP_ORIGIN}/api/auth/callback/email`);
    expect(link.searchParams.get('email')).toBe(EMAIL);
    expect(link.searchParams.get('callbackUrl')).toBe(`${APP_ORIGIN}/groups/1`);
    expect(await db.verificationToken.count()).toBe(1);
    expect(JSON.stringify(await db.verificationToken.findMany())).not.toContain(
      link.searchParams.get('token'),
    );
    expect(await submit(code)).toMatchObject({ status: 400, body: { error: 'wrong_code' } });
  });

  it('should never send someone to another site', async () => {
    const code = await issueLoginCode(EMAIL);
    const { body } = await submit(code, { callbackUrl: 'https://evil.test/' });
    expect(new URL(String(body.redirectTo)).searchParams.get('callbackUrl')).toBe(`${APP_ORIGIN}/`);
  });

  it('should stop working after 5 wrong tries, but leave the link working', async () => {
    await createSignInLink(EMAIL, null);
    const code = await issueLoginCode(EMAIL);
    for (let attempt = 0; attempt < 5; attempt++) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await redeemLoginCode(EMAIL, wrong(code))).toBe(false);
    }
    expect(await redeemLoginCode(EMAIL, code)).toBe(false);
    expect(await db.verificationToken.count()).toBe(1);
    // A new one works again
    expect(await redeemLoginCode(EMAIL, await issueLoginCode(EMAIL))).toBe(true);
  });

  it('should allow no more than 5 tries when they arrive at once', async () => {
    const code = await issueLoginCode(EMAIL);
    await Promise.all(Array.from({ length: 12 }, () => redeemLoginCode(EMAIL, wrong(code))));
    expect(await db.loginCode.findFirstOrThrow()).toMatchObject({ wrongAttempts: 5 });
  });

  it('should reject expired, replaced and swapped codes', async () => {
    const expired = await issueLoginCode(EMAIL);
    await db.loginCode.updateMany({ data: { expires: new Date(Date.now() - 1000) } });
    expect(await redeemLoginCode(EMAIL, expired)).toBe(false);

    const old = await issueLoginCode(EMAIL);
    const current = await issueLoginCode(EMAIL);
    expect(old === current || !(await redeemLoginCode(EMAIL, old))).toBe(true);

    // Someone else's code, and a code meant for confirming rather than signing in
    const other = await issueLoginCode('ben@example.test');
    expect(other === current || !(await redeemLoginCode(EMAIL, other))).toBe(true);
    const confirm = await issueLoginCode(EMAIL, 'confirm');
    expect(confirm === current || !(await redeemLoginCode(EMAIL, confirm))).toBe(true);
    expect(await redeemLoginCode(EMAIL, current)).toBe(true);
  });

  it('should refuse other sites, other methods and malformed input', async () => {
    const code = await issueLoginCode(EMAIL);
    expect((await submit(code, {}, { headers: { origin: 'https://evil.test' } })).status).toBe(403);
    expect((await submit(code, {}, { method: 'GET' })).status).toBe(405);
    expect((await submit('12345')).status).toBe(400);
    expect((await submit(code)).status).toBe(200);
  });
});

describe('Attempt limits', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000);
  const attempt = (seconds: number, account: string | null = EMAIL, ip: string | null = null) =>
    limitAttempts('codeRequest', { account, ip }, at(seconds)).then(
      () => 0,
      (error: { retryAfterSeconds: number }) => error.retryAfterSeconds,
    );

  it('should make each further attempt wait longer, up to a limit', async () => {
    expect([await attempt(0), await attempt(1), await attempt(2)]).toEqual([0, 0, 0]);
    expect(await attempt(3)).toBe(29);
    expect(await attempt(32)).toBe(0);
    expect(await attempt(33)).toBe(59);
    expect(await attempt(92)).toBe(0);
    // Trying too early doesn't make the wait longer
    expect(await attempt(93)).toBe(119);
    expect(await attempt(94)).toBe(118);
    expect([await attempt(300), await attempt(600), await attempt(900)]).toEqual([0, 0, 0]);
    expect(await attempt(901)).toBe(299);
    // An hour of quiet starts again
    expect([await attempt(5000), await attempt(5001)]).toEqual([0, 0]);
  });

  it('should only slow down that account', async () => {
    await Promise.all([0, 0, 0, 0].map((seconds) => attempt(seconds)));
    expect(await attempt(1)).toBeGreaterThan(0);
    expect(await attempt(1, 'ben@example.test')).toBe(0);
  });

  it('should limit one IP address across accounts, storing neither', async () => {
    for (let index = 0; index < 20; index++) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await attempt(0, `user${index}@example.test`, '203.0.113.7')).toBe(0);
    }
    expect(await attempt(1, 'new@example.test', '203.0.113.7')).toBeGreaterThan(0);
    expect(await attempt(1, 'new@example.test', '203.0.113.8')).toBe(0);
    const stored = JSON.stringify(await db.authAttempt.findMany());
    expect(stored).not.toContain('example.test');
    expect(stored).not.toContain('203.0.113');
  });

  it('should not make a request wait because another one started a moment later', async () => {
    const [ip, caller] = ['203.0.113.9', { account: EMAIL, ip: '203.0.113.9' }];
    expect(await attempt(0.01, 'ann@example.test', ip)).toBe(0);
    expect(await attempt(0, 'ben@example.test', ip)).toBe(0);
    await forgiveAttempts('codeRequest', caller);
    expect(await attempt(0, 'cat@example.test', ip)).toBe(0);
  });

  it('should count attempts sent at the same time', async () => {
    const waits = await Promise.all(Array.from({ length: 10 }, () => attempt(0)));
    expect(waits.filter((wait) => 0 === wait)).toHaveLength(3);
  });
});

describe('Admin resend', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', 'https://split.example.test');
    jest.replaceProperty(env, 'EMAIL_SERVER_HOST', 'smtp.example.test');
  });
  afterEach(() => jest.restoreAllMocks());

  it('should send a working code and link, and never show the admin a token', async () => {
    const admin = adminCallerFor((await testUser()).id);
    const invited = await testUser();
    await admin.admin.resendVerification({ email: invited.email! });
    const [email, url, code] = jest.mocked(sendSignUpEmail).mock.calls[0]!;
    expect(email).toBe(invited.email);
    expect(new URL(url).origin).toBe('https://split.example.test');

    const pending = JSON.stringify(await admin.admin.getPendingInvites());
    const [stored] = await db.verificationToken.findMany();
    expect(pending).toContain(invited.email);
    [stored!.token, new URL(url).searchParams.get('token')!, code].forEach((secret) =>
      expect(pending).not.toContain(secret),
    );
    expect(await redeemLoginCode(invited.email!, code)).toBe(true);
  });

  it('should tell the admin when the email fails', async () => {
    jest.mocked(sendSignUpEmail).mockResolvedValueOnce(false);
    const admin = adminCallerFor((await testUser()).id);
    await expect(
      admin.admin.resendVerification({ email: 'ann@example.test' }),
    ).rejects.toMatchObject({ message: expect.stringContaining('SMTP') });
  });
});
