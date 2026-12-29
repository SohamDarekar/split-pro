import { env } from '~/env';
import { createUserSession, getSessionToken } from '~/server/signIn/session';

import { db } from './database';
import { testUser } from './factories';

const DAY = 86_400_000;
const respond = () => ({ appendHeader: jest.fn() });

describe('createUserSession', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['http://localhost:3000', 'next-auth.session-token', false],
    ['https://split.example.test', '__Secure-next-auth.session-token', true],
  ])('should set the same cookie as NextAuth on %s', async (url, name, secure) => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', url);
    const user = await testUser();
    const res = respond();
    await createUserSession({ headers: {}, cookies: {} }, res, user.id);

    const session = await db.session.findFirstOrThrow({ where: { userId: user.id } });
    expect((session.expires.getTime() - Date.now()) / DAY).toBeCloseTo(365, 1);
    expect(res.appendHeader.mock.calls).toEqual([
      [
        'Set-Cookie',
        `${name}=${session.sessionToken}; Path=/; Expires=${session.expires.toUTCString()}; HttpOnly; ${
          secure ? 'Secure; ' : ''
        }SameSite=Lax`,
      ],
    ]);
    expect(getSessionToken({ headers: {}, cookies: { [name]: session.sessionToken } })).toBe(
      session.sessionToken,
    );
  });

  it('should refuse deleted and unknown users without setting a cookie', async () => {
    const user = await testUser();
    await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date() } });
    const res = respond();
    expect(await createUserSession({ headers: {}, cookies: {} }, res, user.id)).toBeNull();
    expect(await createUserSession({ headers: {}, cookies: {} }, res, 999_999)).toBeNull();
    expect(await db.session.count()).toBe(0);
    expect(res.appendHeader).not.toHaveBeenCalled();
  });

  it('should replace the session in this browser and leave the others', async () => {
    const [user, other] = [await testUser(), await testUser()];
    const expires = new Date(Date.now() + DAY);
    await db.session.createMany({
      data: [
        { sessionToken: 'here', userId: other.id, expires },
        { sessionToken: 'phone', userId: user.id, expires },
      ],
    });
    await createUserSession(
      { headers: {}, cookies: { 'next-auth.session-token': 'here' } },
      respond(),
      user.id,
    );
    const sessions = await db.session.findMany();
    expect(sessions).toHaveLength(2);
    expect(sessions.map(({ sessionToken }) => sessionToken)).toContain('phone');
    expect(sessions.every(({ userId }) => user.id === userId)).toBe(true);
  });
});
