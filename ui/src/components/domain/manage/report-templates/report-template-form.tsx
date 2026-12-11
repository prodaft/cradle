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
import { cn } from '@/lib/utils';
import { zodResolver } from '@hookform/resolvers/zod';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { type FieldPath, type UseFormRegister, useForm } from 'react-hook-form';
import * as z from 'zod';
import type { ReportTemplateDetail } from './report-template-options';

const schema = z.object({
    name: z.string().trim().min(1, 'Name is required.').max(255),
    description: z.string(),
    organization: z.string().max(255),
    tagline: z.string().max(512),
    contact: z.string().max(512),
    disclaimer: z.string(),
    font_family: z
        .string()
        .trim()
        .regex(/^[\w -]*$/, "Use only letters, digits, spaces, '-' and '_'."),
    stylesheet: z
        .string()
        .refine(
            (css) => !/<\/style/i.test(css),
            'The stylesheet must not contain </style>.',
        ),
});

type FormValues = z.infer<typeof schema>;

/** The tab each field is on, in the order the fields appear. */
const FIELD_SECTIONS = Object.entries({
    name: 'branding',
    description: 'branding',
    organization: 'branding',
    tagline: 'branding',
    contact: 'branding',
    disclaimer: 'branding',
    font_family: 'typography',
    stylesheet: 'typography',
} satisfies Record<keyof FormValues, 'branding' | 'typography'>) as [
    keyof FormValues,
    string,
][];

const FIELD_NAMES = FIELD_SECTIONS.map(([name]) => name);

function toFormValues(template: ReportTemplateDetail): FormValues {
    return {
        name: template.name,
        description: template.description,
        organization: template.organization,
        tagline: template.tagline,
        contact: template.contact,
        disclaimer: template.disclaimer,
        font_family: template.font_family,
        stylesheet: template.stylesheet,
    };
}

interface TextFieldProps {
    name: FieldPath<FormValues>;
    label: string;
    description?: string;
    placeholder?: string;
    register: UseFormRegister<FormValues>;
    error?: string;
    disabled: boolean;
    multiline?: boolean;
    mono?: boolean;
    rows?: number;
}

function TextField({
    name,
    label,
    description,
    placeholder,
    register,
    error,
    disabled,
    multiline,
    mono,
    rows,
}: TextFieldProps) {
    const id = `report-template-${name}`;
    const Control = multiline ? Textarea : Input;
    return (
        <Field data-invalid={!!error}>
            <FieldContent>
                <FieldLabel htmlFor={id}>{label}</FieldLabel>
                {description && <FieldDescription>{description}</FieldDescription>}
            </FieldContent>
            <Control
                id={id}
                placeholder={placeholder}
                disabled={disabled}
                aria-invalid={!!error}
                className={cn(mono && 'font-mono text-xs')}
                {...(multiline ? { rows } : {})}
                {...register(name)}
            />
            {error && <FieldError>{error}</FieldError>}
        </Field>
    );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
    return (
        <div className='space-y-4'>
            <h3 className='font-semibold text-base'>{children}</h3>
            <Separator />
        </div>
    );
}

interface ReportTemplateFormProps {
    template: ReportTemplateDetail;
    /** The visible tab; the form's sections show on 'branding' and 'typography'. */
    section: string;
    /** Called to show the tab of the first invalid field when a save fails validation. */
    onSectionChange: (section: string) => void;
}

