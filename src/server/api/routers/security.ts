import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { LOGIN_CODE_LENGTH } from '~/lib/loginCode';
import { AppError } from '~/server/api/appError';
import { createTRPCRouter, protectedProcedure } from '~/server/api/trpc';
import { db } from '~/server/db';
import { sendConfirmationEmail } from '~/server/mailer';
import { forgiveAttempts, limitAttempts } from '~/server/signIn/attempts';
import { arePasskeysAvailable, isEmailConfigured } from '~/server/signIn/config';
import { issueLoginCode, redeemLoginCode } from '~/server/signIn/loginCode';
import {
  confirmSession,
  isConfirmed,
  removeMethod,
  signOutElsewhere,
} from '~/server/signIn/methods';
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  passkeyResponseSchema,
  registerPasskey,
  verifyPasskey,
} from '~/server/signIn/passkeys';
import {
  getPasswordProblem,
  notifySecurityChange,
  savePassword,
  verifyPassword,
} from '~/server/signIn/password';
import { SignInError } from '~/server/signIn/request';

const refuse = (code: string, trpcCode: TRPCError['code'] = 'BAD_REQUEST') =>
  new TRPCError({ code: trpcCode, message: code, cause: new AppError(code, code) });

/** Finds the current session, refuses other sites, and translates sign-in errors. */
const securityProcedure = protectedProcedure.use(async ({ ctx, type, next }) => {
  if ('mutation' === type && !ctx.request.sameOrigin) {
    throw refuse('wrong_origin', 'FORBIDDEN');
  }
  const { sessionToken, ip } = ctx.request;
  const userId = ctx.session.user.id;
  const session =
    sessionToken &&
    (await db.session.findUnique({
      where: { sessionToken, userId },
      select: {
        id: true,
        confirmation: { select: { confirmedAt: true } },
        user: { select: { id: true, email: true } },
      },
    }));
  if (!session) {
    throw new TRPCError({ code: 'UNAUTHORIZED' });
  }
  const result = await next({
    ctx: {
      user: session.user,
      sessionId: session.id,
      confirmed: isConfirmed(session.confirmation?.confirmedAt),
      caller: { account: String(userId), ip },
    },
  });
  if (!result.ok && result.error.cause instanceof SignInError) {
    const { code } = result.error.cause;
    throw refuse(code, 'too_many_attempts' === code ? 'TOO_MANY_REQUESTS' : 'BAD_REQUEST');
  }
  return result;
});

/** A session can last a year, so changing how someone signs in needs fresh proof that it's them. */
const confirmedProcedure = securityProcedure.use(({ ctx, next }) => {
  if (!ctx.confirmed) {
    throw refuse('confirmation_required', 'FORBIDDEN');
  }
  return next();
});

const passkeyName = z.string().trim().min(1).max(50);
const pushEndpoint = z.string().max(2048).optional();

