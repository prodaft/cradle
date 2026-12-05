import { SelectContent } from '@/components/custom/select';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { invalidate, queryKeys } from '@/hooks/query';
import { fetchClient } from '@services/openapi/client';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type {
    ReportTemplateDetail,
    ReportTemplateSummary,
} from '../report-template-options';
import { useReportTemplateChoices } from '../use-report-template-choices';

const BLANK = '__blank__';

interface CreateReportTemplateDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Template to start from; the dialog then reads as "Duplicate". */
    copyFrom?: ReportTemplateSummary | null;
    onCreated: (template: ReportTemplateDetail) => void;
}

export default function CreateReportTemplateDialog({
    open,
    onOpenChange,
    copyFrom,
    onCreated,
}: CreateReportTemplateDialogProps) {
    const [name, setName] = useState('');
    const [source, setSource] = useState<string>(BLANK);
    const { templates } = useReportTemplateChoices(open && !copyFrom);

    useEffect(() => {
        if (!open) return;
        setName(copyFrom ? `${copyFrom.name} copy` : '');
        setSource(copyFrom?.id ?? BLANK);
    }, [open, copyFrom]);

    const sourceItems = useMemo(
        () => ({
            [BLANK]: 'Blank (built-in defaults)',
            ...Object.fromEntries(templates.map((t) => [t.id, t.name])),
        }),
        [templates],
    );

    const create = useMutation({
        mutationFn: async () => {
            const { data, error, response } = await fetchClient.POST(
                '/reports/templates/',
                {
                    body: {
                        name: name.trim(),
                        ...(source !== BLANK ? { copy_from: source } : {}),
                    },
                },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: invalidate(queryKeys.reportTemplates.list()),
            successMessage: 'Report template created',
        },
        onSuccess: (template) => {
            onOpenChange(false);
            onCreated(template);
        },
    });

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className='sm:max-w-md'>
                <DialogHeader>
                    <DialogTitle>
                        {copyFrom ? 'Duplicate template' : 'New report template'}
                    </DialogTitle>
                    <DialogDescription>
                        {copyFrom
                            ? `Make an editable copy of "${copyFrom.name}", including its images and fonts.`
                            : 'Create a template, then set its branding, images, fonts and styles.'}
                    </DialogDescription>
                </DialogHeader>
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        if (name.trim()) create.mutate();
                    }}
                >
                    <FieldGroup className='gap-4'>
                        <Field>
                            <FieldLabel htmlFor='report-template-name'>Name</FieldLabel>
                            <Input
                                id='report-template-name'
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder='e.g. Client deliverable'
                                disabled={create.isPending}
                                autoFocus
                            />
                        </Field>
                        {!copyFrom && (
                            <Field>
                                <FieldLabel htmlFor='report-template-source'>
                                    Start from
                                </FieldLabel>
                                <Select
                                    items={sourceItems}
                                    value={source}
                                    onValueChange={(value) => {
                                        if (value) setSource(value);
                                    }}
                                    disabled={create.isPending}
                                >
                                    <SelectTrigger
                                        id='report-template-source'
                                        className='w-full'
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {Object.entries(sourceItems).map(
                                            ([value, label]) => (
                                                <SelectItem key={value} value={value}>
                                                    {label}
                                                </SelectItem>
                                            ),
                                        )}
                                    </SelectContent>
                                </Select>
                                <FieldDescription>
                                    Copies the values, images and fonts of an existing
                                    template.
                                </FieldDescription>
                            </Field>
                        )}
                    </FieldGroup>
                    <DialogFooter className='mt-6'>
                        <DialogClose
                            render={
                                <Button
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    disabled={create.isPending}
                                />
                            }
                        >
                            Cancel
                        </DialogClose>
                        <Button
                            type='submit'
                            size='sm'
                            disabled={create.isPending || !name.trim()}
                        >
                            {create.isPending && <Spinner />}
                            {copyFrom ? 'Duplicate' : 'Create'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
