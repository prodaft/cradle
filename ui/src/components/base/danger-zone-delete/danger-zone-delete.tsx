import { useId, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';

interface DangerZoneDeleteProps {
    label: ReactNode;
    description: ReactNode;
    onClick: () => void;
}

export function DangerZoneDelete({
    label,
    description,
    onClick,
}: DangerZoneDeleteProps) {
    const buttonId = useId();

    return (
        <FieldGroup className='gap-4'>
            <Field orientation='responsive'>
                <FieldContent>
                    <FieldLabel className='text-sm block mb-0.5' htmlFor={buttonId}>
                        {label}
                    </FieldLabel>
                    <FieldDescription>{description}</FieldDescription>
                </FieldContent>
                <Button
                    id={buttonId}
                    type='button'
                    variant='destructive'
                    size='sm'
                    className='self-start md:self-center'
                    onClick={onClick}
                >
                    Delete
                </Button>
            </Field>
        </FieldGroup>
    );
}
