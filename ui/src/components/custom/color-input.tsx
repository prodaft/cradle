import { EyedropperIcon } from '@phosphor-icons/react';
import * as React from 'react';
import { HexColorPicker } from 'react-colorful';

import { Button } from '@/components/ui/button';
import {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from '@/components/ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#abc`, `ABCDEF` and the like as `#aabbcc`, or null if it is not a hex colour. */
function normalizeHex(text: string): string | null {
    const match = HEX.exec(text.trim());
    if (!match) return null;
    const digits = match[1]!.toLowerCase();
    return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`;
}

declare global {
    interface Window {
        /** Chromium only. */
        EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
    }
}

interface ColorInputProps {
    /** Hex colour such as `#3b82f6`. */
    value: string;
    /**
     * Called with a `#rrggbb` hex colour, or with the typed text as it is while that is not
     * a hex colour, so the form holding the value can reject it.
     */
    onChange: (hex: string) => void;
    onBlur?: () => void;
    /** The text field, so a form can focus it when the value is invalid. */
    ref?: React.Ref<HTMLInputElement>;
    id?: string;
    'aria-invalid'?: boolean;
    /** More buttons for the end of the field, such as a random colour. */
    children?: React.ReactNode;
}

/** Hex text field with a swatch that opens a colour picker. */
function ColorInput({
    value,
    onChange,
    onBlur,
    ref,
    id,
    'aria-invalid': ariaInvalid,
    children,
}: ColorInputProps) {
    // Text being typed, so a short form such as `#abc` is not rewritten under the cursor.
    // Only kept while the field has focus; otherwise it shows `value`.
    const [draft, setDraft] = React.useState<string | null>(null);
    const EyeDropper = typeof window === 'undefined' ? undefined : window.EyeDropper;

    return (
        <InputGroup>
            <InputGroupInput
                ref={ref}
                id={id}
                aria-invalid={ariaInvalid}
                value={draft ?? value}
                spellCheck={false}
                autoComplete='off'
                onChange={(event) => {
                    setDraft(event.target.value);
                    onChange(normalizeHex(event.target.value) ?? event.target.value);
                }}
                onBlur={() => {
                    setDraft(null);
                    onBlur?.();
                }}
            />
            <InputGroupAddon align='inline-end'>
                <Popover>
                    <PopoverTrigger
                        render={
                            <InputGroupButton size='icon-xs' aria-label='Pick color' />
                        }
                    >
                        <span
                            className='size-4 rounded-sm ring-1 ring-foreground/20'
                            style={{
                                backgroundColor: normalizeHex(value) ?? undefined,
                            }}
                        />
                    </PopoverTrigger>
                    <PopoverContent align='end' className='w-auto'>
                        <HexColorPicker
                            color={normalizeHex(value) ?? '#000000'}
                            onChange={onChange}
                        />
                        {EyeDropper && (
                            <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                onClick={() =>
                                    new EyeDropper()
                                        .open()
                                        .then(({ sRGBHex }) => onChange(sRGBHex))
                                        // Escape cancels the eyedropper by rejecting.
                                        .catch(() => {})
                                }
                            >
                                <EyedropperIcon weight='bold' />
                                Pick from screen
                            </Button>
                        )}
                    </PopoverContent>
                </Popover>
                {children}
            </InputGroupAddon>
        </InputGroup>
    );
}

export { ColorInput };
