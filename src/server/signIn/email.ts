import { z } from 'zod';

/** The form in which addresses are stored and compared. Throws if it isn't an email address. */
export const normaliseEmail = (email: string) =>
  z.string().email().parse(email.normalize('NFKC').trim().toLowerCase());

export const emailSchema = z
  .string()
  .max(320)
  .transform((email, ctx) => {
    try {
      return normaliseEmail(email);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid email' });
      return z.NEVER;
    }
  });
