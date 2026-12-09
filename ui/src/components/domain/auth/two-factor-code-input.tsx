import { Field, FieldLabel } from '@/components/ui/field';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { useId } from 'react';

const OTP_INDICES = [0, 1, 2, 3, 4, 5] as const;

interface TwoFactorCodeInputProps {
    value: string;
    onChange: (value: string) => void;
}

/** The 6-digit authenticator code field of a sign-in's 2FA step. */
export function TwoFactorCodeInput({ value, onChange }: TwoFactorCodeInputProps) {
    const id = useId();

    return (
        <Field>
            <FieldLabel htmlFor={id} className='sr-only'>
                Verification code
            </FieldLabel>
            <InputOTP
                id={id}
                name='login-2fa-otp'
                autoComplete='one-time-code'
                maxLength={6}
                value={value}
                onChange={onChange}
                containerClassName='w-full'
                autoFocus={true}
            >
                <InputOTPGroup className='w-full gap-2'>
                    {OTP_INDICES.map((i) => (
                        <InputOTPSlot
                            key={i}
                            index={i}
                            className='h-14 flex-1 border font-mono text-2xl sm:h-13 sm:text-[1.375rem]'
                        />
                    ))}
                </InputOTPGroup>
            </InputOTP>
        </Field>
    );
}
