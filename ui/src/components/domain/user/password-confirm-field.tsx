import { PasswordInput } from '@/components/custom/password-input';
import { Field, FieldLabel } from '@/components/ui/field';
import { useId } from 'react';

interface PasswordConfirmFieldProps {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    required?: boolean;
    label?: string;
    placeholder?: string;
}

export default function PasswordConfirmField({
    id,
    value,
    onChange,
    disabled = false,
    required = true,
    label = 'Current password',
    placeholder = 'Enter your password',
}: PasswordConfirmFieldProps) {
    const generatedId = useId();
    const inputId = id ?? generatedId;

    return (
        <Field>
            <FieldLabel htmlFor={inputId}>
                {label}
                {required ? <span className='text-destructive'> *</span> : null}
            </FieldLabel>
            <PasswordInput
                id={inputId}
                name='confirm-password'
                autoComplete='current-password'
                placeholder={placeholder}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                disabled={disabled}
                required={required}
            />
        </Field>
    );
}
