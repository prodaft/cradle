import * as z from 'zod';

const PASSWORD_CHARSETS = {
    lower: 'abcdefghijklmnopqrstuvwxyz',
    upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    digit: '0123456789',
    special: '!@#$%^&*',
} as const;

/** The server's rules for a password being set; its special characters are the ones above. */
export const newPasswordSchema = z
    .string()
    .min(12, { error: 'Password must be at least 12 characters' })
    .regex(/[0-9]/, { error: 'Password must contain at least 1 digit' })
    .regex(/[a-z]/, { error: 'Password must contain at least 1 lowercase letter' })
    .regex(/[A-Z]/, { error: 'Password must contain at least 1 uppercase letter' })
    .regex(/[!@#$%^&*]/, {
        error: `Password must contain at least 1 special character (${PASSWORD_CHARSETS.special})`,
    });

const PASSWORD_CHARS = Object.values(PASSWORD_CHARSETS).join('');
const GENERATED_PASSWORD_LENGTH = 16;

function randomFrom(charset: string, count: number): string[] {
    const size = charset.length;
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const values = new Uint8Array(count);
        crypto.getRandomValues(values);
        return Array.from(values, (value) => charset.charAt(value % size));
    }
    return Array.from({ length: count }, () =>
        charset.charAt(Math.floor(Math.random() * size)),
    );
}

export function generatePassword(): string {
    const chars = [
        ...Object.values(PASSWORD_CHARSETS).map(
            (charset) => randomFrom(charset, 1)[0]!,
        ),
        ...randomFrom(
            PASSWORD_CHARS,
            GENERATED_PASSWORD_LENGTH - Object.keys(PASSWORD_CHARSETS).length,
        ),
    ];

    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }

    return chars.join('');
}
