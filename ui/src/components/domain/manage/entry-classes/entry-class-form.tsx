import {
    SettingsHeaderActionsPortal,
    SettingsSaveButton,
} from '@/components/base/settings-header-actions/settings-header-actions';
import { AlertDialogAction } from '@/components/custom/alert-dialog';
import { ColorInput } from '@/components/custom/color-input';
import { MultiCombobox } from '@/components/custom/combobox';
import { SelectContent } from '@/components/custom/select';
import {
    entryClassFormat,
    formatOptions,
    typeOptions,
} from '@/components/domain/manage/entry-classes/entry-class-options';
import { useTeamOptions } from '@/components/domain/manage/entry-classes/use-team-options';
import OfflineIndicator from '@/components/feedback/offline-indicator';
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
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroupButton } from '@/components/ui/input-group';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useAuthState } from '@/hooks/auth/use-auth';
import { queryKeys, useNdjsonQuery } from '@/hooks/query';
import { setFormFieldErrors } from '@/lib/api';
import { GoldenRatioColorGenerator } from '@/lib/colors';
import { SelectOption } from '@/types/models';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { $api, fetchClient } from '@services/openapi/client';
import { entryTypeEnumValues, type components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useId, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import * as z from 'zod';

type EntryClass = components['schemas']['EntryClass'];
type EntryClassRequest = components['schemas']['EntryClassRequest'];

const INTERNAL_SUBTYPES = new Set(['alias', 'note', 'file', 'digest', 'enrichment']);

interface EntryClassFormProps {
    /** Subtype of the entry class being edited. */
    id: string;
    /** Called after a save with the saved entry class, whose subtype may have changed. */
    onSaved?: (result: EntryClass) => void;
}

interface ChildOption extends SelectOption<string> {
    value: string;
    label: string;
}

const entryClassSchema = z.object({
    type: z
        .object({
            value: z.enum(entryTypeEnumValues),
            label: z.string().min(1),
        })
        .nullable()
        .refine((val) => val !== null, {
            error: 'Class Type is required',
        }),
    subtype: z.string().min(1, { error: 'Subtype is required' }),
    description: z.string().default(''),
    prefix: z.string().default(''),
    typeFormat: z
        .object({ value: z.string().min(1), label: z.string().min(1) })
        .nullable()
        .default(null),
    regex: z.string().default(''),
    options: z.string().default(''),
    generativeRegex: z.string().default(''),
    color: z.string().regex(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i, {
        error: 'Enter a hex color such as #3b82f6',
    }),
    children: z.array(z.object({ value: z.string(), label: z.string() })).default([]),
    teams: z.array(z.object({ value: z.string(), label: z.string() })).default([]),
});

type EntryClassFormValues = z.infer<typeof entryClassSchema>;

const getEntryClassDefaults = (color: string): EntryClassFormValues => ({
    type: typeOptions[0]!,
    subtype: '',
    description: '',
    prefix: '',
    typeFormat: null,
    regex: '',
    options: '',
    generativeRegex: '',
    color,
    children: [],
    teams: [],
});

function getEntryClassFormFromApi(
    data: EntryClass | null | undefined,
    colorGenerator: GoldenRatioColorGenerator,
): EntryClassFormValues | null {
    if (!data) return null;
    return {
        type: typeOptions.find((o) => o.value === data.type) ?? typeOptions[0]!,
        subtype: data.subtype,
        description: data.description || '',
        prefix: data.prefix || '',
        color: data.color || colorGenerator.nextHexColor(),
        generativeRegex: data.generative_regex || '',
        typeFormat:
            formatOptions.find((o) => o.value === data.format) ?? formatOptions[0]!,
        regex: data.regex || '',
        options: (data.options ?? []).join('\n'),
        children:
            data.children?.map((x) => {
                const c = x as { subtype: string };
                return { value: c.subtype, label: c.subtype };
            }) || [],
        teams:
            data.teams?.map((team) => ({
                value: team.id as string,
                label: team.name,
            })) || [],
    };
}

export default function EntryClassForm({ id, onSaved }: EntryClassFormProps) {
    const formId = useId();
    const { isAdmin } = useAuthState();
    const router = useRouter();
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [confirmText, setConfirmText] = useState('');
    const canDelete = isAdmin && !INTERNAL_SUBTYPES.has(id);
    const colorGenerator = useMemo(() => new GoldenRatioColorGenerator(0.5, 0.65), []);
    const defaultColor = useMemo(() => colorGenerator.nextHexColor(), [colorGenerator]);
    const entryClassDefaults = useMemo(
        () => getEntryClassDefaults(defaultColor),
        [defaultColor],
    );

    const {
        handleSubmit,
        reset,
        watch,
        setValue,
        setError,
        control,
        formState: { isDirty },
    } = useForm<EntryClassFormValues>({
        resolver: zodResolver(entryClassSchema) as any,
        defaultValues: entryClassDefaults,
    });

    const {
        data: entryClass,
        isLoading: isEntryClassLoading,
        isPaused: isEntryClassPaused,
    } = $api.useQuery(
        'get',
        '/entry-classes/{class_subtype}/',
        { params: { path: { class_subtype: id } } },
        {
            meta: { showErrorToast: true },
        },
    );

    const {
        data: entryClasses,
        isLoading: isClassesLoading,
        isPaused: isClassesPaused,
    } = useNdjsonQuery({
        path: '/entry-classes/stream/',
        refetchOnWindowFocus: false,
        meta: { showErrorToast: false, suppressNotification: true },
    });

    const teamOptions = useTeamOptions();

    const childOptions = useMemo<ChildOption[]>(() => {
        const results = entryClasses ?? [];
        return results.map((entry) => ({
            value: entry.subtype,
            label: entry.subtype,
        }));
    }, [entryClasses]);

    useEffect(() => {
        const values = getEntryClassFormFromApi(entryClass, colorGenerator);
        if (!values) return;
        reset(values);
    }, [id, entryClass, colorGenerator, reset]);

    const isPageLoading = isClassesLoading || isEntryClassLoading;
    const isOffline = isEntryClassPaused || isClassesPaused;

    const saveEntryClass = useMutation({
        mutationFn: async (payload: EntryClassRequest) => {
            const { data, error, response } = await fetchClient.PUT(
                '/entry-classes/{class_subtype}/',
                {
                    params: { path: { class_subtype: id } },
                    body: payload,
                },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            successMessage: 'Entry class updated successfully!',
            invalidateQueries: [
                { queryKey: queryKeys.entryClasses.apiList() },
                { queryKey: queryKeys.entryClasses.stream() },
                { queryKey: queryKeys.entryClasses.apiDetail(id) },
                ...queryKeys.entryLists().map((queryKey) => ({ queryKey })),
            ],
        },
        onError: (error) =>
            setFormFieldErrors(error, setError, [
                'type',
                'subtype',
                'description',
                'prefix',
                'color',
                'regex',
                'options',
                'generativeRegex',
            ]),
        onSuccess: (result) => {
            onSaved?.(result);
        },
    });

    const deleteEntryClass = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE(
                '/entry-classes/{class_subtype}/',
                { params: { path: { class_subtype: id } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Entry class deleted successfully',
            invalidateQueries: [
                { queryKey: queryKeys.entryClasses.apiList() },
                { queryKey: queryKeys.entryClasses.stream() },
                ...queryKeys.entryLists().map((queryKey) => ({ queryKey })),
            ],
        },
        onSuccess: () => router.navigate({ to: '/manage/entry-classes' as any }),
    });

    const onSubmit = async (data: EntryClassFormValues) => {
        const payload: EntryClassRequest = {
            generative_regex: data.generativeRegex,
            format: entryClassFormat(data.typeFormat?.value),
            type: data.type?.value ?? 'artifact',
            subtype: data.subtype,
            description: data.description,
            prefix: data.prefix,
            color: data.color,
            regex: data.regex,
            options: data.options.split('\n'),
            child_subtypes: data.children.map((child) => child.value),
            team_ids:
                data.type?.value === 'entity'
                    ? data.teams.map((team) => team.value)
                    : [],
        };
        saveEntryClass.mutate(payload);
    };

    if (isOffline) {
        return (
            <div className='flex items-center justify-center min-h-screen'>
                <div className='w-full max-w-md p-4'>
                    <OfflineIndicator />
                </div>
            </div>
        );
    }

    const watchType = watch('type');
    const watchTypeFormat = watch('typeFormat');
    const isArtifact = watchType?.value === 'artifact';
    const isEntity = watchType?.value === 'entity';
    const isOptionsFormat = watchTypeFormat?.value === 'options';
    const isRegexFormat = watchTypeFormat?.value === 'regex';

    const generateRandomColor = () => {
        setValue('color', colorGenerator.nextHexColor());
    };

    if (isPageLoading) {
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
                    saving={saveEntryClass.isPending}
                    form={formId}
                />
            </SettingsHeaderActionsPortal>
            <form id={formId} onSubmit={handleSubmit(onSubmit)}>
                <div className='flex flex-col gap-6'>
                    {/* Basic Section */}
                    <div className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <h3 className='font-semibold text-base'>
                                Basic Information
                            </h3>
                            <Separator className='mt-4' />
                        </div>
                        <FieldGroup className='gap-4'>
                            <Controller
                                name='type'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel className='text-sm block mb-0.5'>
                                                Class Type
                                                <span className='text-destructive ml-1'>
                                                    *
                                                </span>
                                            </FieldLabel>
                                            <FieldDescription>
                                                Artifact or Entity classification
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError className='text-sm mt-1'>
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <Select
                                            items={typeOptions}
                                            value={field.value?.value || ''}
                                            onValueChange={(value) => {
                                                const option = typeOptions.find(
                                                    (opt) => opt.value === value,
                                                );
                                                field.onChange(
                                                    option
                                                        ? {
                                                              value: option.value,
                                                              label: option.label,
                                                          }
                                                        : typeOptions[0],
                                                );
                                            }}
                                        >
                                            <SelectTrigger
                                                className='self-start md:self-center'
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={
                                                    fieldState.invalid
                                                        ? 'type-error'
                                                        : undefined
                                                }
                                            >
                                                <SelectValue placeholder='Select type' />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {typeOptions.map((option) => (
                                                    <SelectItem
                                                        key={option.value}
                                                        value={option.value}
                                                    >
                                                        {option.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='subtype'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='subtype'
                                                className='text-sm block mb-0.5'
                                            >
                                                Name
                                                <span className='text-destructive ml-1'>
                                                    *
                                                </span>
                                            </FieldLabel>
                                            <FieldDescription>
                                                Unique identifier for this entry class
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError className='text-sm mt-1'>
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='shrink-0 self-start md:self-center'>
                                            <Input
                                                {...field}
                                                id='subtype'
                                                aria-invalid={fieldState.invalid}
                                                aria-describedby={
                                                    fieldState.invalid
                                                        ? 'subtype-error'
                                                        : undefined
                                                }
                                            />
                                        </div>
                                    </Field>
                                )}
                            />
                            <Separator />
                            <Controller
                                name='description'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='vertical'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='description'
                                                className='text-sm block mb-0.5'
                                            >
                                                Description
                                            </FieldLabel>
                                            <FieldDescription className='text-sm mb-2'>
                                                Brief explanation of this entry class
                                            </FieldDescription>
                                        </FieldContent>
                                        <Textarea
                                            {...field}
                                            id='description'
                                            placeholder='Description'
                                            rows={3}
                                            aria-invalid={fieldState.invalid}
                                            aria-describedby={
                                                fieldState.invalid
                                                    ? 'description-error'
                                                    : undefined
                                            }
                                        />
                                        {fieldState.invalid && (
                                            <FieldError className='text-sm mt-1'>
                                                {fieldState.error?.message}
                                            </FieldError>
                                        )}
                                    </Field>
                                )}
                            />

                            <Separator />

                            <Controller
                                name='color'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='entry-class-color'
                                                className='text-sm block mb-0.5'
                                            >
                                                Color
                                                <span className='text-destructive ml-1'>
                                                    *
                                                </span>
                                            </FieldLabel>
                                            <FieldDescription>
                                                Display color for this entry class
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError className='text-sm mt-1'>
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='w-72 shrink-0 self-start md:self-center'>
                                            <ColorInput
                                                id='entry-class-color'
                                                value={field.value}
                                                onChange={field.onChange}
                                                onBlur={field.onBlur}
                                                ref={field.ref}
                                                aria-invalid={fieldState.invalid}
                                            >
                                                <InputGroupButton
                                                    size='icon-xs'
                                                    aria-label='Random color'
                                                    onClick={generateRandomColor}
                                                >
                                                    <ArrowsClockwiseIcon weight='bold' />
                                                </InputGroupButton>
                                            </ColorInput>
                                        </div>
                                    </Field>
                                )}
                            />
                        </FieldGroup>
                    </div>
                    {/* Advanced Section */}
                    <div className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <h3 className='font-semibold text-base'>
                                Advanced Settings
                            </h3>
                            <Separator className='mt-4' />
                        </div>
                        <FieldGroup className='gap-4'>
                            {isEntity && (
                                <>
                                    <Controller
                                        name='prefix'
                                        control={control}
                                        render={({ field, fieldState }) => (
                                            <Field
                                                orientation='responsive'
                                                data-invalid={fieldState.invalid}
                                            >
                                                <FieldContent>
                                                    <FieldLabel
                                                        htmlFor='prefix'
                                                        className='text-sm block mb-0.5'
                                                    >
                                                        Prefix
                                                    </FieldLabel>
                                                    <FieldDescription>
                                                        Prefix used when generating
                                                        entity names
                                                    </FieldDescription>
                                                    {fieldState.invalid && (
                                                        <FieldError className='text-sm mt-1'>
                                                            {fieldState.error?.message}
                                                        </FieldError>
                                                    )}
                                                </FieldContent>
                                                <div className='shrink-0 self-start md:self-center'>
                                                    <Input
                                                        {...field}
                                                        id='prefix'
                                                        aria-invalid={
                                                            fieldState.invalid
                                                        }
                                                        aria-describedby={
                                                            fieldState.invalid
                                                                ? 'prefix-error'
                                                                : undefined
                                                        }
                                                    />
                                                </div>
                                            </Field>
                                        )}
                                    />
                                    <Separator />
                                    <Controller
                                        name='teams'
                                        control={control}
                                        render={({ field, fieldState }) => (
                                            <Field
                                                orientation='responsive'
                                                data-invalid={fieldState.invalid}
                                            >
                                                <FieldContent>
                                                    <FieldLabel
                                                        htmlFor='entry-class-teams'
                                                        className='text-sm block mb-0.5'
                                                    >
                                                        Teams
                                                    </FieldLabel>
                                                    <FieldDescription>
                                                        Only admins and leads of these
                                                        teams can create entities of
                                                        this class. Leave empty to allow
                                                        any team.
                                                    </FieldDescription>
                                                    {fieldState.invalid && (
                                                        <FieldError className='text-sm mt-1'>
                                                            {fieldState.error?.message}
                                                        </FieldError>
                                                    )}
                                                </FieldContent>
                                                <div className='w-64 shrink-0 self-start md:self-center'>
                                                    <MultiCombobox
                                                        value={field.value}
                                                        options={teamOptions}
                                                        placeholder='Any team'
                                                        onChange={field.onChange}
                                                        emptyText='No teams found'
                                                        inputProps={{
                                                            id: 'entry-class-teams',
                                                        }}
                                                    />
                                                </div>
                                            </Field>
                                        )}
                                    />
                                    <Separator />
                                </>
                            )}

                            {isArtifact && (
                                <>
                                    <Controller
                                        name='typeFormat'
                                        control={control}
                                        render={({ field, fieldState }) => (
                                            <Field
                                                orientation='responsive'
                                                data-invalid={fieldState.invalid}
                                            >
                                                <FieldContent>
                                                    <FieldLabel className='text-sm block mb-0.5'>
                                                        Format
                                                    </FieldLabel>
                                                    <FieldDescription>
                                                        Validation format for artifact
                                                        values
                                                    </FieldDescription>
                                                    {fieldState.invalid && (
                                                        <FieldError className='text-sm mt-1'>
                                                            {fieldState.error?.message}
                                                        </FieldError>
                                                    )}
                                                </FieldContent>
                                                <Select
                                                    items={formatOptions}
                                                    value={field.value?.value || ''}
                                                    onValueChange={(value) => {
                                                        const option =
                                                            formatOptions.find(
                                                                (opt) =>
                                                                    opt.value === value,
                                                            );
                                                        field.onChange(
                                                            option
                                                                ? {
                                                                      value: option.value,
                                                                      label: option.label,
                                                                  }
                                                                : null,
                                                        );
                                                    }}
                                                >
                                                    <SelectTrigger
                                                        className='self-start md:self-center'
                                                        aria-invalid={
                                                            fieldState.invalid
                                                        }
                                                        aria-describedby={
                                                            fieldState.invalid
                                                                ? 'typeFormat-error'
                                                                : undefined
                                                        }
                                                    >
                                                        <SelectValue placeholder='Select format' />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {formatOptions.map((option) => (
                                                            <SelectItem
                                                                key={option.value}
                                                                value={option.value}
                                                            >
                                                                {option.label}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </Field>
                                        )}
                                    />
                                    <Separator />

                                    {isOptionsFormat && (
                                        <>
                                            <Controller
                                                name='options'
                                                control={control}
                                                render={({ field, fieldState }) => (
                                                    <Field
                                                        orientation='vertical'
                                                        data-invalid={
                                                            fieldState.invalid
                                                        }
                                                    >
                                                        <FieldContent>
                                                            <FieldLabel
                                                                htmlFor='options'
                                                                className='text-sm block mb-0.5'
                                                            >
                                                                Options
                                                            </FieldLabel>
                                                            <FieldDescription className='text-sm mb-2'>
                                                                Allowed values (one per
                                                                line)
                                                            </FieldDescription>
                                                        </FieldContent>
                                                        <Textarea
                                                            {...field}
                                                            id='options'
                                                            placeholder='Enter possible values separated by newlines.'
                                                            rows={6}
                                                            aria-invalid={
                                                                fieldState.invalid
                                                            }
                                                            aria-describedby={
                                                                fieldState.invalid
                                                                    ? 'options-error'
                                                                    : undefined
                                                            }
                                                        />
                                                        {fieldState.invalid && (
                                                            <FieldError className='text-sm mt-1'>
                                                                {
                                                                    fieldState.error
                                                                        ?.message
                                                                }
                                                            </FieldError>
                                                        )}
                                                    </Field>
                                                )}
                                            />
                                            <Separator />
                                        </>
                                    )}

                                    {isRegexFormat && (
                                        <>
                                            <Controller
                                                name='regex'
                                                control={control}
                                                render={({ field, fieldState }) => (
                                                    <Field
                                                        orientation='vertical'
                                                        data-invalid={
                                                            fieldState.invalid
                                                        }
                                                    >
                                                        <FieldContent>
                                                            <FieldLabel
                                                                htmlFor='regex'
                                                                className='text-sm block mb-0.5'
                                                            >
                                                                Regex
                                                            </FieldLabel>
                                                            <FieldDescription className='text-sm mb-2'>
                                                                Regular expression for
                                                                validation
                                                            </FieldDescription>
                                                        </FieldContent>
                                                        <Textarea
                                                            {...field}
                                                            id='regex'
                                                            placeholder='Enter the regex for the class.'
                                                            rows={3}
                                                            aria-invalid={
                                                                fieldState.invalid
                                                            }
                                                            aria-describedby={
                                                                fieldState.invalid
                                                                    ? 'regex-error'
                                                                    : undefined
                                                            }
                                                        />
                                                        {fieldState.invalid && (
                                                            <FieldError className='text-sm mt-1'>
                                                                {
                                                                    fieldState.error
                                                                        ?.message
                                                                }
                                                            </FieldError>
                                                        )}
                                                    </Field>
                                                )}
                                            />
                                            <Separator />
                                        </>
                                    )}

                                    {!isOptionsFormat && (
                                        <>
                                            <Controller
                                                name='generativeRegex'
                                                control={control}
                                                render={({ field, fieldState }) => (
                                                    <Field
                                                        orientation='responsive'
                                                        data-invalid={
                                                            fieldState.invalid
                                                        }
                                                    >
                                                        <FieldContent>
                                                            <FieldLabel
                                                                htmlFor='generativeRegex'
                                                                className='text-sm block mb-0.5'
                                                            >
                                                                Generative Regex
                                                            </FieldLabel>
                                                            <FieldDescription>
                                                                Regex used to generate
                                                                random sample values
                                                            </FieldDescription>
                                                            {fieldState.invalid && (
                                                                <FieldError className='text-sm mt-1'>
                                                                    {
                                                                        fieldState.error
                                                                            ?.message
                                                                    }
                                                                </FieldError>
                                                            )}
                                                        </FieldContent>
                                                        <div className='w-64 shrink-0 self-start md:self-center'>
                                                            <Input
                                                                {...field}
                                                                id='generativeRegex'
                                                                placeholder='e.g. [A-Z]{3}-[0-9]{4}'
                                                                aria-invalid={
                                                                    fieldState.invalid
                                                                }
                                                                aria-describedby={
                                                                    fieldState.invalid
                                                                        ? 'generativeRegex-error'
                                                                        : undefined
                                                                }
                                                            />
                                                        </div>
                                                    </Field>
                                                )}
                                            />
                                            <Separator />
                                        </>
                                    )}
                                </>
                            )}

                            <Controller
                                name='children'
                                control={control}
                                render={({ field, fieldState }) => (
                                    <Field
                                        orientation='responsive'
                                        data-invalid={fieldState.invalid}
                                    >
                                        <FieldContent>
                                            <FieldLabel
                                                htmlFor='entry-class-children'
                                                className='text-sm block mb-0.5'
                                            >
                                                Children
                                            </FieldLabel>
                                            <FieldDescription>
                                                Entry classes that can be children of
                                                this class
                                            </FieldDescription>
                                            {fieldState.invalid && (
                                                <FieldError className='text-sm mt-1'>
                                                    {fieldState.error?.message}
                                                </FieldError>
                                            )}
                                        </FieldContent>
                                        <div className='w-64 shrink-0 self-start md:self-center'>
                                            <MultiCombobox
                                                value={field.value}
                                                options={childOptions}
                                                placeholder='Select children...'
                                                onChange={field.onChange}
                                                emptyText='No entry classes found'
                                                inputProps={{
                                                    id: 'entry-class-children',
                                                }}
                                            />
                                        </div>
                                    </Field>
                                )}
                            />

                            {canDelete && (
                                <>
                                    <Separator />

                                    <Field orientation='responsive'>
                                        <FieldContent>
                                            <FieldLabel className='text-sm block'>
                                                Delete
                                            </FieldLabel>
                                            <FieldDescription>
                                                Entries of this class are removed. Notes
                                                are kept but lose their links to them.
                                            </FieldDescription>
                                        </FieldContent>
                                        <Button
                                            type='button'
                                            variant='destructive'
                                            size='sm'
                                            className='self-start md:self-center'
                                            onClick={() => setIsDeleteOpen(true)}
                                        >
                                            Delete
                                        </Button>
                                    </Field>
                                </>
                            )}
                        </FieldGroup>
                    </div>
                </div>
            </form>
            {canDelete && (
                <AlertDialog
                    open={isDeleteOpen}
                    onOpenChange={(open) => {
                        setIsDeleteOpen(open);
                        if (!open) setConfirmText('');
                    }}
                >
                    <AlertDialogContent className='sm:max-w-md'>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Delete {id}?</AlertDialogTitle>
                            <AlertDialogDescription>
                                This removes the entry class and its entries. It cannot
                                be undone.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <FieldGroup className='gap-4'>
                            <Field>
                                <FieldLabel htmlFor='confirm-delete-entry-class'>
                                    Type below to confirm
                                </FieldLabel>
                                <Input
                                    id='confirm-delete-entry-class'
                                    type='text'
                                    placeholder={`Type "${id}" to confirm`}
                                    value={confirmText}
                                    onChange={(e) => setConfirmText(e.target.value)}
                                />
                            </Field>
                        </FieldGroup>
                        <AlertDialogFooter>
                            <AlertDialogCancel variant='outline' size='sm'>
                                Cancel
                            </AlertDialogCancel>
                            <AlertDialogAction
                                variant='destructive'
                                size='sm'
                                disabled={
                                    confirmText !== id || deleteEntryClass.isPending
                                }
                                onClick={() => deleteEntryClass.mutate()}
                            >
                                Delete
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}
        </>
    );
}
