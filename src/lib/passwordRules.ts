export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordProblem = 'too_short' | 'too_long' | 'too_common';

export const getPasswordLengthProblem = (password: string): PasswordProblem | null => {
  // Counts characters as people see them, so an emoji is one and not two
  const { length } = [...password];
  if (PASSWORD_MIN_LENGTH > length) {
    return 'too_short';
  }
  return PASSWORD_MAX_LENGTH < length ? 'too_long' : null;
};
