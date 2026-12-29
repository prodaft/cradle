import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import * as React from 'react';

import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Tooltip, TooltipContent } from '@/components/ui/tooltip';

// The app's one way to put a tooltip on an element (`CopyHint` is the one for copying
// something): the child becomes the trigger (it keeps its own props and children), and an
// optional keyboard shortcut such as 'Ctrl+D' is shown after the label as a KbdGroup. Base
// UI does not wire the tooltip to the trigger for assistive tech, so icon-only children
// still need their own aria-label.
function TooltipHint({
    label,
    shortcut,
    side,
    contentClassName,
    disabled,
    children,
}: {
    label: React.ReactNode;
    shortcut?: string;
    side?: React.ComponentProps<typeof TooltipContent>['side'];
    contentClassName?: string;
    disabled?: boolean;
    children: React.ReactElement;
}) {
    return (
        <Tooltip disabled={disabled}>
            {/* Base UI's trigger rather than shadcn's TooltipTrigger: the latter adds
                data-slot="tooltip-trigger", which overrides the child's own slot that
                shadcn styles key off (e.g. InputGroup's focus ring targets
                data-slot=input-group-control). */}
            <TooltipPrimitive.Trigger render={children} />
            <TooltipContent side={side} className={contentClassName}>
                {label}
                {shortcut && (
                    <KbdGroup>
                        {shortcut.split('+').map((key, index) => (
                            <React.Fragment key={key}>
                                {index > 0 && <span>+</span>}
                                <Kbd>{key}</Kbd>
                            </React.Fragment>
                        ))}
                    </KbdGroup>
                )}
            </TooltipContent>
        </Tooltip>
    );
}

export { TooltipHint };
