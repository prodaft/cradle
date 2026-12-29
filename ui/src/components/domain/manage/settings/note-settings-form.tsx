import {
    SettingsHeaderActionsPortal,
    SettingsSaveButton,
} from '@/components/base/settings-header-actions/settings-header-actions';
import SnippetList, {
    SnippetListRef,
} from '@/components/base/snippet-list/snippet-list';
import SectionLoadError from '@/components/feedback/section-load-error';
import { Button } from '@/components/ui/button';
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
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { invalidate, queryKeys } from '@/hooks/query';
import { setFormFieldErrors } from '@/lib/api';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowClockwiseIcon, PlusIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import * as z from 'zod';

type SystemSettings = components['schemas']['SystemSettings'];

const noteSettingsSchema = z.object({
    minEntries: z.coerce.number().min(1, { error: 'Must be at least 1' }),
    minEntities: z.coerce.number().min(1, { error: 'Must be at least 1' }),
    maxCliqueSize: z.coerce.number().min(1, { error: 'Must be at least 1' }),
    allowDynamicEntryClassCreation: z.boolean().default(false),
    allowSharing: z.boolean().default(true),
});

type NoteSettingsFormData = z.infer<typeof noteSettingsSchema>;

const NOTE_SETTINGS_DEFAULTS: NoteSettingsFormData = {
    minEntries: 2,
    minEntities: 1,
    maxCliqueSize: 4,
    allowDynamicEntryClassCreation: false,
    allowSharing: true,
};

function getNoteSettingsFromApi(
    settings: SystemSettings | null | undefined,
): NoteSettingsFormData | null {
    if (!settings?.notes) return null;
    const n = settings.notes;
    return {
        minEntries: Math.max(1, n.min_entries ?? NOTE_SETTINGS_DEFAULTS.minEntries),
        minEntities: Math.max(1, n.min_entities ?? NOTE_SETTINGS_DEFAULTS.minEntities),
        maxCliqueSize: Math.max(
            1,
            n.max_clique_size ?? NOTE_SETTINGS_DEFAULTS.maxCliqueSize,
        ),
        allowDynamicEntryClassCreation: n.allow_dynamic_entry_class_creation ?? false,
        allowSharing: n.allow_sharing ?? true,
    };
}

