import MarkdownEditorDialog from '@/components/base/markdown-editor-dialog/markdown-editor-dialog';
import { TooltipHint } from '@/components/custom/tooltip';
import SectionLoadError from '@/components/feedback/section-load-error';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { isLoadFailure } from '@/lib/api';
import { CradleEditor } from '@/lib/editor/enhancements';
import { logger } from '@/lib/logger';
import { PencilIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
    forwardRef,
    MouseEvent,
    useCallback,
    useImperativeHandle,
    useState,
} from 'react';
import { toast } from 'sonner';

interface Snippet {
    id: string;
    name: string;
    content: string;
}

/** Snippet owner: `null` for system snippets, `'me'` for the current user, or a user's id. */
type SnippetOwner = string | null;

const SNIPPETS_QUERY_KEY = 'owner-snippets';

async function fetchOwnerSnippets(owner: SnippetOwner): Promise<Snippet[]> {
    const result =
        owner === null
            ? await fetchClient.GET('/notes/snippets/system/')
            : owner === 'me'
              ? await fetchClient.GET('/users/me/snippets/')
              : await fetchClient.GET('/users/{user_id}/snippets/', {
                    params: { path: { user_id: owner } },
                });
    if (result.error) throw { response: result.response, error: result.error };
    return (result.data ?? []) as Snippet[];
}

async function createOwnerSnippet(
    owner: SnippetOwner,
    body: { name: string; content: string },
) {
    const result =
        owner === null
            ? await fetchClient.POST('/notes/snippets/system/', { body })
            : owner === 'me'
              ? await fetchClient.POST('/users/me/snippets/', { body })
              : await fetchClient.POST('/users/{user_id}/snippets/', {
                    params: { path: { user_id: owner } },
                    body,
                });
    if (result.error) throw { response: result.response, error: result.error };
    return result.data;
}

interface SnippetListProps {
    userId?: string | null;
    showTitle?: boolean;
    description?: string;
}

export interface SnippetListRef {
    handleAddSnippet: () => void;
}

