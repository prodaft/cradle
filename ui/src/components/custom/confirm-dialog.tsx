import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { AlertDialogAction } from '@/components/custom/alert-dialog';
import ActionErrorAlert from '@/components/feedback/action-error-alert';
import {
    AlertDialog,
    AlertDialogAction as AlertDialogButton,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { useAsRef } from '@/hooks/use-as-ref';
import { parseAPIError } from '@/lib/api';
import { toast } from 'sonner';

type ConfirmHandler =
    | {
          /** Runs on confirm; the dialog then closes through `onOpenChange(false)`. */
          onConfirm: () => void;
          onConfirmAsync?: never;
          errorTitle?: never;
      }
    | {
          onConfirm?: never;
          /**
           * Runs on confirm while the dialog stays open. It closes once this resolves; if it
           * rejects, the error shows in the dialog under `errorTitle` and the typed text stays.
           * If the dialog was closed meanwhile, a success is ignored and an error is toasted.
           */
          onConfirmAsync: () => Promise<unknown>;
          errorTitle: string;
      };

type ConfirmDialogProps = ConfirmHandler & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    description: ReactNode;
    title?: ReactNode;
    confirmLabel?: ReactNode;
    variant?: 'destructive' | 'default';
    /** When set, confirming stays disabled until this exact text is typed. */
    confirmPhrase?: string;
};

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
    onConfirmAsync,
    errorTitle,
    title = 'Confirm Deletion',
    confirmLabel = 'Delete',
    variant = 'destructive',
    confirmPhrase,
}: ConfirmDialogProps) {
    const confirmInputId = useId();
    const [typed, setTyped] = useState('');
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [session, setSession] = useState(0);
    const [wasOpen, setWasOpen] = useState(open);
    if (wasOpen !== open) {
        setWasOpen(open);
        if (!open) {
            setTyped('');
            setError(null);
            setSession((s) => s + 1);
        }
    }
    const sessionRef = useAsRef(session);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const confirmAsync = async (run: () => Promise<unknown>, failureTitle: string) => {
        if (pending) return;
        const started = session;
        const isCurrent = () => mountedRef.current && sessionRef.current === started;
        setPending(true);
        setError(null);
        try {
            await run();
            if (isCurrent()) onOpenChange(false);
        } catch (err) {
            const message = (await parseAPIError(err)).detail;
            if (isCurrent()) setError(message);
            else toast.error(failureTitle, { description: message });
        } finally {
            if (mountedRef.current) setPending(false);
        }
    };
    const confirmDisabled = confirmPhrase !== undefined && typed !== confirmPhrase;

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
                {error && errorTitle && (
                    <ActionErrorAlert title={errorTitle} message={error} />
                )}
                <AlertDialogFooter>
                    <AlertDialogCancel variant='outline' size='sm'>
                        Cancel
                    </AlertDialogCancel>
                    {onConfirmAsync && errorTitle ? (
                        <AlertDialogButton
                            variant={variant}
                            size='sm'
                            onClick={() =>
                                void confirmAsync(onConfirmAsync, errorTitle)
                            }
                            aria-busy={pending}
                            disabled={confirmDisabled}
                        >
                            {pending && <Spinner />}
                            {confirmLabel}
                        </AlertDialogButton>
                    ) : (
                        <AlertDialogAction
                            variant={variant}
                            size='sm'
                            onClick={onConfirm}
                            disabled={confirmDisabled}
                        >
                            {confirmLabel}
                        </AlertDialogAction>
                    )}
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
