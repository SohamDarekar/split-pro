import { Prisma } from '@prisma/client';
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { z } from 'zod';

import { db } from '~/server/db';

import { arePasskeysAvailable, getAppUrl } from './config';
import { notifySecurityChange } from './password';
import { SignInError } from './request';
import { createToken, hashSecret } from './secrets';

const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;

type ChallengePurpose = 'sign-in' | 'confirm' | 'register';

/** The library checks the browser's response itself, so this only limits its shape. */
export const passkeyResponseSchema = z.object({
  challengeToken: z.string().max(256),
  response: z.looseObject({ id: z.string().max(2048) }),
});

type PasskeyResponse = z.infer<typeof passkeyResponseSchema>;

const hashChallengeToken = (token: string) => hashSecret('passkey-challenge', token);

/** The domain comes from the configuration, so a forged Host header can't change it. */
const getExpected = () => {
  const { origin, hostname } = getAppUrl();
  return { expectedOrigin: origin, expectedRPID: hostname, requireUserVerification: true };
};

const saveChallenge = async (challenge: string, purpose: ChallengePurpose, userId?: number) => {
  const challengeToken = createToken();
  await db.passkeyChallenge.create({
    data: {
      tokenHash: hashChallengeToken(challengeToken),
      challenge,
      purpose,
      userId,
      expires: new Date(Date.now() + CHALLENGE_LIFETIME_MS),
    },
  });
  return challengeToken;
};

/** Uses up a challenge. It only works for the purpose and person it was made for. */
const takeChallenge = async (token: string, purpose: ChallengePurpose, userId?: number) => {
  const where = {
    tokenHash: hashChallengeToken(token),
    purpose,
    userId: userId ?? null,
    expires: { gt: new Date() },
  };
  const stored = await db.passkeyChallenge.findFirst({ where });
  const { count } = await db.passkeyChallenge.deleteMany({ where });
  if (!stored || 0 === count) {
    throw new SignInError('challenge_expired');
  }
  return stored.challenge;
};

const assertAvailable = () => {
  if (!arePasskeysAvailable()) {
    throw new SignInError('passkeys_unavailable');
  }
};

/** For signing in, the browser offers every passkey it has; for confirming, only this person's. */
export const createAuthenticationOptions = async (
  purpose: 'sign-in' | 'confirm',
  userId?: number,
) => {
  assertAvailable();
  const passkeys = undefined === userId ? [] : await db.passkey.findMany({ where: { userId } });
  const options = await generateAuthenticationOptions({
    rpID: getAppUrl().hostname,
    userVerification: 'required',
    timeout: CHALLENGE_LIFETIME_MS,
    allowCredentials: passkeys.map(({ credentialId, transports }) => ({
      id: credentialId,
      transports: transports as AuthenticatorTransport[],
    })),
  });
  return { options, challengeToken: await saveChallenge(options.challenge, purpose, userId) };
};

/** The id of the user whose passkey signed the challenge, or null. */
export const verifyPasskey = async (
  { challengeToken, response }: PasskeyResponse,
  purpose: 'sign-in' | 'confirm',
  userId?: number,
): Promise<number | null> => {
  assertAvailable();
  const expectedChallenge = await takeChallenge(challengeToken, purpose, userId);
  const passkey = await db.passkey.findUnique({
    where: { credentialId: response.id, user: { deletedAt: null } },
  });
  if (!passkey) {
    return null;
  }
  const verification = await verifyAuthenticationResponse({
    ...getExpected(),
    response: response as unknown as AuthenticationResponseJSON,
    expectedChallenge,
    credential: {
      id: passkey.credentialId,
      publicKey: passkey.publicKey,
      counter: Number(passkey.counter),
    },
    // The library throws on anything unexpected, such as another origin or an old counter
  }).catch(() => null);
  if (!verification?.verified) {
    return null;
  }
  await db.passkey.update({
    where: { id: passkey.id },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });
  return passkey.userId;
};

interface PasskeyOwner {
  id: number;
  email: string | null;
}

export const createRegistrationOptions = async (user: PasskeyOwner) => {
  assertAvailable();
  const existing = await db.passkey.findMany({ where: { userId: user.id } });
  const userName = user.email ?? `user-${user.id}`;
  const options = await generateRegistrationOptions({
    rpName: 'SplitPro',
    rpID: getAppUrl().hostname,
    userName,
    userDisplayName: userName,
    // The same for all of someone's passkeys, so a device replaces its own instead of adding another
    userID: new TextEncoder().encode(`splitpro-user-${user.id}`),
    timeout: CHALLENGE_LIFETIME_MS,
    excludeCredentials: existing.map(({ credentialId, transports }) => ({
      id: credentialId,
      transports: transports as AuthenticatorTransport[],
    })),
    // Discoverable, so signing in needs no email address first
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { options, challengeToken: await saveChallenge(options.challenge, 'register', user.id) };
};

export const registerPasskey = async (
  user: PasskeyOwner,
  { challengeToken, response }: PasskeyResponse,
  name: string,
) => {
  assertAvailable();
  const expectedChallenge = await takeChallenge(challengeToken, 'register', user.id);
  const verification = await verifyRegistrationResponse({
    ...getExpected(),
    response: response as unknown as RegistrationResponseJSON,
    expectedChallenge,
  }).catch(() => null);
  if (!verification?.verified) {
    throw new SignInError('wrong_passkey');
  }
  const { credential } = verification.registrationInfo;
  try {
    await db.passkey.create({
      data: {
        userId: user.id,
        credentialId: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: credential.transports ?? [],
        name,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && 'P2002' === error.code) {
      throw new SignInError('passkey_exists');
    }
    throw error;
  }
  notifySecurityChange(user.email, 'passkey_added');
};
