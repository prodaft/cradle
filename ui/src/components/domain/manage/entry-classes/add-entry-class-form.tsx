import { ColorInput } from '@/components/custom/color-input';
import { MultiCombobox, type ComboboxOption } from '@/components/custom/combobox';
import { SelectContent } from '@/components/custom/select';
import {
    entryClassFormat,
    formatOptions,
    typeOptions,
} from '@/components/domain/manage/entry-classes/entry-class-options';
import { useTeamOptions } from '@/components/domain/manage/entry-classes/use-team-options';
import ActionErrorAlert from '@/components/feedback/action-error-alert';
import { Button } from '@/components/ui/button';
import { DialogClose, DialogFooter } from '@/components/ui/dialog';
import {
    Field,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import {
    InputGroup,
    InputGroupButton,
    InputGroupInput,
    InputGroupTextarea,
} from '@/components/ui/input-group';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { useNdjsonQuery } from '@/hooks/query';
import { parseQueryError, setFormFieldErrors } from '@/lib/api';
import { GoldenRatioColorGenerator } from '@/lib/colors';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowsClockwiseIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import { entryTypeEnumValues, type components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm, type Path } from 'react-hook-form';
import * as z from 'zod';

type EntryClass = components['schemas']['EntryClass'];
type EntryClassRequest = components['schemas']['EntryClassRequest'];

interface AddEntryClassFormProps {
    onAdd?: (result: EntryClass) => void;
}

type ChildOption = ComboboxOption;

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

type FormData = z.infer<typeof entryClassSchema>;

export default function AddEntryClassForm({ onAdd }: AddEntryClassFormProps) {
    const colorGenerator = useMemo(() => new GoldenRatioColorGenerator(0.5, 0.65), []);

    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        watch,
        setValue,
        setError,
        control,
        formState: { errors, isSubmitting },
    } = useForm<FormData>({
        resolver: zodResolver(entryClassSchema) as any,
        defaultValues: {
            type: typeOptions[0],
            subtype: '',
            description: '',
            prefix: '',
            typeFormat: null,
            regex: '',
            options: '',
            generativeRegex: '',
            color: colorGenerator.nextHexColor(),
            children: [],
            teams: [],
        },
    });

    const { data: entryClasses } = useNdjsonQuery({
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

    const watchType = watch('type');
    const watchTypeFormat = watch('typeFormat');
    const isEntity = watchType?.value === 'entity';
    const isArtifact = watchType?.value === 'artifact';
    const isOptions = watchTypeFormat?.value === 'options';
    const isRegex = watchTypeFormat?.value === 'regex';
    const shownFields: Path<FormData>[] = [
        'type',
        'subtype',
        'description',
        'color',
        ...(isEntity ? (['prefix'] as const) : []),
        ...(isArtifact && isOptions ? (['options'] as const) : []),
        ...(isArtifact && isRegex ? (['regex'] as const) : []),
        ...(isArtifact && !isOptions ? (['generativeRegex'] as const) : []),
    ];

    const generateRandomColor = () => {
        setValue('color', colorGenerator.nextHexColor());
    };

    const createEntryClass = useMutation({
        mutationFn: async (payload: EntryClassRequest) => {
            const { data, error, response } = await fetchClient.POST(
                '/entry-classes/',
                { body: payload },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            suppressNotification: true,
        },
        onMutate: () => setErrorMessage(null),
        onError: (error) =>
            setErrorMessage(
                setFormFieldErrors(error, setError, shownFields)
                    ? null
                    : parseQueryError(error).detail,
            ),
        onSuccess: (result) => {
            onAdd?.(result);
        },
    });

    const onSubmit = async (data: FormData) => {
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
            child_subtypes: data.children?.map((child) => child.value) ?? [],
            team_ids:
                data.type?.value === 'entity'
                    ? data.teams.map((team) => team.value)
                    : [],
        };
        try {
            await createEntryClass.mutateAsync(payload);
        } catch {
            // Error displayed in form; prevent unhandled rejection
        }
    };

    return (
        <form
            onSubmit={handleSubmit(onSubmit)}
            className='flex w-full min-h-0 flex-col gap-4'
        >
            <div className='-mx-4 no-scrollbar max-h-[50vh] overflow-y-auto px-4'>
                <FieldGroup className='gap-4'>
                    <Field data-invalid={Boolean(errors.type)}>
                        <FieldLabel htmlFor='type'>
                            Class Type
                            <span className='text-destructive ml-1'>*</span>
                        </FieldLabel>
                        <Controller
                            name='type'
                            control={control}
                            render={({ field, fieldState }) => (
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
                                                : null,
                                        );
                                    }}
                                >
                                    <SelectTrigger
                                        className='w-full'
                                        aria-invalid={fieldState.invalid}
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
                            )}
                        />
                        <FieldDescription>
                            Artifact or Entity classification
                        </FieldDescription>
                        {errors.type && (
                            <FieldError>{errors.type.message?.toString()}</FieldError>
                        )}
                    </Field>

                    <Field data-invalid={Boolean(errors.subtype)}>
                        <FieldLabel htmlFor='subtype'>
                            Subtype
                            <span className='text-destructive ml-1'>*</span>
                        </FieldLabel>
                        <InputGroup>
                            <InputGroupInput
                                id='subtype'
                                placeholder='Subtype'
                                {...register('subtype')}
                                aria-invalid={Boolean(errors.subtype)}
                                required
                            />
                        </InputGroup>
                        <FieldDescription>
                            Unique identifier for this entry class
                        </FieldDescription>
                        {errors.subtype && (
                            <FieldError>{errors.subtype.message}</FieldError>
                        )}
                    </Field>

                    <Field data-invalid={Boolean(errors.description)}>
                        <FieldLabel htmlFor='description'>Description</FieldLabel>
                        <InputGroup>
                            <InputGroupTextarea
                                id='description'
                                placeholder='Description'
                                rows={3}
                                {...register('description')}
                                aria-invalid={Boolean(errors.description)}
                            />
                        </InputGroup>
                        <FieldDescription>
                            Brief explanation of this entry class
                        </FieldDescription>
                        {errors.description && (
                            <FieldError>{errors.description.message}</FieldError>
                        )}
                    </Field>

                    <Field data-invalid={Boolean(errors.color)}>
                        <FieldLabel htmlFor='color'>
                            Color
                            <span className='text-destructive ml-1'>*</span>
                        </FieldLabel>
                        <Controller
                            name='color'
                            control={control}
                            render={({ field }) => (
                                <ColorInput
                                    id='color'
                                    value={field.value}
                                    onChange={field.onChange}
                                    onBlur={field.onBlur}
                                    ref={field.ref}
                                    aria-invalid={Boolean(errors.color)}
                                >
                                    <InputGroupButton
                                        size='icon-xs'
                                        aria-label='Random color'
                                        onClick={generateRandomColor}
                                    >
                                        <ArrowsClockwiseIcon weight='bold' />
                                    </InputGroupButton>
                                </ColorInput>
                            )}
                        />
                        <FieldDescription>
                            Display color for this entry class
                        </FieldDescription>
                        {errors.color && (
                            <FieldError>{errors.color.message}</FieldError>
                        )}
                    </Field>
                </FieldGroup>

                {/* Advanced Section */}
                <div className='border-t border-white/5 pt-5 mt-5'>
                    <div className='space-y-4'>
                        <FieldGroup className='gap-4'>
                            {isEntity && (
                                <Field data-invalid={Boolean(errors.prefix)}>
                                    <FieldLabel htmlFor='prefix'>Prefix</FieldLabel>
                                    <InputGroup>
                                        <InputGroupInput
                                            id='prefix'
                                            placeholder='Prefix'
                                            {...register('prefix')}
                                            aria-invalid={Boolean(errors.prefix)}
                                        />
                                    </InputGroup>
                                    <FieldDescription>
                                        Prefix used when generating entity names
                                    </FieldDescription>
                                    {errors.prefix && (
                                        <FieldError>{errors.prefix.message}</FieldError>
                                    )}
                                </Field>
                            )}

                            {isEntity && (
                                <Field data-invalid={Boolean(errors.teams)}>
                                    <FieldLabel htmlFor='teams'>Teams</FieldLabel>
                                    <Controller
                                        name='teams'
                                        control={control}
                                        render={({ field }) => (
                                            <MultiCombobox
                                                inputProps={{ id: 'teams' }}
                                                value={field.value}
                                                options={teamOptions}
                                                placeholder='Any team'
                                                onChange={field.onChange}
                                                emptyText='No teams found'
                                            />
                                        )}
                                    />
                                    <FieldDescription>
                                        Only admins and leads of these teams can create
                                        entities of this class. Leave empty to allow any
                                        team.
                                    </FieldDescription>
                                    {errors.teams && (
                                        <FieldError>{errors.teams.message}</FieldError>
                                    )}
                                </Field>
                            )}

                            {isArtifact && (
                                <>
                                    <Field data-invalid={Boolean(errors.typeFormat)}>
                                        <FieldLabel htmlFor='typeFormat'>
                                            Format
                                        </FieldLabel>
                                        <Controller
                                            name='typeFormat'
                                            control={control}
                                            render={({ field, fieldState }) => (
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
                                                        className='w-full'
                                                        aria-invalid={
                                                            fieldState.invalid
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
                                            )}
                                        />
                                        <FieldDescription>
                                            Validation format for artifact values
                                        </FieldDescription>
                                        {errors.typeFormat && (
                                            <FieldError>
                                                {errors.typeFormat.message?.toString()}
                                            </FieldError>
                                        )}
                                    </Field>

                                    {isOptions && (
                                        <Field data-invalid={Boolean(errors.options)}>
                                            <FieldLabel htmlFor='options'>
                                                Options
                                            </FieldLabel>
                                            <InputGroup>
                                                <InputGroupTextarea
                                                    id='options'
                                                    placeholder='Enter possible values separated by newlines.'
                                                    rows={6}
                                                    {...register('options')}
                                                    aria-invalid={Boolean(
                                                        errors.options,
                                                    )}
                                                />
                                            </InputGroup>
                                            <FieldDescription>
                                                Allowed values (one per line)
                                            </FieldDescription>
                                            {errors.options && (
                                                <FieldError>
                                                    {errors.options.message}
                                                </FieldError>
                                            )}
                                        </Field>
                                    )}

                                    {isRegex && (
                                        <Field data-invalid={Boolean(errors.regex)}>
                                            <FieldLabel htmlFor='regex'>
                                                Regex
                                            </FieldLabel>
                                            <InputGroup>
                                                <InputGroupTextarea
                                                    id='regex'
                                                    placeholder='Enter the regex for the class.'
                                                    rows={3}
                                                    {...register('regex')}
                                                    aria-invalid={Boolean(errors.regex)}
                                                />
                                            </InputGroup>
                                            <FieldDescription>
                                                Regular expression for validation
                                            </FieldDescription>
                                            {errors.regex && (
                                                <FieldError>
                                                    {errors.regex.message}
                                                </FieldError>
                                            )}
                                        </Field>
                                    )}

                                    {!isOptions && (
                                        <Field
                                            data-invalid={Boolean(
                                                errors.generativeRegex,
                                            )}
                                        >
                                            <FieldLabel htmlFor='generativeRegex'>
                                                Generative Regex
                                            </FieldLabel>
                                            <InputGroup>
                                                <InputGroupTextarea
                                                    id='generativeRegex'
                                                    placeholder='Regex used to generate random values.'
                                                    rows={3}
                                                    {...register('generativeRegex')}
                                                    aria-invalid={Boolean(
                                                        errors.generativeRegex,
                                                    )}
                                                />
                                            </InputGroup>
                                            <FieldDescription>
                                                Regex used to generate random sample
                                                values
                                            </FieldDescription>
                                            {errors.generativeRegex && (
                                                <FieldError>
                                                    {errors.generativeRegex.message}
                                                </FieldError>
                                            )}
                                        </Field>
                                    )}
                                </>
                            )}

                            <Field data-invalid={Boolean(errors.children)}>
                                <FieldLabel htmlFor='children'>Children</FieldLabel>
                                <Controller
                                    name='children'
                                    control={control}
                                    render={({ field }) => (
                                        <MultiCombobox
                                            inputProps={{ id: 'children' }}
                                            value={field.value}
                                            options={childOptions}
                                            placeholder='Select child entry classes...'
                                            onChange={field.onChange}
                                            emptyText='No entry classes found'
                                        />
                                    )}
                                />
                                <FieldDescription>
                                    Entry classes to look for inside this class&apos;s
                                    entry names. Matches are linked to the entry only if
                                    this class is an entity.
                                </FieldDescription>
                                {errors.children && (
                                    <FieldError>{errors.children.message}</FieldError>
                                )}
                            </Field>
                        </FieldGroup>
                    </div>
                </div>
            </div>

            {errorMessage && (
                <ActionErrorAlert
                    title='Could not create entry class'
                    message={errorMessage}
                />
            )}

            <DialogFooter className='shrink-0 sm:justify-end'>
                <DialogClose
                    render={
                        <Button
                            type='button'
                            variant='outline'
                            disabled={isSubmitting}
                        />
                    }
                >
                    Cancel
                </DialogClose>
                <Button type='submit' variant='default' disabled={isSubmitting}>
                    {isSubmitting ? (
                        <>
                            <Spinner />
                            Creating...
                        </>
                    ) : (
                        <>
                            <Plus data-icon='inline-start' />
                            Create
                        </>
                    )}
                </Button>
            </DialogFooter>
        </form>
    );
}
