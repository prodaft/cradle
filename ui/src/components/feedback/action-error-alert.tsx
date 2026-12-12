import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { WarningCircleIcon } from '@phosphor-icons/react';

interface ActionErrorAlertProps {
    /** What failed, e.g. "Could not create user". */
    title: string;
    /** The error's message; may span several lines, such as a list of password rules. */
    message: string;
}

/** Why an action in a dialog or form failed, shown in place so the input is kept. */
export default function ActionErrorAlert({ title, message }: ActionErrorAlertProps) {
    return (
        <Alert variant='destructive' className='shrink-0'>
            <WarningCircleIcon />
            <AlertTitle>{title}</AlertTitle>
            <AlertDescription className='whitespace-pre-line'>
                {message}
            </AlertDescription>
        </Alert>
    );
}