export default function NoteSettingsForm() {
    const formId = useId();
    const snippetListRef = useRef<SnippetListRef>(null);

    const {
        handleSubmit,
        reset,
        setError,
        control,
        formState: { isDirty },
    } = useForm<NoteSettingsFormData>({
        resolver: zodResolver(noteSettingsSchema) as any,
        defaultValues: NOTE_SETTINGS_DEFAULTS,
    });

    const {
        data: settings,
        isPending,
        error,
        failureReason,
        refetch,
        isFetching,
    } = $api.useQuery('get', '/management/settings/', undefined, {
        refetchOnWindowFocus: false,
    });
    const loadError = error ?? failureReason;

    const saveSettings = useMutation({
        mutationFn: async (values: NoteSettingsFormData) => {
            const { error, response } = await fetchClient.PATCH(
                '/management/settings/',
                {
                    body: {
                        notes: {
                            min_entries: values.minEntries,
                            min_entities: values.minEntities,
                            max_clique_size: values.maxCliqueSize,
                            allow_dynamic_entry_class_creation:
                                values.allowDynamicEntryClassCreation,
                            allow_sharing: values.allowSharing,
                        },
                    },
                },
            );
            if (error) throw { response, error };
        },
        meta: {
            invalidateQueries: invalidate(queryKeys.management.settings()),
            successMessage: 'Settings updated successfully!',
        },
        onSuccess: (_, variables) => {
            reset(variables);
        },
        onError: (error) => {
            setFormFieldErrors(
                error,
                setError,
                [
                    'minEntries',
                    'minEntities',
                    'maxCliqueSize',
                    'allowDynamicEntryClassCreation',
                    'allowSharing',
                ],
                'notes.',
            );
        },
    });

    const relinkNotes = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST('/notes/relink/', {
                body: undefined,
            });
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [{ queryKey: queryKeys.notes.apiList() }],
            successMessage: 'Action completed successfully!',
        },
    });

    useEffect(() => {
        const values = getNoteSettingsFromApi(settings);
        if (!values) return;
        reset(values);
    }, [settings, reset]);

    const onSubmit = (values: NoteSettingsFormData) => saveSettings.mutate(values);

    if (!settings && loadError) {
        return (
            <SectionLoadError
                title="Couldn't load note settings"
                error={loadError}
                onRetry={refetch}
                retrying={isFetching}
            />
        );
    }

    if (isPending) {
        return (
            <div className='flex items-center justify-center min-h-screen text-foreground'>
                <Spinner className='size-10' />
            </div>
        );
    }

    return (
        <>
            <SettingsHeaderActionsPortal>
                <SettingsSaveButton
                    isDirty={isDirty}
                    saving={saveSettings.isPending}
                    form={formId}
                />
            </SettingsHeaderActionsPortal>
            <form id={formId} onSubmit={handleSubmit(onSubmit)}>
                <div className='flex flex-col gap-6'>
                    <div className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <h4 className='font-semibold text-base'>General</h4>
                            <Separator className='mt-4' />
                        </div>
                        <FieldGroup className='gap-4'>
                            <Controller
                                name='minEntries'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='minEntries'
                                                className='text-sm block mb-0.5'
                                            >
                                                Minimum Entries
                                            </FieldLabel>
                                            <FieldDescription>
                                                Minimum number of entries required in a
                                                note
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError
                                                    id='minEntries-error'
                                                    className='text-sm mt-1'
                                                >
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='w-64 shrink-0 self-start md:self-center'>
                                            <Input
                                                {...field}
                                                id='minEntries'
                                                type='number'
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={
                                                    fieldState.invalid
                                                        ? 'minEntries-error'
                                                        : undefined
                                                }
                                            />
                                        </div>
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='minEntities'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='minEntities'
                                                className='text-sm block mb-0.5'
                                            >
                                                Minimum Entities
                                            </FieldLabel>
                                            <FieldDescription>
                                                Minimum number of entities required in a
                                                note
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError
                                                    id='minEntities-error'
                                                    className='text-sm mt-1'
                                                >
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='w-64 shrink-0 self-start md:self-center'>
                                            <Input
                                                {...field}
                                                id='minEntities'
                                                type='number'
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={
                                                    fieldState.invalid
                                                        ? 'minEntities-error'
                                                        : undefined
                                                }
                                            />
                                        </div>
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='maxCliqueSize'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='maxCliqueSize'
                                                className='text-sm block mb-0.5'
                                            >
                                                Maximum Clique Size
                                            </FieldLabel>
                                            <FieldDescription>
                                                Sections of a note are linked together
                                                as one group while they have at most
                                                this many links in total
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError
                                                    id='maxCliqueSize-error'
                                                    className='text-sm mt-1'
                                                >
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='w-64 shrink-0 self-start md:self-center'>
                                            <Input
                                                {...field}
                                                id='maxCliqueSize'
                                                type='number'
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={
                                                    fieldState.invalid
                                                        ? 'maxCliqueSize-error'
                                                        : undefined
                                                }
                                            />
                                        </div>
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='allowDynamicEntryClassCreation'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='allowDynamicEntryClassCreation'
                                                className='text-sm block mb-0.5'
                                            >
                                                Dynamic Entry Class Creation
                                            </FieldLabel>
                                            <FieldDescription>
                                                Allow automatic creation of new entry
                                                classes
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError
                                                    id='allowDynamicEntryClassCreation-error'
                                                    className='text-sm mt-1'
                                                >
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <Switch
                                            id='allowDynamicEntryClassCreation'
                                            name={field.name}
                                            checked={field.value}
                                            onCheckedChange={field.onChange}
                                            className='self-start md:self-center'
                                            aria-invalid={fieldState.invalid}
                                            aria-describedby={
                                                fieldState.invalid
                                                    ? 'allowDynamicEntryClassCreation-error'
                                                    : undefined
                                            }
                                        />
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='allowSharing'
                                control={control}
                                render={({ field }) => (
                                    <Field orientation='responsive'>
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='allowSharing'
                                                className='text-sm block mb-0.5'
                                            >
                                                Note Sharing
                                            </FieldLabel>
                                            <FieldDescription>
                                                Let authors share their drafts through
                                                links. While off, links stop working and
                                                shared drafts are visible only to their
                                                authors
                                            </FieldDescription>
                                        </FieldContent>
                                        <Switch
                                            id='allowSharing'
                                            name={field.name}
                                            checked={field.value}
                                            onCheckedChange={field.onChange}
                                            className='self-start md:self-center'
                                        />
                                    </Field>
                                )}
                            />
                        </FieldGroup>
                    </div>
                    <div className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <h4 className='font-semibold text-base'>Global Snippets</h4>
                            <Separator className='mt-4' />
                        </div>
                        <FieldGroup className='gap-4'>
                            <Field orientation='responsive'>
                                <FieldContent>
                                    <FieldLabel className='text-sm block mb-0.5'>
                                        Global Snippets
                                    </FieldLabel>
                                    <FieldDescription>
                                        Reusable text blocks available to all users
                                    </FieldDescription>
                                </FieldContent>
                                <Button
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    className='self-start md:self-center'
                                    onClick={() => {
                                        snippetListRef.current?.handleAddSnippet();
                                    }}
                                >
                                    <PlusIcon weight='bold' />
                                    New Snippet
                                </Button>
                            </Field>
                        </FieldGroup>
                        <SnippetList
                            ref={snippetListRef}
                            userId={null}
                            showTitle={false}
                        />
                    </div>
                    <div className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <h4 className='font-semibold text-base'>Actions</h4>
                            <Separator className='mt-4' />
                        </div>
                        <FieldGroup className='gap-4'>
                            <Field orientation='responsive'>
                                <FieldContent>
                                    <FieldLabel className='text-sm block mb-0.5'>
                                        Relink All Notes
                                    </FieldLabel>
                                    <FieldDescription>
                                        Regenerate the links of all notes except drafts,
                                        based on current entries
                                    </FieldDescription>
                                </FieldContent>
                                <Button
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    className='self-start md:self-center'
                                    disabled={relinkNotes.isPending}
                                    onClick={() => relinkNotes.mutate()}
                                >
                                    <ArrowClockwiseIcon weight='bold' />
                                    Relink
                                </Button>
                            </Field>
                        </FieldGroup>
                    </div>
                </div>
            </form>
        </>
    );
}
