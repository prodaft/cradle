import {
    SettingsHeaderActionsPortal,
    SettingsSaveButton,
} from '@/components/base/settings-header-actions/settings-header-actions';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { invalidate, queryKeys } from '@/hooks/query';
import { setFormFieldErrors } from '@/lib/api';
import { zodResolver } from '@hookform/resolvers/zod';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { teamSchema, type TeamFormData } from './team-fields';

type Team = components['schemas']['Team'];

interface TeamFormProps {
    team: Team & { id: string };
}

export default function TeamForm({ team }: TeamFormProps) {
    const canManage = !!team.can_manage;

    const {
        control,
        handleSubmit,
        reset,
        setError,
        formState: { isDirty, isSubmitting },
    } = useForm<TeamFormData>({
        resolver: zodResolver(teamSchema) as any,
        defaultValues: { name: team.name, description: team.description ?? '' },
    });

    useEffect(() => {
        reset({ name: team.name, description: team.description ?? '' });
    }, [team.name, team.description, reset]);

    const updateTeam = useMutation({
        mutationFn: async (body: TeamFormData) => {
            const { data, error, response } = await fetchClient.PATCH(
                '/teams/{team_id}/',
                { params: { path: { team_id: team.id } }, body },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            successMessage: 'Team updated successfully',
            invalidateQueries: invalidate(...queryKeys.teams.all()),
        },
        onSuccess: (saved) =>
            reset({ name: saved.name, description: saved.description ?? '' }),
    });

    const save = handleSubmit(async (values) => {
        try {
            await updateTeam.mutateAsync(values);
        } catch (error) {
            setFormFieldErrors(error, setError, ['name']);
        }
    });

    return (
        <>
            {canManage && (
                <SettingsHeaderActionsPortal>
                    <SettingsSaveButton
                        isDirty={isDirty}
                        saving={isSubmitting}
                        onSave={save}
                    />
                </SettingsHeaderActionsPortal>
            )}
            <form onSubmit={save}>
                <FieldGroup className='gap-4'>
                    <Controller
                        name='name'
                        control={control}
                        render={({ field, fieldState }) => (
                            <Field
                                orientation='responsive'
                                data-invalid={fieldState.invalid}
                            >
                                <FieldContent>
                                    <FieldLabel
                                        htmlFor='name'
                                        className='text-sm block'
                                    >
                                        Name
                                    </FieldLabel>
                                    <FieldDescription>
                                        Unique name for this team
                                    </FieldDescription>
                                    {fieldState.invalid && (
                                        <FieldError className='text-sm mt-1'>
                                            {fieldState.error?.message}
                                        </FieldError>
                                    )}
                                </FieldContent>
                                <div className='w-64 shrink-0 self-start md:self-center'>
                                    <Input
                                        {...field}
                                        id='name'
                                        placeholder='Name'
                                        disabled={!canManage}
                                        aria-invalid={fieldState.invalid}
                                    />
                                </div>
                            </Field>
                        )}
                    />

                    <Separator />

                    <Controller
                        name='description'
                        control={control}
                        render={({ field }) => (
                            <Field>
                                <FieldContent>
                                    <FieldLabel
                                        htmlFor='description'
                                        className='text-sm block mb-0.5'
                                    >
                                        Description
                                    </FieldLabel>
                                    <FieldDescription className='text-sm mb-2'>
                                        What does this team work on?
                                    </FieldDescription>
                                </FieldContent>
                                <Textarea
                                    {...field}
                                    id='description'
                                    placeholder='Description'
                                    rows={4}
                                    disabled={!canManage}
                                />
                            </Field>
                        )}
                    />
                </FieldGroup>
            </form>
        </>
    );
}