const SnippetList = forwardRef<SnippetListRef, SnippetListProps>(
    ({ userId = null, showTitle = true, description }, ref) => {
        const [addSnippetDialogOpen, setAddSnippetDialogOpen] = useState(false);
        const [editSnippetDialogOpen, setEditSnippetDialogOpen] = useState(false);
        const [editingSnippet, setEditingSnippet] = useState<Snippet | null>(null);
        const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
        const [deletingSnippet, setDeletingSnippet] = useState<Snippet | null>(null);

        const { data, isLoading, error, failureReason, refetch, isFetching } = useQuery(
            {
                queryKey: [SNIPPETS_QUERY_KEY, userId],
                queryFn: () => fetchOwnerSnippets(userId),
            },
        );
        const snippets = data ?? [];
        const loadError = error ?? failureReason;

        const invalidateEditorSnippets = useCallback(() => {
            CradleEditor.invalidateSnippetsCache();
        }, []);

        const createMutation = useMutation({
            mutationFn: (data: { name: string; content: string }) =>
                createOwnerSnippet(userId, data),
            meta: {
                invalidateQueries: [{ queryKey: [SNIPPETS_QUERY_KEY] }],
                successMessage: 'Snippet created successfully',
            },
            onSuccess: invalidateEditorSnippets,
        });

        const updateMutation = useMutation({
            mutationFn: async ({
                snippetId,
                data,
            }: {
                snippetId: string;
                data: { name: string; content: string };
            }) => {
                const {
                    data: result,
                    error,
                    response,
                } = await fetchClient.PUT('/notes/snippets/{snippet_id}/', {
                    params: { path: { snippet_id: snippetId } },
                    body: data,
                });
                if (error) throw { response, error };
                return result;
            },
            meta: {
                invalidateQueries: [{ queryKey: [SNIPPETS_QUERY_KEY] }],
                successMessage: 'Snippet updated successfully',
            },
            onSuccess: invalidateEditorSnippets,
        });

        const deleteMutation = useMutation({
            mutationFn: async (snippetId: string) => {
                const { error, response } = await fetchClient.DELETE(
                    '/notes/snippets/{snippet_id}/',
                    { params: { path: { snippet_id: snippetId } } },
                );
                if (error) throw { response, error };
            },
            meta: {
                invalidateQueries: [{ queryKey: [SNIPPETS_QUERY_KEY] }],
                successMessage: 'Snippet deleted successfully',
            },
            onSuccess: invalidateEditorSnippets,
        });

        const stopEvent = useCallback((e?: MouseEvent) => {
            if (!e) return;
            e.stopPropagation();
            e.preventDefault();
        }, []);

        const handleAddSnippet = useCallback(
            (e?: MouseEvent) => {
                stopEvent(e);
                setAddSnippetDialogOpen(true);
            },
            [stopEvent],
        );

        useImperativeHandle(ref, () => ({ handleAddSnippet }), [handleAddSnippet]);

        const handleEditSnippet = (snippet: Snippet, e: MouseEvent) => {
            stopEvent(e);
            setEditingSnippet(snippet);
            setEditSnippetDialogOpen(true);
        };

        const handleDeleteSnippet = (snippet: Snippet, e: MouseEvent) => {
            stopEvent(e);
            setDeletingSnippet(snippet);
            setDeleteDialogOpen(true);
        };

        const handleConfirmDelete = async () => {
            if (!deletingSnippet) return;
            try {
                await deleteMutation.mutateAsync(deletingSnippet.id);
                setDeleteDialogOpen(false);
                setDeletingSnippet(null);
            } catch (error) {
                logger.error('Delete snippet failed', error);
            }
        };

        return (
            <div className='w-full pb-2'>
                {/* Header with title and add button */}
                {showTitle && (
                    <div className='flex items-center justify-between mb-3'>
                        <h3 className='text-sm font-semibold text-foreground font-mono tracking-wide'>
                            Note Snippets
                        </h3>
                        <Button onClick={handleAddSnippet} variant='default' size='sm'>
                            <PlusIcon weight='bold' />
                            New Snippet
                        </Button>
                    </div>
                )}

                {description && (
                    <p className='text-sm text-muted-foreground mb-3'>{description}</p>
                )}

                {/* Snippets list */}
                {isLoadFailure(loadError, data) ? (
                    <SectionLoadError
                        title="Couldn't load the snippets"
                        error={loadError}
                        onRetry={() => void refetch()}
                        retrying={isFetching}
                    />
                ) : (
                    <ScrollArea className='max-h-40 border border-border'>
                        {isLoading ? (
                            <div className='p-3 text-center'>
                                <Spinner className='size-10' />
                                <p className='text-sm text-muted-foreground mt-2'>
                                    Loading...
                                </p>
                            </div>
                        ) : snippets.length === 0 ? (
                            <div className='p-3 text-center text-muted-foreground'>
                                <p className='text-sm'>No snippets yet</p>
                            </div>
                        ) : (
                            <div className='divide-y divide-border'>
                                {snippets.map((snippet) => (
                                    <div
                                        key={snippet.id}
                                        className='px-3 py-2 flex items-center justify-between'
                                    >
                                        <div className='font-medium text-sm truncate flex-1 mr-2'>
                                            {snippet.name}
                                        </div>
                                        <div className='flex items-center gap-1'>
                                            <TooltipHint label='Edit snippet'>
                                                <Button
                                                    onClick={(e) =>
                                                        handleEditSnippet(snippet, e)
                                                    }
                                                    variant='ghost'
                                                    size='icon-sm'
                                                    className='hover:bg-muted'
                                                    aria-label='Edit snippet'
                                                >
                                                    <PencilIcon
                                                        className='text-primary'
                                                        weight='bold'
                                                    />
                                                </Button>
                                            </TooltipHint>
                                            <TooltipHint label='Delete snippet'>
                                                <Button
                                                    onClick={(e) =>
                                                        handleDeleteSnippet(snippet, e)
                                                    }
                                                    variant='ghost'
                                                    size='icon-sm'
                                                    className='hover:bg-destructive/10'
                                                    aria-label='Delete snippet'
                                                >
                                                    <TrashIcon
                                                        className='text-destructive'
                                                        weight='bold'
                                                    />
                                                </Button>
                                            </TooltipHint>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </ScrollArea>
                )}
                <MarkdownEditorDialog
                    open={addSnippetDialogOpen}
                    onOpenChange={setAddSnippetDialogOpen}
                    titleEditable={true}
                    description='Edit the markdown content for this snippet.'
                    initialContent=''
                    helpText={
                        <div className='text-sm text-muted-foreground'>
                            You can use CodeMirror snippet format:{' '}
                            <a
                                href='https://codemirror.net/docs/ref/#autocomplete.snippet'
                                target='_blank'
                                rel='noopener noreferrer'
                            >
                                https://codemirror.net/docs/ref/#autocomplete.snippet
                            </a>
                        </div>
                    }
                    onConfirm={async (content: string, title: string) => {
                        if (title.trim() === '') {
                            toast.error('Title is required');
                            throw new Error('Title is required');
                        }
                        if (content.trim() === '') {
                            toast.error('Content is required');
                            throw new Error('Content is required');
                        }
                        try {
                            const snippetData = {
                                name: title.trim(),
                                content: content.trim(),
                            };
                            await createMutation.mutateAsync(snippetData);
                        } catch (error) {
                            logger.error('Create snippet failed', error);
                            throw error;
                        }
                    }}
                />
                {editingSnippet && (
                    <MarkdownEditorDialog
                        open={editSnippetDialogOpen}
                        onOpenChange={(open) => {
                            setEditSnippetDialogOpen(open);
                            if (!open) setEditingSnippet(null);
                        }}
                        title={editingSnippet.name}
                        titleEditable={true}
                        description='Edit the markdown content for this snippet.'
                        initialContent={editingSnippet.content}
                        helpText='You can use CodeMirror snippet format: https://codemirror.net/docs/ref/#autocomplete.snippet'
                        onConfirm={async (content: string, title: string) => {
                            if (title.trim() === '') {
                                toast.error('Title is required');
                                throw new Error('Title is required');
                            }
                            if (content.trim() === '') {
                                toast.error('Content is required');
                                throw new Error('Content is required');
                            }
                            try {
                                const snippetData = {
                                    name: title.trim(),
                                    content: content.trim(),
                                };
                                await updateMutation.mutateAsync({
                                    snippetId: editingSnippet.id,
                                    data: snippetData,
                                });
                            } catch (error) {
                                logger.error('Update snippet failed', error);
                                throw error;
                            }
                        }}
                    />
                )}
                {deletingSnippet && (
                    <AlertDialog
                        open={deleteDialogOpen}
                        onOpenChange={(open) => {
                            setDeleteDialogOpen(open);
                            if (!open) setDeletingSnippet(null);
                        }}
                    >
                        <AlertDialogContent className='sm:max-w-md'>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Confirm Deletion</AlertDialogTitle>
                                <AlertDialogDescription>
                                    Are you sure you want to delete &quot;
                                    {deletingSnippet.name}
                                    &quot;? This action cannot be undone.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel
                                    variant='outline'
                                    size='sm'
                                    disabled={deleteMutation.isPending}
                                >
                                    Cancel
                                </AlertDialogCancel>
                                <Button
                                    variant='destructive'
                                    size='sm'
                                    onClick={handleConfirmDelete}
                                    disabled={deleteMutation.isPending}
                                >
                                    {deleteMutation.isPending
                                        ? 'Deleting...'
                                        : 'Delete'}
                                </Button>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                )}
            </div>
        );
    },
);

SnippetList.displayName = 'SnippetList';

export default SnippetList;
