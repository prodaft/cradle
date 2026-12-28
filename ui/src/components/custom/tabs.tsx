import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';

import { cn } from '@/lib/utils';

// shadcn's Tabs turns `orientation` into a data attribute only and never hands it to
// Base UI, so a vertical list still moves with Left/Right, ignores Up/Down and has no
// aria-orientation. This root passes it on, with shadcn's root classes.
function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
    return (
        <TabsPrimitive.Root
            data-slot='tabs'
            className={cn('group/tabs flex gap-2 data-horizontal:flex-col', className)}
            {...props}
        />
    );
}

export { Tabs };
