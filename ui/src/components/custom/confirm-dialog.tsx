import { useId, useState, type ReactNode } from 'react';

import { AlertDialogAction } from '@/components/custom/alert-dialog';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface ConfirmDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    description: ReactNode;
    /** Runs on confirm; the dialog then closes through `onOpenChange(false)`. */
    onConfirm: () => void;
    title?: ReactNode;
    confirmLabel?: ReactNode;
    variant?: 'destructive' | 'default';
    /** When set, confirming stays disabled until this exact text is typed. */
    confirmPhrase?: string;
}

/**
 * Confirmation alert dialog, set up for deletion by default ("Confirm Deletion"), with
 * an optional type-to-confirm field. The typed text is cleared whenever the dialog
 * closes.
 */
export function ConfirmDialog({
    open,
    onOpenChange,
    description,
    onConfirm,
    title = 'Confirm Deletion',
    confirmLabel = 'Delete',
    variant = 'destructive',
    confirmPhrase,
}: ConfirmDialogProps) {
    const confirmInputId = useId();
    const [typed, setTyped] = useState('');
    const [wasOpen, setWasOpen] = useState(open);
    if (wasOpen !== open) {
        setWasOpen(open);
        if (!open) setTyped('');
    }

    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent className='sm:max-w-md'>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>{description}</AlertDialogDescription>
                </AlertDialogHeader>
                {confirmPhrase !== undefined && (
                    <FieldGroup className='gap-4'>
                        <Field>
                            <FieldLabel htmlFor={confirmInputId}>
                                Type below to confirm
                            </FieldLabel>
                            <Input
                                id={confirmInputId}
                                type='text'
                                placeholder={`Type "${confirmPhrase}" to confirm`}
                                value={typed}
                                onChange={(e) => setTyped(e.target.value)}
                            />
                        </Field>
                    </FieldGroup>
                )}
                <AlertDialogFooter>
                    <AlertDialogCancel variant='outline' size='sm'>
                        Cancel
                    </AlertDialogCancel>
                    <AlertDialogAction
                        variant={variant}
                        size='sm'
                        onClick={onConfirm}
                        disabled={
                            confirmPhrase !== undefined && typed !== confirmPhrase
                        }
                    >
                        {confirmLabel}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
