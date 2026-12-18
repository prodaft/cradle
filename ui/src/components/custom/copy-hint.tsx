import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent } from '@/components/ui/tooltip';
import { COPIED_FOR_MS, copyText } from '@/lib/clipboard';

function useCopied() {
    const [copied, setCopied] = React.useState(false);
    const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
    const copy = async (text: string) => {
        if (!(await copyText(text, null))) return;
        clearTimeout(timer.current);
        setCopied(true);
        timer.current = setTimeout(() => setCopied(false), COPIED_FOR_MS);
    };
    return [copied, copy] as const;
}

/**
 * Make the child copy `text` when clicked. It is confirmed where it was clicked: the tooltip
 * says "Copied" for a moment, also after a tap or a key press, instead of a toast. A failed
 * copy still shows the error toast.
 */
function CopyHint({
    text,
    label = 'Click to copy',
    children,
}: {
    text: string;
    label?: string;
    children: React.ReactElement | ((copied: boolean) => React.ReactElement);
}) {
    const [copied, copy] = useCopied();
    const [open, setOpen] = React.useState(false);
    return (
        <Tooltip open={open || copied} onOpenChange={setOpen}>
            <TooltipPrimitive.Trigger
                render={typeof children === 'function' ? children(copied) : children}
                closeOnClick={false}
                onClick={() => void copy(text)}
            />
            <TooltipContent>{copied ? 'Copied' : label}</TooltipContent>
            {/* Tooltips aren't announced, so screen readers get the confirmation from here. */}
            <span role='status' className='sr-only'>
                {copied ? 'Copied' : ''}
            </span>
        </Tooltip>
    );
}

/** `CopyHint` as an icon button: the copy icon turns into a green check while it says "Copied". */
function CopyButton({
    text,
    label,
    render = <Button variant='ghost' size='icon-sm' />,
}: {
    text: string;
    label: string;
    render?: React.ReactElement<React.ComponentProps<'button'>>;
}) {
    return (
        <CopyHint text={text} label={label}>
            {(copied) =>
                React.cloneElement(render, {
                    'aria-label': label,
                    children: copied ? (
                        <CheckIcon weight='bold' className='text-success' />
                    ) : (
                        <CopyIcon weight='bold' />
                    ),
                })
            }
        </CopyHint>
    );
}

export { CopyButton, CopyHint };
