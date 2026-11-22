import { SelectContent } from '@/components/custom/select';
import { ACCESS_OPTIONS } from '@/components/domain/manage/access-options';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CopyIcon, LinkIcon, TrashIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

type AccessLevel = components['schemas']['AccessTypeEnum'];
type ShareLevel = Exclude<AccessLevel, 'none'>;

const SHARE_OPTIONS = ACCESS_OPTIONS.filter(
    (option): option is (typeof ACCESS_OPTIONS)[number] & { value: ShareLevel } =>
        option.value !== 'none',
);

const accessLabel = (access: AccessLevel) =>
    SHARE_OPTIONS.find((option) => option.value === access)?.label ?? access;

export function shareLinkUrl(noteId: string, token: string): string {
    const url = new URL(`/notes/${noteId}`, window.location.origin);
    url.searchParams.set('share', token);
    return url.toString();
}

interface ShareNoteDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    noteId: string;
}

/**
 * Share a fleeting note through secret links, read-only or read-write. Sharing by link
 * instead of picking users keeps authors from browsing who has an account.
 */
export default function ShareNoteDialog({
    open,
    onOpenChange,
    noteId,
}: ShareNoteDialogProps) {
    const queryClient = useQueryClient();
    const [newAccess, setNewAccess] = useState<ShareLevel>('read');

    useEffect(() => {
        if (!open) setNewAccess('read');
    }, [open]);

    const enabled = open && !!noteId;
    const path = { params: { path: { note_id: noteId } } };
    const sharesQuery = $api.queryOptions('get', '/notes/{note_id}/shares/', path, {
        enabled,
    });
    const linksQuery = $api.queryOptions('get', '/notes/{note_id}/share-links/', path, {
        enabled,
    });
    const { data: shares, isPending: sharesPending } = useQuery(sharesQuery);
    const { data: links, isPending: linksPending } = useQuery(linksQuery);

    const copyLink = async (token: string) => {
        try {
            await navigator.clipboard.writeText(shareLinkUrl(noteId, token));
            toast.success('Link copied');
        } catch {
            toast.error('Could not copy the link.');
        }
    };

    const createLink = useMutation({
        mutationFn: async (accessType: ShareLevel) => {
            const { data, error, response } = await fetchClient.POST(
                '/notes/{note_id}/share-links/',
                { ...path, body: { access_type: accessType } },
            );
            if (error) throw { response, error };
            return data;
        },
        onSuccess: (link) => {
            void queryClient.invalidateQueries({ queryKey: linksQuery.queryKey });
            void copyLink(link.token as string);
        },
    });

    const revokeLink = useMutation({
        mutationFn: async (linkId: string) => {
            const { error, response } = await fetchClient.DELETE(
                '/notes/{note_id}/share-links/{link_id}/',
                { params: { path: { note_id: noteId, link_id: linkId } } },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Link revoked' },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: linksQuery.queryKey });
        },
    });

    const setShare = useMutation({
        mutationFn: async ({
            userId,
            accessType,
        }: {
            userId: string;
            accessType: AccessLevel;
        }) => {
            const { error, response } = await fetchClient.PUT(
                '/notes/{note_id}/shares/{user_id}/',
                {
                    params: { path: { note_id: noteId, user_id: userId } },
                    body: { access_type: accessType },
                },
            );
            if (error) throw { response, error };
        },
        meta: { successMessage: 'Sharing updated' },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: sharesQuery.queryKey });
        },
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className='sm:max-w-lg'>
                <DialogHeader>
                    <DialogTitle>Share note</DialogTitle>
                    <DialogDescription>
                        Create a link and send it to the people who should see this
                        fleeting note. Anyone signed in who opens the link gets its
                        access. Sharing ends when the note is published.
                    </DialogDescription>
                </DialogHeader>
                <div className='flex items-center gap-2'>
                    <Select
                        items={SHARE_OPTIONS}
                        value={newAccess}
                        onValueChange={(access) =>
                            access && setNewAccess(access as ShareLevel)
                        }
                    >
                        <SelectTrigger className='flex-1'>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {SHARE_OPTIONS.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                    {option.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Button
                        disabled={createLink.isPending}
                        onClick={() => createLink.mutate(newAccess)}
                        data-testid='share-note-submit'
                    >
                        {createLink.isPending ? (
                            <Spinner />
                        ) : (
                            <LinkIcon weight='bold' />
                        )}
                        Create link
                    </Button>
                </div>
                <div className='flex flex-col gap-1'>
                    <span className='text-sm font-medium'>Active links</span>
                    {linksPending ? (
                        <div className='flex justify-center py-4'>
                            <Spinner />
                        </div>
                    ) : !links?.length ? (
                        <p className='text-sm text-muted-foreground py-2'>
                            No active links.
                        </p>
                    ) : (
                        <ul className='flex flex-col divide-y divide-border'>
                            {links.map((link) => (
                                <li
                                    key={link.id}
                                    className='flex items-center gap-2 py-1.5'
                                >
                                    <span className='flex-1 truncate text-sm'>
                                        {accessLabel(link.access_type ?? 'read')} link
                                        <span className='text-muted-foreground'>
                                            {' · created '}
                                            {new Date(
                                                link.created_at as string,
                                            ).toLocaleString()}
                                        </span>
                                    </span>
                                    <Tooltip>
                                        <TooltipTrigger
                                            render={
                                                <Button
                                                    variant='ghost'
                                                    size='icon-sm'
                                                    onClick={() =>
                                                        void copyLink(
                                                            link.token as string,
                                                        )
                                                    }
                                                />
                                            }
                                        >
                                            <CopyIcon weight='bold' />
                                        </TooltipTrigger>
                                        <TooltipContent>Copy link</TooltipContent>
                                    </Tooltip>
                                    <Tooltip>
                                        <TooltipTrigger
                                            render={
                                                <Button
                                                    variant='ghost'
                                                    size='icon-sm'
                                                    disabled={revokeLink.isPending}
                                                    onClick={() =>
                                                        revokeLink.mutate(
                                                            link.id as string,
                                                        )
                                                    }
                                                />
                                            }
                                        >
                                            <TrashIcon weight='bold' />
                                        </TooltipTrigger>
                                        <TooltipContent>
                                            Revoke link (people who joined keep access)
                                        </TooltipContent>
                                    </Tooltip>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className='flex flex-col gap-1'>
                    <span className='text-sm font-medium'>Shared with</span>
                    {sharesPending ? (
                        <div className='flex justify-center py-4'>
                            <Spinner />
                        </div>
                    ) : !shares?.length ? (
                        <p className='text-sm text-muted-foreground py-2'>
                            Nobody has joined yet. Only you can see this note.
                        </p>
                    ) : (
                        <ul className='flex flex-col divide-y divide-border'>
                            {shares.map((item) => (
                                <li
                                    key={item.user.id}
                                    className='flex items-center gap-2 py-1.5'
                                >
                                    <span className='flex-1 truncate text-sm'>
                                        {item.user.username}
                                    </span>
                                    <Select
                                        items={SHARE_OPTIONS}
                                        value={item.access_type}
                                        onValueChange={(access) =>
                                            access &&
                                            access !== item.access_type &&
                                            setShare.mutate({
                                                userId: item.user.id as string,
                                                accessType: access as ShareLevel,
                                            })
                                        }
                                        disabled={setShare.isPending}
                                    >
                                        <SelectTrigger size='sm' className='w-[130px]'>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {SHARE_OPTIONS.map((option) => (
                                                <SelectItem
                                                    key={option.value}
                                                    value={option.value}
                                                >
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Tooltip>
                                        <TooltipTrigger
                                            render={
                                                <Button
                                                    variant='ghost'
                                                    size='icon-sm'
                                                    disabled={setShare.isPending}
                                                    onClick={() =>
                                                        setShare.mutate({
                                                            userId: item.user
                                                                .id as string,
                                                            accessType: 'none',
                                                        })
                                                    }
                                                />
                                            }
                                        >
                                            <TrashIcon weight='bold' />
                                        </TooltipTrigger>
                                        <TooltipContent>Stop sharing</TooltipContent>
                                    </Tooltip>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    );
}
