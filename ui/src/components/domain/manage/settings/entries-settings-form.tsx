import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { Button } from '@/components/ui/button';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { invalidate, queryKeys } from '@/hooks/query';
import { HardDrivesIcon, TrashIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

export default function EntriesSettingsForm() {
    const propagateAccess = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST(
                '/management/actions/{action_name}/',
                { params: { path: { action_name: 'propagate-access-vectors' } } },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiList() },
                ...invalidate(...queryKeys.knowledgeGraph.all()),
            ],
            successMessage: 'Action completed successfully!',
        },
    });

    const deleteHangingArtifacts = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST(
                '/management/actions/{action_name}/',
                { params: { path: { action_name: 'delete-hanging-artifacts' } } },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiList() },
                ...invalidate(...queryKeys.knowledgeGraph.all()),
                ...invalidate(...queryKeys.entities.all()),
            ],
            successMessage: 'Action completed successfully!',
        },
    });

    const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);

    return (
        <div className='flex flex-col gap-6'>
            {/* Actions Section */}
            <div className='flex flex-col gap-4'>
                <div className='space-y-4'>
                    <h3 className='font-semibold text-base'>Actions</h3>
                    <Separator className='mt-4' />
                </div>
                <FieldGroup className='gap-4'>
                    <Field orientation='responsive'>
                        <FieldContent>
                            <FieldLabel className='text-sm block mb-0.5'>
                                Propagate Access Vectors
                            </FieldLabel>
                            <FieldDescription>
                                Update access permissions across all entries
                            </FieldDescription>
                        </FieldContent>
                        <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='self-start md:self-center'
                            onClick={() => propagateAccess.mutate()}
                            disabled={propagateAccess.isPending}
                        >
                            <HardDrivesIcon weight='bold' />
                            {propagateAccess.isPending ? 'Propagating…' : 'Propagate'}
                        </Button>
                    </Field>

                    <Separator />

                    <Field orientation='responsive'>
                        <FieldContent>
                            <FieldLabel className='text-sm block mb-0.5'>
                                Delete Hanging Artifacts
                            </FieldLabel>
                            <FieldDescription>
                                Remove artifacts that are no longer referenced
                            </FieldDescription>
                        </FieldContent>
                        <Button
                            type='button'
                            variant='destructive'
                            size='sm'
                            className='self-start md:self-center'
                            onClick={() => setIsDeleteConfirmOpen(true)}
                            disabled={deleteHangingArtifacts.isPending}
                        >
                            <TrashIcon weight='bold' />
                            {deleteHangingArtifacts.isPending ? 'Deleting…' : 'Delete'}
                        </Button>
                    </Field>
                </FieldGroup>
            </div>
            <ConfirmDialog
                open={isDeleteConfirmOpen}
                onOpenChange={setIsDeleteConfirmOpen}
                title='Delete Hanging Artifacts'
                description='Artifacts that nothing references (no notes, relations or aliases) will be deleted. This action cannot be undone.'
                onConfirm={() => deleteHangingArtifacts.mutate()}
            />
        </div>
    );
}
