import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import startCase from 'lodash/startCase';
import type { ComponentProps } from 'react';
import { StatusIcon, type StatusType } from './status-icon';

interface StatusIconTooltipProps {
    status?: StatusType | null;
    /** Tooltip text (newlines are kept); defaults to the status name. */
    detail?: string | null;
    side?: ComponentProps<typeof TooltipContent>['side'];
}

/**
 * Status icon with a tooltip showing the status detail (e.g. an error message) or name.
 */
export function StatusIconTooltip({ status, detail, side }: StatusIconTooltipProps) {
    if (!status) return null;

    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span className='inline-flex items-center align-middle flex-shrink-0' />
                }
            >
                <StatusIcon status={status} />
            </TooltipTrigger>
            <TooltipContent side={side} className='whitespace-pre-line'>
                {detail || startCase(status)}
            </TooltipContent>
        </Tooltip>
    );
}
