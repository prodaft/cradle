import { Toolbar } from '@base-ui/react/toolbar';
import * as React from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/button';
import { useAsRef } from '@/hooks/use-as-ref';
import { cn } from '@/lib/utils';

type ToolbarButtonProps = Omit<Toolbar.Button.Props, 'className'> & {
    className?: string;
};
type ToolbarSeparatorProps = Omit<Toolbar.Separator.Props, 'className'> & {
    className?: string;
};

const CloseContext = React.createContext<() => void>(() => {});

interface ActionBarProps extends Omit<Toolbar.Root.Props, 'className'> {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    className?: string;
}

/**
 * Floating toolbar for bulk actions on selected rows. Arrow keys move between its
 * buttons. Escape, the close button and any item close it.
 */
function ActionBar({ open, onOpenChange, className, ...props }: ActionBarProps) {
    const onOpenChangeRef = useAsRef(onOpenChange);
    const close = React.useCallback(
        () => onOpenChangeRef.current(false),
        [onOpenChangeRef],
    );
    // Portals need document.body, which the server render does not have.
    const [mounted, setMounted] = React.useState(false);
    React.useEffect(() => setMounted(true), []);

    React.useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') close();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [open, close]);

    if (!open || !mounted) return null;

    return createPortal(
        <CloseContext.Provider value={close}>
            <Toolbar.Root
                data-slot='action-bar'
                className={cn(
                    'fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-card px-2 py-1.5 shadow-lg outline-none',
                    'animate-in fade-in-0 zoom-in-95 slide-in-from-bottom-4 duration-250 [animation-timing-function:cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none',
                    className,
                )}
                {...props}
            />
        </CloseContext.Provider>,
        document.body,
    );
}

function ActionBarSelection({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot='action-bar-selection'
            className={cn(
                'flex items-center gap-1 rounded-sm border px-2 py-1 font-medium text-sm tabular-nums',
                className,
            )}
            {...props}
        />
    );
}

function ActionBarGroup({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <Toolbar.Group
            data-slot='action-bar-group'
            className={cn('flex items-center gap-2', className)}
            {...props}
        />
    );
}

/** Runs `onClick`, then closes the bar unless the handler called preventDefault. */
function ActionBarItem({
    onClick,
    className,
    ...props
}: Omit<ToolbarButtonProps, 'render'>) {
    const close = React.useContext(CloseContext);
    return (
        <Toolbar.Button
            data-slot='action-bar-item'
            // A disabled toolbar button stays focusable, so it has no `disabled` attribute
            // for the Button's own disabled styles to match.
            className={cn(
                'data-disabled:pointer-events-none data-disabled:opacity-50',
                className,
            )}
            render={<Button type='button' variant='secondary' size='sm' />}
            onClick={(event) => {
                onClick?.(event);
                if (!event.defaultPrevented) close();
            }}
            {...props}
        />
    );
}

function ActionBarClose({ className, onClick, ...props }: ToolbarButtonProps) {
    const close = React.useContext(CloseContext);
    return (
        <Toolbar.Button
            type='button'
            data-slot='action-bar-close'
            className={cn(
                "opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none [&_svg:not([class*='size-'])]:size-3.5 [&_svg]:pointer-events-none [&_svg]:shrink-0",
                className,
            )}
            onClick={(event) => {
                onClick?.(event);
                if (!event.defaultPrevented) close();
            }}
            {...props}
        />
    );
}

function ActionBarSeparator({ className, ...props }: ToolbarSeparatorProps) {
    return (
        <Toolbar.Separator
            data-slot='action-bar-separator'
            className={cn('h-6 w-px bg-border', className)}
            {...props}
        />
    );
}

export {
    ActionBar,
    ActionBarClose,
    ActionBarGroup,
    ActionBarItem,
    ActionBarSelection,
    ActionBarSeparator,
};
