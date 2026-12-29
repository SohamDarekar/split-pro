import { type TFunction } from 'next-i18next';

import { getInviteAppErrorCode as getAppErrorCode } from '~/lib/error/invite';

const MESSAGES: Record<string, string> = {
  too_short: 'errors.password_too_short',
  too_long: 'errors.password_too_long',
  too_common: 'errors.password_too_common',
  too_many_attempts: 'security.errors.too_many_attempts',
  wrong_code: 'errors.otp_wrong',
  wrong_password: 'security.errors.wrong_password',
  wrong_passkey: 'security.errors.wrong_passkey',
  challenge_expired: 'security.errors.wrong_passkey',
  passkey_exists: 'security.errors.passkey_exists',
  last_method: 'security.errors.last_method',
  email_failed: 'security.errors.email_failed',
};

export const needsConfirmation = (error: unknown) =>
  'confirmation_required' === getAppErrorCode(error);

export const describeSecurityError = (error: unknown, t: TFunction): string =>
  t(MESSAGES[getAppErrorCode(error) ?? ''] ?? 'errors.something_went_wrong');
