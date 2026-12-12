import { SettingsSaveButton } from '@/components/base/settings-header-actions/settings-header-actions';
import { AlertDialogAction } from '@/components/custom/alert-dialog';
import { Badge } from '@/components/custom/badge';
import { SelectContent } from '@/components/custom/select';
import SectionLoadError from '@/components/feedback/section-load-error';
import PageBar from '@/components/layout/page-bar';
import PageBarButton from '@/components/layout/page-bar-button';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from '@/components/ui/command';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { invalidate, queryKeys, useNdjsonQuery } from '@/hooks/query';
import { useAsRef } from '@/hooks/use-as-ref';
import { useBulkAction } from '@/hooks/use-bulk-action';
import { parseQueryError } from '@/lib/api';
import { cn, pluralize } from '@/lib/utils';
import { $api, fetchClient } from '@services/openapi/client';
import type { operations } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import startCase from 'lodash/startCase';
import {
    CheckIcon,
    ChevronsUpDown,
    MoreHorizontal,
    Save,
    Trash2,
    Undo2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

interface Option {
    value: string;
    label: string;
}

type MappingKeyField =
    operations['mappings_keys_retrieve']['responses'][200]['content']['application/json'][string];

type MappingResponse =
    operations['mappings_schema_list']['responses'][200]['content']['application/json'][number];

interface ColumnDefinition {
    type: MappingKeyField['type'] | 'text';
    required?: boolean;
    default?: unknown;
    description?: string | null;
    options?: Option[] | null;
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
}

interface ColumnDefinitions {
    [key: string]: ColumnDefinition;
}

interface MappingRequestBody {
    id?: string | null;
    internal_class?: string;
    [key: string]: unknown;
}

interface MappingRow {
    id: string | null;
    edited: boolean;
    [key: string]: any;
}

interface ValidationErrors {
    [key: string]: string;
}

interface TypeMappingsEditorProps {
    id: string;
    name: string;
}

interface InternalClassComboboxProps {
    value: Option | null | undefined;
    options: Option[];
    placeholder: string;
    onChange: (option: Option) => void;
}

const InternalClassCombobox = ({
    value,
    options,
    placeholder,
    onChange,
}: InternalClassComboboxProps) => {
    const [isClassPickerOpen, setIsClassPickerOpen] = useState(false);
    const label = value?.label ?? '';

    return (
        <Popover open={isClassPickerOpen} onOpenChange={setIsClassPickerOpen}>
            <PopoverTrigger
                render={
                    <Button
                        variant='outline'
                        role='combobox'
                        aria-expanded={isClassPickerOpen}
                        className='w-full justify-between'
                    />
                }
            >
                <span className={cn('truncate', !label && 'text-muted-foreground')}>
                    {label || placeholder}
                </span>
                <ChevronsUpDown className='opacity-50' />
            </PopoverTrigger>
            <PopoverContent className='w-(--anchor-width) p-0' align='start'>
                <Command>
                    <CommandInput placeholder='Search class...' />
                    <CommandList>
                        <CommandEmpty>No matches found.</CommandEmpty>
                        <CommandGroup>
                            {options.map((option) => (
                                <CommandItem
                                    key={option.value}
                                    value={option.label || option.value}
                                    onSelect={() => {
                                        onChange(option);
                                        setIsClassPickerOpen(false);
                                    }}
                                >
                                    <CheckIcon
                                        className={cn(
                                            'mr-2 size-4',
                                            option.value === value?.value
                                                ? 'opacity-100'
                                                : 'opacity-0',
                                        )}
                                    />
                                    {option.label}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
};

const buildEmptyRow = (definitions: ColumnDefinitions): MappingRow => {
    const emptyRow: MappingRow = { id: null, edited: false };
    const columns = [
        'internal_class',
        ...Object.keys(definitions).filter((col) => col !== 'internal_class'),
    ];

    columns.forEach((col) => {
        const colDef = definitions[col];
        const colType = colDef?.type;
        if (colDef?.default !== undefined) {
            emptyRow[col] = colDef.default;
        } else {
            emptyRow[col] = colType === 'options' ? null : '';
        }
    });
    return emptyRow;
};

const buildRowsFromMappings = (
    serverMappings: MappingResponse[],
    definitions: ColumnDefinitions,
): MappingRow[] => {
    const mappedRows = serverMappings.map((mapping) => {
        const transformedMapping: MappingRow = {
            id: mapping.id,
            edited: false,
        };

        for (const [key, value] of Object.entries(mapping)) {
            if (key === 'id') continue;

            const colDef = definitions[key];
            if (colDef?.type === 'options' && value !== null && value !== undefined) {
                if (typeof value === 'string') {
                    transformedMapping[key] = {
                        value: value,
                        label: value,
                    };
                } else {
                    transformedMapping[key] = value;
                }
            } else {
                transformedMapping[key] = value;
            }
        }

        return transformedMapping;
    });

    return [...mappedRows, buildEmptyRow(definitions)];
};

const refreshTypes = invalidate(queryKeys.typeMappings.list());

const TypeMappingsEditor = ({ id, name }: TypeMappingsEditorProps) => {
    const [rows, setRows] = useState<MappingRow[]>([]);
    const rowsRef = useAsRef(rows);
    const [validationErrors, setValidationErrors] = useState<ValidationErrors>({});
    const [isReady, setIsReady] = useState(false);

    const keysQuery = $api.useQuery('get', '/mappings/{class_name}/keys/', {
        params: { path: { class_name: id } },
    });
    const mappingKeys = keysQuery.data;

    const classesQuery = useNdjsonQuery({
        path: '/entry-classes/stream/',
    });
    const entryClasses = classesQuery.data;

    const mappingsQuery = $api.useQuery(
        'get',
        '/mappings/{class_name}/',
        { params: { path: { class_name: id } } },
        { refetchOnMount: 'always' },
    );
    const {
        data: mappings,
        isFetchedAfterMount: isMappingsFetched,
        isError: isMappingsError,
        refetch: refetchMappings,
    } = mappingsQuery;

    const failedQuery = [keysQuery, classesQuery, mappingsQuery].find(
        (q) =>
            (q.data === undefined || (q === mappingsQuery && !isReady)) &&
            (q.error ?? q.failureReason),
    );

    const columnDefinitions = useMemo<ColumnDefinitions | null>(() => {
        if (!mappingKeys || !entryClasses) return null;

        const transformedMappingKeys: ColumnDefinitions = {};
        for (const [key, field] of Object.entries(mappingKeys)) {
            transformedMappingKeys[key] = {
                ...field,
                options:
                    field.options?.map((opt) => ({ value: opt, label: opt })) ?? null,
            };
        }

        return {
            ...transformedMappingKeys,
            internal_class: {
                type: 'options',
                options: entryClasses.map((x) => ({
                    value: x.subtype,
                    label: x.subtype,
                })),
                required: true,
            },
        };
    }, [mappingKeys, entryClasses]);

    const deleteMapping = useMutation({
        mutationFn: async (mappingId: string) => {
            const { error, response } = await fetchClient.DELETE(
                '/mappings/{class_name}/{mapping_id}/',
                { params: { path: { class_name: id, mapping_id: mappingId } } },
            );
            if (error) throw { response, error };
        },
        meta: {
            successMessage: 'Mapping deleted successfully',
            invalidateQueries: refreshTypes,
        },
    });

    const sendMapping = async ({ id: mappingId, ...body }: MappingRequestBody) => {
        const { data, error, response } = mappingId
            ? await fetchClient.PATCH('/mappings/{class_name}/{mapping_id}/', {
                  params: { path: { class_name: id, mapping_id: mappingId } },
                  body,
              })
            : await fetchClient.POST('/mappings/{class_name}/', {
                  params: { path: { class_name: id } },
                  body,
              });
        if (error) throw { response, error };
        return data;
    };

    const saveMapping = useMutation({
        mutationFn: sendMapping,
        meta: {
            successMessage: 'Mapping saved successfully',
            invalidateQueries: refreshTypes,
        },
    });

    const saveAllMappings = useBulkAction(
        async (rowIndex) => {
            const idx = Number(rowIndex);
            const saved = await sendMapping(buildRequestBody(rows[idx]!));
            setRows((prevRows) =>
                prevRows.map((r, i) =>
                    i === idx ? { ...r, id: saved?.id ?? r.id, edited: false } : r,
                ),
            );
        },
        {
            success: () => 'All mappings saved successfully',
            partial: (done, failed) =>
                `Saved ${pluralize(done, 'mapping')}, ${failed} failed`,
        },
        { meta: { invalidateQueries: refreshTypes } },
    );

    const allColumns = columnDefinitions
        ? [
              'internal_class',
              ...Object.keys(columnDefinitions).filter(
                  (col) => col !== 'internal_class',
              ),
          ]
        : [];

    const buildRequestBody = (row: MappingRow): MappingRequestBody => {
        if (!columnDefinitions) return {};
        const body: MappingRequestBody = {};
        for (const [key, value] of Object.entries(row)) {
            if (key === 'edited') continue;
            if (columnDefinitions[key]?.type === 'options') {
                body[key] = value?.value;
            } else {
                body[key] = value;
            }
        }
        return body;
    };

    useEffect(() => {
        if (!columnDefinitions || !mappings || !isMappingsFetched || isMappingsError)
            return;
        if (isReady) return;

        setIsReady(true);
        setRows(buildRowsFromMappings(mappings, columnDefinitions));
    }, [columnDefinitions, mappings, isMappingsFetched, isMappingsError, isReady]);

    const validateCell = (column: string, value: any, rowIndex: number) => {
        if (!columnDefinitions) return null;
        const colDef = columnDefinitions[column];
        if (!colDef) return null;

        const rowAt = rows[rowIndex];
        if (rowIndex === rows.length - 1 && rowAt && !rowAt.edited) return null;

        if (
            colDef.required &&
            (value === null || value === undefined || value === '')
        ) {
            return `${startCase(column)} is required`;
        }

        switch (colDef.type) {
            case 'options':
                if (colDef.required && !value?.value) {
                    return `${startCase(column)} must be selected`;
                }
                break;
            case 'number':
                if (value !== '' && isNaN(Number(value))) {
                    return `${startCase(column)} must be a number`;
                }
                if (colDef.min !== undefined && Number(value) < colDef.min) {
                    return `${startCase(column)} must be at least ${colDef.min}`;
                }
                if (colDef.max !== undefined && Number(value) > colDef.max) {
                    return `${startCase(column)} must be at most ${colDef.max}`;
                }
                break;
            case 'text':
            default:
                if (typeof value === 'string') {
                    if (
                        colDef.minLength !== undefined &&
                        value.length < colDef.minLength
                    ) {
                        return `${startCase(column)} must be at least ${colDef.minLength} characters`;
                    }
                    if (
                        colDef.maxLength !== undefined &&
                        value.length > colDef.maxLength
                    ) {
                        return `${startCase(column)} must be at most ${colDef.maxLength} characters`;
                    }
                    if (colDef.pattern && !new RegExp(colDef.pattern).test(value)) {
                        return `${startCase(column)} has an invalid format`;
                    }
                }
                break;
        }
        return null;
    };

    const validateRow = (row: MappingRow, rowIndex: number) => {
        const errors: ValidationErrors = {};
        let isInvalid = false;

        if (rowIndex === rows.length - 1 && !row.edited) return { errors, isInvalid };

        allColumns.forEach((column) => {
            const error = validateCell(column, row[column], rowIndex);
            if (error) {
                errors[`${rowIndex}-${column}`] = error;
                isInvalid = true;
            }
        });

        return { errors, isInvalid };
    };

    const updateCell = (rowIndex: number, column: string, value: any) => {
        setRows((prevRows) => {
            const nextRows = prevRows.map((row, idx) =>
                idx === rowIndex ? { ...row, [column]: value, edited: true } : row,
            );

            if (
                columnDefinitions &&
                rowIndex === prevRows.length - 1 &&
                nextRows[rowIndex]?.edited
            ) {
                nextRows.push(buildEmptyRow(columnDefinitions));
            }

            return nextRows;
        });

        const error = validateCell(column, value, rowIndex);
        setValidationErrors((prev) => {
            const newErrors = { ...prev };
            if (error) {
                newErrors[`${rowIndex}-${column}`] = error;
            } else {
                delete newErrors[`${rowIndex}-${column}`];
            }
            return newErrors;
        });
    };

    const dropRow = (rowIndex: number) => {
        setRows((prevRows) => {
            const filtered = prevRows.filter((_, idx) => idx !== rowIndex);
            if (filtered.length) return filtered;
            return columnDefinitions
                ? [buildEmptyRow(columnDefinitions)]
                : [{ id: null, edited: false }];
        });

        setValidationErrors((prev) => {
            const newErrors = { ...prev };
            Object.keys(newErrors).forEach((key) => {
                if (key.startsWith(`${rowIndex}-`)) {
                    delete newErrors[key];
                }
            });
            return newErrors;
        });
    };

    const removeRow = (rowIndex: number) => {
        const mappingId = rows[rowIndex]?.id;
        if (!mappingId) {
            dropRow(rowIndex);
            return;
        }
        deleteMapping
            .mutateAsync(mappingId)
            .then(() => {
                const idx = rowsRef.current.findIndex((r) => r.id === mappingId);
                if (idx !== -1) dropRow(idx);
            })
            .catch(() => undefined);
    };

    const discard = async () => {
        if (!columnDefinitions) return;
        const result = await refetchMappings();
        if (result.isError || !result.data) {
            toast.error('Could not discard changes', {
                description: parseQueryError(result.error).detail,
            });
            return;
        }
        setRows(buildRowsFromMappings(result.data, columnDefinitions));
        setValidationErrors({});
        toast.info('Changes discarded');
    };

    const totalMappings = rows.filter((row) => row.id !== null).length;
    const unsavedChanges = rows.filter((row) => row.edited).length;

    const saveRow = (rowIndex: number) => {
        const row = rows[rowIndex];
        if (!row || !row.edited) return;
        if (!columnDefinitions) return;

        const { errors: rowErrors, isInvalid } = validateRow(row, rowIndex);

        const newValidationErrors = { ...validationErrors };

        Object.keys(newValidationErrors).forEach((key) => {
            if (key.startsWith(`${rowIndex}-`)) {
                delete newValidationErrors[key];
            }
        });

        Object.keys(rowErrors).forEach((key) => {
            const msg = rowErrors[key];
            if (msg !== undefined) {
                newValidationErrors[key] = msg;
            }
        });

        setValidationErrors(newValidationErrors);

        if (isInvalid) {
            toast.error('Please fix validation errors before saving');
            return;
        }

        const body = buildRequestBody(row);

        saveMapping.mutate(body, {
            onSuccess: (saved) => {
                setRows((prevRows) =>
                    prevRows.map((r, idx) =>
                        idx === rowIndex
                            ? { ...r, id: saved?.id ?? r.id, edited: false }
                            : r,
                    ),
                );
            },
        });
    };

    const saveAll = () => {
        if (!columnDefinitions) return;

        const allErrors: ValidationErrors = {};
        let anyInvalid = false;

        rows.forEach((row, rowIndex) => {
            if ((rowIndex === rows.length - 1 && !row.edited) || !row.edited) return;

            const { errors, isInvalid } = validateRow(row, rowIndex);
            Object.assign(allErrors, errors);
            if (isInvalid) anyInvalid = true;
        });

        setValidationErrors(allErrors);

        if (anyInvalid) {
            toast.error('Please fix validation errors before saving');
            return;
        }

        const editedIndices = rows.flatMap((row, idx) =>
            row.edited ? [String(idx)] : [],
        );
        if (editedIndices.length === 0) {
            toast.info('No changes to save');
            return;
        }
        saveAllMappings.mutate(editedIndices);
    };

    if (failedQuery) {
        return (
            <div className='w-full h-full flex flex-col'>
                <PageBar />
                <SectionLoadError
                    title="Couldn't load the mappings"
                    error={failedQuery.error ?? failedQuery.failureReason}
                    onRetry={() => failedQuery.refetch()}
                    retrying={failedQuery.isFetching}
                />
            </div>
        );
    }

    if (!isReady || !columnDefinitions) {
        return (
            <div className='flex items-center justify-center h-full'>
                <Spinner className='size-10' />
            </div>
        );
    }

    return (
        <div className='w-full h-full flex flex-col'>
            <PageBar>
                {unsavedChanges > 0 && (
                    <PageBarButton label='Discard' onClick={discard}>
                        <Undo2 />
                    </PageBarButton>
                )}
                <SettingsSaveButton
                    isDirty={unsavedChanges > 0}
                    saving={saveAllMappings.isPending}
                    onSave={saveAll}
                />
            </PageBar>
            {/* Header Section */}
            <div className='flex flex-col gap-0.5 px-4 pt-4'>
                <div className='flex items-center gap-3'>
                    <h2 className='text-2xl font-bold tracking-tight'>{name}</h2>
                    <div className='flex items-center gap-2'>
                        <Badge variant='secondary'>
                            {pluralize(totalMappings, 'mapping')}
                        </Badge>
                        {unsavedChanges > 0 && (
                            <Badge
                                variant='outline'
                                className='text-warning border-warning'
                            >
                                {unsavedChanges} unsaved
                            </Badge>
                        )}
                    </div>
                </div>
                <p className='text-muted-foreground'>
                    Manage data type transformations
                </p>
            </div>

            <ScrollArea className='rounded-lg bg-muted/5 p-4 flex-1 h-[70vh]'>
                <div className='overflow-hidden rounded-md border'>
                    <Table>
                        <TableHeader className='sticky top-0 z-10 bg-table-header'>
                            <TableRow>
                                {allColumns.map((column) => (
                                    <TableHead key={column}>
                                        {startCase(column)}
                                        {columnDefinitions[column]?.required && (
                                            <span className='text-destructive ml-1'>
                                                *
                                            </span>
                                        )}
                                    </TableHead>
                                ))}
                                <TableHead className='w-12'>
                                    <span className='sr-only'>Actions</span>
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {rows.map((row, index) => (
                                <TableRow
                                    key={index}
                                    className={cn(
                                        row.edited &&
                                            'bg-warning/5 hover:bg-warning/10',
                                    )}
                                >
                                    {allColumns.map((column) => {
                                        const colDef = columnDefinitions[column];
                                        if (!colDef) {
                                            return (
                                                <TableCell key={`${index}-${column}`} />
                                            );
                                        }
                                        const colType = colDef.type;

                                        if (colType === 'options') {
                                            const options = colDef.options || [];
                                            const selectedValue =
                                                row[column]?.value ?? '';
                                            const isInternalClass =
                                                column === 'internal_class';
                                            return (
                                                <TableCell key={`${index}-${column}`}>
                                                    {isInternalClass ? (
                                                        <InternalClassCombobox
                                                            value={row[column]}
                                                            options={options}
                                                            placeholder={
                                                                colDef.required
                                                                    ? 'Required...'
                                                                    : 'Select...'
                                                            }
                                                            onChange={(
                                                                selectedOption,
                                                            ) => {
                                                                updateCell(
                                                                    index,
                                                                    column,
                                                                    selectedOption,
                                                                );
                                                            }}
                                                        />
                                                    ) : (
                                                        <Select
                                                            items={options}
                                                            value={
                                                                selectedValue
                                                                    ? selectedValue
                                                                    : null
                                                            }
                                                            onValueChange={(value) => {
                                                                if (value === null)
                                                                    return;
                                                                const selectedOption =
                                                                    options.find(
                                                                        (option) =>
                                                                            option.value ===
                                                                            value,
                                                                    );
                                                                updateCell(
                                                                    index,
                                                                    column,
                                                                    selectedOption ?? {
                                                                        value,
                                                                        label: value,
                                                                    },
                                                                );
                                                            }}
                                                        >
                                                            <SelectTrigger className='w-full'>
                                                                <SelectValue
                                                                    placeholder={
                                                                        colDef.required
                                                                            ? 'Required...'
                                                                            : 'Select...'
                                                                    }
                                                                />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                {options.map(
                                                                    (option) => (
                                                                        <SelectItem
                                                                            key={
                                                                                option.value
                                                                            }
                                                                            value={
                                                                                option.value
                                                                            }
                                                                        >
                                                                            {
                                                                                option.label
                                                                            }
                                                                        </SelectItem>
                                                                    ),
                                                                )}
                                                            </SelectContent>
                                                        </Select>
                                                    )}
                                                </TableCell>
                                            );
                                        } else if (colType === 'number') {
                                            return (
                                                <TableCell key={`${index}-${column}`}>
                                                    <Input
                                                        type='number'
                                                        value={row[column] ?? ''}
                                                        onChange={(e) =>
                                                            updateCell(
                                                                index,
                                                                column,
                                                                e.target.value,
                                                            )
                                                        }
                                                        min={colDef.min}
                                                        max={colDef.max}
                                                        placeholder={
                                                            colDef.required
                                                                ? 'Required'
                                                                : ''
                                                        }
                                                    />
                                                </TableCell>
                                            );
                                        } else {
                                            return (
                                                <TableCell key={`${index}-${column}`}>
                                                    <Input
                                                        type='text'
                                                        value={row[column] ?? ''}
                                                        onChange={(e) =>
                                                            updateCell(
                                                                index,
                                                                column,
                                                                e.target.value,
                                                            )
                                                        }
                                                        minLength={colDef.minLength}
                                                        maxLength={colDef.maxLength}
                                                        pattern={colDef.pattern}
                                                        placeholder={
                                                            colDef.required
                                                                ? 'Required'
                                                                : ''
                                                        }
                                                    />
                                                </TableCell>
                                            );
                                        }
                                    })}
                                    <TableCell>
                                        {index !== rows.length - 1 ? (
                                            <DropdownMenu>
                                                <DropdownMenuTrigger
                                                    render={
                                                        <Button
                                                            variant='ghost'
                                                            size='icon'
                                                        />
                                                    }
                                                >
                                                    <span className='sr-only'>
                                                        Open menu
                                                    </span>
                                                    <MoreHorizontal />
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align='end'>
                                                    <DropdownMenuGroup>
                                                        <DropdownMenuLabel>
                                                            Actions
                                                        </DropdownMenuLabel>
                                                    </DropdownMenuGroup>
                                                    {row.edited && (
                                                        <>
                                                            <DropdownMenuItem
                                                                onClick={() =>
                                                                    saveRow(index)
                                                                }
                                                            >
                                                                <Save />
                                                                Save row
                                                            </DropdownMenuItem>
                                                            <DropdownMenuSeparator />
                                                        </>
                                                    )}
                                                    <AlertDialog>
                                                        <AlertDialogTrigger
                                                            render={
                                                                <DropdownMenuItem
                                                                    className='text-destructive focus:text-destructive'
                                                                    closeOnClick={false}
                                                                />
                                                            }
                                                            nativeButton={false}
                                                        >
                                                            <Trash2 />
                                                            Delete mapping
                                                        </AlertDialogTrigger>
                                                        <AlertDialogContent>
                                                            <AlertDialogHeader>
                                                                <AlertDialogTitle>
                                                                    Delete Mapping
                                                                </AlertDialogTitle>
                                                                <AlertDialogDescription>
                                                                    Are you sure you
                                                                    want to delete this
                                                                    mapping? This action
                                                                    cannot be undone.
                                                                </AlertDialogDescription>
                                                            </AlertDialogHeader>
                                                            <AlertDialogFooter>
                                                                <AlertDialogCancel>
                                                                    Cancel
                                                                </AlertDialogCancel>
                                                                <AlertDialogAction
                                                                    onClick={() =>
                                                                        removeRow(index)
                                                                    }
                                                                    className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                                                                >
                                                                    Delete
                                                                </AlertDialogAction>
                                                            </AlertDialogFooter>
                                                        </AlertDialogContent>
                                                    </AlertDialog>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        ) : null}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
                <ScrollBar orientation='horizontal' />
            </ScrollArea>
        </div>
    );
};

export default TypeMappingsEditor;
