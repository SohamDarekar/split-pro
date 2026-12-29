import { REGEXP_ONLY_DIGITS } from 'input-otp';
import React from 'react';

import { InputOTP, InputOTPGroup, InputOTPSlot } from '~/components/ui/input-otp';
import { LOGIN_CODE_LENGTH } from '~/lib/loginCode';

type CodeInputProps = Omit<
  React.ComponentProps<typeof InputOTP>,
  'maxLength' | 'render' | 'children'
>;

/** Boxes for the 6-digit code, which phones can fill in from the email. */
export const CodeInput: React.FC<CodeInputProps> = (props) => (
  <InputOTP
    className="w-[300px]"
    pattern={REGEXP_ONLY_DIGITS}
    inputMode="numeric"
    autoComplete="one-time-code"
    autoFocus
    {...props}
    maxLength={LOGIN_CODE_LENGTH}
  >
    <InputOTPGroup>
      {Array.from({ length: LOGIN_CODE_LENGTH }, (_, index) => (
        <InputOTPSlot key={index} className="w-[45px]" index={index} />
      ))}
    </InputOTPGroup>
  </InputOTP>
);