/** Branding texts, font and stylesheet of a template; read-only unless it is a custom one. */
export default function ReportTemplateForm({
    template,
    section,
    onSectionChange,
}: ReportTemplateFormProps) {
    const formId = useId();
    const readOnly = !template.editable;
    const {
        register,
        handleSubmit,
        reset,
        setFocus,
        setError,
        getFieldState,
        formState: { errors, isDirty, isSubmitting },
    } = useForm<FormValues>({
        resolver: zodResolver(schema),
        defaultValues: toFormValues(template),
        shouldFocusError: false,
    });
    const [pendingFocus, setPendingFocus] = useState<keyof FormValues | null>(null);

    useEffect(() => {
        if (!pendingFocus) return;
        const target = FIELD_SECTIONS.find(([name]) => name === pendingFocus);
        if (target?.[1] !== section) return;
        setFocus(pendingFocus);
        setPendingFocus(null);
    }, [pendingFocus, section, setFocus]);

    // A refetch (e.g. after an asset upload) refreshes the values without dropping unsaved edits.
    useEffect(() => {
        reset(toFormValues(template), { keepDirtyValues: true });
    }, [template, reset]);

    const save = useMutation({
        mutationFn: async (values: FormValues) => {
            const { data, error, response } = await fetchClient.PATCH(
                '/reports/templates/{template_id}/',
                {
                    params: { path: { template_id: template.id } },
                    body: values,
                },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: invalidate(
                queryKeys.reportTemplates.list(),
                queryKeys.reportTemplates.details(),
                queryKeys.reportTemplates.previews(),
            ),
            successMessage: 'Report template saved',
        },
        onSuccess: (data) => reset(toFormValues(data)),
    });

    const showFirstInvalid = (isInvalid: (name: keyof FormValues) => boolean) => {
        const first = FIELD_SECTIONS.find(([name]) => isInvalid(name));
        if (!first) return;
        setPendingFocus(first[0]);
        if (first[1] !== section) onSectionChange(first[1]);
    };

    const field = (
        name: FieldPath<FormValues>,
        label: string,
        extra: Partial<TextFieldProps> = {},
    ) => {
        return (
            <TextField
                name={name}
                label={label}
                register={register}
                error={errors[name]?.message}
                disabled={readOnly || isSubmitting}
                {...extra}
            />
        );
    };

    return (
        <>
            {!readOnly && (
                <SettingsHeaderActionsPortal>
                    <SettingsSaveButton
                        isDirty={isDirty}
                        saving={isSubmitting}
                        form={formId}
                    />
                </SettingsHeaderActionsPortal>
            )}
            <form
                id={formId}
                onSubmit={handleSubmit(
                    async (values) => {
                        try {
                            await save.mutateAsync(values);
                        } catch (error) {
                            setFormFieldErrors(error, setError, FIELD_NAMES);
                            showFirstInvalid((name) => !!getFieldState(name).error);
                        }
                    },
                    (invalid) => showFirstInvalid((name) => !!invalid[name]),
                )}
            >
                <div
                    className={cn(
                        'flex flex-col gap-8',
                        section !== 'branding' && 'hidden',
                    )}
                >
                    <div className='flex flex-col gap-4'>
                        <SectionTitle>Template</SectionTitle>
                        <FieldGroup className='gap-4'>
                            {field('name', 'Name')}
                            {field('description', 'Description', {
                                description: 'Shown when choosing a template.',
                                multiline: true,
                                rows: 2,
                            })}
                        </FieldGroup>
                    </div>
                    <div className='flex flex-col gap-4'>
                        <SectionTitle>Cover and footer</SectionTitle>
                        <FieldGroup className='gap-4'>
                            {field('organization', 'Organization', {
                                description:
                                    'Name on the cover and in the footer. Empty shows CRADLE (with its wordmark when there is no logo).',
                                placeholder: 'CRADLE',
                            })}
                            {field('tagline', 'Tagline', {
                                description:
                                    'Line under the organization name on the cover.',
                            })}
                            {field('contact', 'Contact', {
                                description: 'Contact line at the bottom of the cover.',
                                placeholder: 'intel@example.com',
                            })}
                            {field('disclaimer', 'Disclaimer', {
                                description: 'Printed at the bottom of every page.',
                                multiline: true,
                                rows: 3,
                            })}
                        </FieldGroup>
                    </div>
                </div>
                <div
                    className={cn(
                        'flex flex-col gap-8',
                        section !== 'typography' && 'hidden',
                    )}
                >
                    <div className='flex flex-col gap-4'>
                        <SectionTitle>Font</SectionTitle>
                        <FieldGroup className='gap-4'>
                            {field('font_family', 'Font family', {
                                description:
                                    'Which uploaded font family to use. Empty uses the first one.',
                                placeholder: 'Roboto',
                            })}
                        </FieldGroup>
                    </div>
                    <div className='flex flex-col gap-4'>
                        <SectionTitle>Custom CSS</SectionTitle>
                        {field('stylesheet', 'Stylesheet', {
                            description:
                                'Added after the default styles. Colors, text sizes and weights, page margins and the watermark\'s size, rotation and opacity are --report-* variables you set in :root (a new template lists them all, commented out). You can also style any element, and use stylesheet files (Images & Fonts tab) by file name, e.g. url("partner.png").',
                            placeholder:
                                ':root {\n  --report-accent: #3d536e;\n  --report-page-margin: 25mm;\n  --report-watermark-angle: -45deg;\n}',
                            multiline: true,
                            mono: true,
                            rows: 24,
                        })}
                    </div>
                </div>
            </form>
        </>
    );
}