export const securityRouter = createTRPCRouter({
  getStatus: securityProcedure.query(async ({ ctx }) => {
    const [password, passkeys, otherSessions] = await Promise.all([
      db.userPassword.findUnique({
        where: { userId: ctx.user.id },
        select: { updatedAt: true },
      }),
      db.passkey.findMany({
        where: { userId: ctx.user.id },
        select: { id: true, name: true, createdAt: true, lastUsedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      db.session.count({
        where: { userId: ctx.user.id, id: { not: ctx.sessionId }, expires: { gt: new Date() } },
      }),
    ]);
    return {
      passwordUpdatedAt: password?.updatedAt ?? null,
      passkeys,
      passkeysAvailable: arePasskeysAvailable(),
      otherSessions,
      confirmed: ctx.confirmed,
      canEmailCode: isEmailConfigured() && null !== ctx.user.email,
    };
  }),

  sendConfirmationCode: securityProcedure.mutation(async ({ ctx }) => {
    const { email } = ctx.user;
    if (!email || !isEmailConfigured()) {
      throw refuse('email_unavailable');
    }
    await limitAttempts('confirmCodeRequest', ctx.caller);
    if (!(await sendConfirmationEmail(email, await issueLoginCode(email, 'confirm')))) {
      throw refuse('email_failed', 'INTERNAL_SERVER_ERROR');
    }
  }),

  confirmWithCode: securityProcedure
    .input(z.object({ code: z.string().trim().length(LOGIN_CODE_LENGTH) }))
    .mutation(async ({ ctx, input }) => {
      await limitAttempts('confirm', ctx.caller);
      if (!ctx.user.email || !(await redeemLoginCode(ctx.user.email, input.code, 'confirm'))) {
        throw refuse('wrong_code');
      }
      await forgiveAttempts('confirm', ctx.caller);
      await confirmSession(ctx.sessionId);
    }),

  confirmWithPassword: securityProcedure
    .input(z.object({ password: z.string().min(1).max(1024) }))
    .mutation(async ({ ctx, input }) => {
      await limitAttempts('confirm', ctx.caller);
      const stored = await db.userPassword.findUnique({ where: { userId: ctx.user.id } });
      if (!(await verifyPassword(stored?.hash, input.password))) {
        throw refuse('wrong_password');
      }
      await forgiveAttempts('confirm', ctx.caller);
      await confirmSession(ctx.sessionId);
    }),

  setPassword: confirmedProcedure
    .input(z.object({ password: z.string().max(1024), pushEndpoint }))
    .mutation(async ({ ctx, input }) => {
      const problem = getPasswordProblem(input.password, ctx.user.email);
      if (problem) {
        throw refuse(problem);
      }
      await savePassword(ctx.user, input.password, {
        sessionId: ctx.sessionId,
        pushEndpoint: input.pushEndpoint,
      });
    }),

  removePassword: confirmedProcedure.mutation(async ({ ctx }) => {
    const removed = await removeMethod(ctx.user.id, async (tx) => {
      const { count } = await tx.userPassword.deleteMany({ where: { userId: ctx.user.id } });
      return count;
    });
    if (0 < removed) {
      notifySecurityChange(ctx.user.email, 'password_removed');
    }
  }),

  getPasskeyConfirmation: securityProcedure.mutation(({ ctx }) =>
    createAuthenticationOptions('confirm', ctx.user.id),
  ),

  confirmWithPasskey: securityProcedure
    .input(passkeyResponseSchema)
    .mutation(async ({ ctx, input }) => {
      await limitAttempts('confirm', ctx.caller);
      if (ctx.user.id !== (await verifyPasskey(input, 'confirm', ctx.user.id))) {
        throw refuse('wrong_passkey');
      }
      await forgiveAttempts('confirm', ctx.caller);
      await confirmSession(ctx.sessionId);
    }),

  getPasskeyRegistration: confirmedProcedure.mutation(({ ctx }) =>
    createRegistrationOptions(ctx.user),
  ),

  addPasskey: confirmedProcedure
    .input(passkeyResponseSchema.extend({ name: passkeyName }))
    .mutation(({ ctx, input }) => registerPasskey(ctx.user, input, input.name)),

  renamePasskey: confirmedProcedure
    .input(z.object({ id: z.string(), name: passkeyName }))
    .mutation(async ({ ctx, input }) => {
      const { count } = await db.passkey.updateMany({
        where: { id: input.id, userId: ctx.user.id },
        data: { name: input.name },
      });
      if (0 === count) {
        throw refuse('passkey_not_found', 'NOT_FOUND');
      }
      notifySecurityChange(ctx.user.email, 'passkey_renamed');
    }),

  removePasskey: confirmedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const removed = await removeMethod(ctx.user.id, async (tx) => {
        const { count } = await tx.passkey.deleteMany({
          where: { id: input.id, userId: ctx.user.id },
        });
        return count;
      });
      if (0 === removed) {
        throw refuse('passkey_not_found', 'NOT_FOUND');
      }
      notifySecurityChange(ctx.user.email, 'passkey_removed');
    }),

  signOutElsewhere: securityProcedure.input(z.object({ pushEndpoint })).mutation(({ ctx, input }) =>
    db.$transaction((tx) =>
      signOutElsewhere(tx, ctx.user.id, {
        sessionId: ctx.sessionId,
        pushEndpoint: input.pushEndpoint,
      }),
    ),
  ),
});
