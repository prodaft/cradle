import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import type { ComponentProps } from 'react';

interface PageBarButtonProps extends Omit<
    ComponentProps<typeof Button>,
    'aria-label' | 'variant' | 'size' | 'className' | 'focusableWhenDisabled'
> {
    /** The button's name, shown as its tooltip; the child is the icon. */
    label: string;
}

/**
 * An icon-only button of a page bar, named by its tooltip. The span takes the hover, so
 * the tooltip also shows while the button is disabled. A disabled button stays
 * focusable, so Tab reaches it and a Save that disables itself keeps keyboard focus.
 */
export default function PageBarButton({ label, ...props }: PageBarButtonProps) {
    return (
        <TooltipHint label={label}>
            <span className='inline-flex'>
                <Button
                    {...props}
                    aria-label={label}
                    variant='ghost'
                    size='icon-sm'
                    focusableWhenDisabled
                    className='text-muted-foreground data-disabled:pointer-events-none data-disabled:opacity-50'
                />
            </span>
        </TooltipHint>
    );
}
