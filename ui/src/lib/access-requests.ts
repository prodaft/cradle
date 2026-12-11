import { toast } from 'sonner';

/** What an access request did. */
export interface AccessRequestAnswer {
    sent: boolean;
    detail?: string;
}

/**
 * Read an access request's response: 201 when it was sent, 200 with the reason when nothing
 * was sent. The reason is shown here as an info toast; a 201's detail is left to the global
 * success toast.
 */
export function readAccessRequestAnswer({
    data,
    error,
    response,
}: {
    data?: unknown;
    error?: unknown;
    response: Response;
}): AccessRequestAnswer {
    if (error) throw { response, error };
    const detail = (data as { detail?: string } | undefined)?.detail;
    if (response.status === 201) return { sent: true, detail };
    if (detail) toast.info(detail);
    return { sent: false };
}
