import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import * as React from 'react';

import { TooltipHint } from '@/components/custom/tooltip';
import {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from '@/components/ui/input-group';

// A password input with a show/hide button. It tracks visibility itself unless `visible`
// and `onVisibleChange` are passed, e.g. to reveal a generated password. `actions` are
// extra InputGroupButtons placed before the show/hide button. `subject` names what is
// hidden in the button's label, for secrets that are not passwords.
function PasswordInput({
    visible,
    onVisibleChange,
    actions,
    subject = 'password',
    ...props
}: Omit<React.ComponentProps<typeof InputGroupInput>, 'type'> & {
    visible?: boolean;
    onVisibleChange?: (visible: boolean) => void;
    actions?: React.ReactNode;
    subject?: string;
}) {
    const [internalVisible, setInternalVisible] = React.useState(false);
    const isVisible = visible ?? internalVisible;
    const label = isVisible ? `Hide ${subject}` : `Show ${subject}`;

    return (
        <InputGroup>
            <InputGroupInput {...props} type={isVisible ? 'text' : 'password'} />
            <InputGroupAddon align='inline-end'>
                {actions}
                <TooltipHint label={label}>
                    <InputGroupButton
                        type='button'
                        onClick={() => {
                            setInternalVisible(!isVisible);
                            onVisibleChange?.(!isVisible);
                        }}
                        aria-label={label}
                        aria-pressed={isVisible}
                    >
                        {isVisible ? (
                            <EyeSlashIcon className='size-4' weight='bold' />
                        ) : (
                            <EyeIcon className='size-4' weight='bold' />
                        )}
                    </InputGroupButton>
                </TooltipHint>
            </InputGroupAddon>
        </InputGroup>
    );
}

export { PasswordInput };
