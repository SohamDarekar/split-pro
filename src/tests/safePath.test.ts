import { env } from '~/env';
import { getSafePath, isSameOrigin } from '~/server/signIn/request';

jest.mock('~/server/db', () => ({ db: {} }));

describe('getSafePath', () => {
  beforeEach(() => {
    jest.replaceProperty(env, 'NEXTAUTH_URL', 'https://split.example.test');
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['/groups/1?tab=a#b', '/groups/1?tab=a#b'],
    ['https://split.example.test/groups', '/groups'],
    ['https://split.example.test//evil.test', '/evil.test'],
  ])('should keep %s inside the app', (target, expected) => {
    expect(getSafePath(target)).toBe(expected);
  });

  it.each([
    'https://evil.test/',
    '//evil.test',
    '/\\evil.test',
    '\\\\evil.test',
    'http://split.example.test/',
    'https://split.example.test.evil.test/',
    'data:text/html,hello',
    'https://',
    '',
    undefined,
    ['/groups'],
  ])('should refuse %s', (target) => {
    expect(getSafePath(target)).toBeNull();
  });

  it('should only accept requests from the app itself', () => {
    expect(isSameOrigin({ headers: { origin: 'https://split.example.test' } })).toBe(true);
    expect(isSameOrigin({ headers: { origin: 'http://split.example.test' } })).toBe(false);
    expect(isSameOrigin({ headers: { origin: 'null' } })).toBe(false);
    // A forged Host header must not matter
    expect(isSameOrigin({ headers: { host: 'evil.test', origin: 'https://evil.test' } })).toBe(
      false,
    );
    expect(isSameOrigin({ headers: {} })).toBe(false);
  });
});
