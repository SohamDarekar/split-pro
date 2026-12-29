import { stringify } from 'superjson';

import { type appRouter } from '~/server/api/root';

import { db } from './database';
import { testScenario } from './factories';
import { adminCallerFor, callerFor, securityCallerFor } from './trpc';

type Caller = ReturnType<typeof callerFor>;

const secrets = {
  publicKey: 'SECRETPUBLICKEY',
  credentialId: 'SECRET-CREDENTIAL',
  codeHash: 'SECRET-CODE-HASH',
  resetHash: 'SECRET-RESET-HASH',
  challenge: 'SECRET-CHALLENGE',
  challengeHash: 'SECRET-CHALLENGE-HASH',
  sessionToken: 'SECRET-SESSION-TOKEN',
};

const setUp = async () => {
  const scenario = await testScenario();
  const { owner } = scenario;
  const expires = new Date(Date.now() + 60_000);
  await db.userPassword.create({ data: { userId: owner.id, hash: '$argon2id$SECRET-HASH' } });
  await db.passkey.create({
    data: {
      userId: owner.id,
      credentialId: secrets.credentialId,
      publicKey: Buffer.from(secrets.publicKey),
      counter: 0,
      name: 'Phone',
    },
  });
  await db.loginCode.create({
    data: {
      identifier: owner.email!,
      purpose: 'sign-in',
      codeHash: secrets.codeHash,
      expires,
    },
  });
  await db.passwordResetToken.create({
    data: { tokenHash: secrets.resetHash, userId: owner.id, expires },
  });
  await db.passkeyChallenge.create({
    data: {
      tokenHash: secrets.challengeHash,
      challenge: secrets.challenge,
      purpose: 'confirm',
      userId: owner.id,
      expires,
    },
  });
  await db.session.create({
    data: { userId: owner.id, sessionToken: secrets.sessionToken, expires },
  });
  const [expense] = await callerFor(owner.id).expense.addOrEditExpense(scenario.input);
  return { ...scenario, expenseId: expense!.id };
};

const forbidden = [
  /argon2/i,
  /SECRET/,
  new RegExp(Buffer.from(secrets.publicKey).toString('base64').slice(0, 12)),
  // How superjson or JSON writes the bytes of a key
  new RegExp([...Buffer.from(secrets.publicKey)].slice(0, 6).join(',')),
  /tokenHash|codeHash|passwordHash|publicKey|credentialId|sessionToken/,
];

const expectNoSecrets = (value: unknown, source: string) => {
  const text = `${stringify(value)} ${JSON.stringify(value, (_, item: unknown) =>
    'bigint' === typeof item ? String(item) : item,
  )}`;
  const found = forbidden.filter((pattern) => pattern.test(text)).map(String);
  expect({ source, found }).toEqual({ source, found: [] });
};

const readAll = async (caller: Caller, inputs: unknown[]) => {
  // Loaded here so the list always matches the real router
  const { appRouter: router } = jest.requireActual<{ appRouter: typeof appRouter }>(
    '~/server/api/root',
  );
  const procedures = Object.entries(
    // oxlint-disable-next-line no-underscore-dangle
    router._def.procedures as unknown as Record<string, { _def: { type: string } }>,
  );
  const queries = procedures.filter(([, { _def }]) => 'query' === _def.type).map(([path]) => path);
  const answered = new Set<string>();
  await queries.reduce(async (previous, path) => {
    await previous;
    const [router, name] = path.split('.') as [keyof Caller, string];
    const call = (
      caller[router] as unknown as Record<string, (input: unknown) => Promise<unknown>>
    )[name]!;
    await inputs.reduce<Promise<void>>(async (before, input) => {
      await before;
      try {
        expectNoSecrets(await call(input), path);
        answered.add(path);
      } catch (error) {
        if (error instanceof Error && 'matcherResult' in error) {
          throw error;
        }
        // Not an input this one takes, or not theirs to read, but the message is still sent
        expectNoSecrets(String(error), path);
      }
    }, Promise.resolve());
  }, Promise.resolve());
  return { queries, answered };
};

describe('Password hashes, passkeys and tokens', () => {
  const logged: unknown[] = [];

  beforeEach(() => {
    logged.length = 0;
    (['log', 'info', 'warn', 'error'] as const).forEach((method) =>
      jest.spyOn(console, method).mockImplementation((...args) => void logged.push(args)),
    );
  });
  afterEach(() => jest.restoreAllMocks());

  it('should not be in the answer of any query, the data download or the logs', async () => {
    const { owner, member, group, expenseId } = await setUp();
    const inputs = [
      undefined,
      {},
      { groupId: group.id },
      { friendId: member.id },
      { friendId: owner.id },
      { userId: owner.id },
      { expenseId },
      { id: owner.id },
      { search: '' },
      { query: '' },
    ];
    const callers: [string, Caller][] = [
      ['owner', callerFor(owner.id)],
      ['friend', callerFor(member.id)],
      ['admin', adminCallerFor(member.id)],
    ];
    const answered = new Set<string>();
    let queries: string[] = [];
    for (const [, caller] of callers) {
      // oxlint-disable-next-line no-await-in-loop
      const result = await readAll(caller, inputs);
      ({ queries } = result);
      result.answered.forEach((path) => answered.add(path));
    }
    // Shows what this test could not reach, so a new query doesn't escape it unnoticed
    const missed = queries.filter((path) => !answered.has(path));
    expect(missed).toMatchInlineSnapshot(`
     [
       "expense.getRecurrencePreview",
       "expense.getCurrencyRate",
       "expense.getBatchCurrencyRates",
       "billReminder.get",
       "security.getStatus",
     ]
    `);

    expectNoSecrets(await callerFor(owner.id).user.downloadData(), 'download by owner');
    expectNoSecrets(await callerFor(member.id).user.downloadData(), 'download by friend');
    expectNoSecrets(await (await securityCallerFor(owner.id)).getStatus(), 'security status');
    expectNoSecrets(logged.map(String), 'logs');
  });
});
