import { SelectContent } from '@/components/custom/select';
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Select, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { queryKeys } from '@/hooks/query/query-keys';
import { DATE_FORMATS, useDateFormat, type DateFormat } from '@/lib/date-format';
import { MonitorIcon, MoonIcon, SunIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { format } from 'date-fns';
import { useTheme } from 'next-themes';

const THEME_OPTIONS = [
    { value: 'system', label: 'System', Icon: MonitorIcon },
    { value: 'light', label: 'Light', Icon: SunIcon },
    { value: 'dark', label: 'Dark', Icon: MoonIcon },
];

export default function AccountAppearanceForm() {
    const { theme, setTheme } = useTheme();
    const dateFormat = useDateFormat();
    const saveDateFormat = $api.useMutation('patch', '/users/{user_id}/', {
        meta: { invalidateQueries: [{ queryKey: queryKeys.users.apiDetails() }] },
    });
    const now = new Date();
    const dateFormatOptions = Object.entries(DATE_FORMATS).map(
        ([value, { label, pattern }]) => ({
            value: value as DateFormat,
            label: format(now, pattern),
            name: label,
        }),
    );

    return (
        <section id='appearance'>
            <FieldGroup className='gap-4'>
                <Field orientation='horizontal'>
                    <FieldContent>
                        <FieldLabel className='text-sm block mb-0.5'>Theme</FieldLabel>
                        <FieldDescription>
                            Light, dark, or follow your system setting
                        </FieldDescription>
                    </FieldContent>
                    <ToggleGroup
                        aria-label='Theme'
                        variant='outline'
                        spacing={0}
                        value={[theme ?? 'dark']}
                        onValueChange={([value]) => value && setTheme(value)}
                        className='w-full sm:w-64 self-center'
                    >
                        {THEME_OPTIONS.map(({ value, label, Icon }) => (
                            <ToggleGroupItem
                                key={value}
                                value={value}
                                className='flex-1 text-muted-foreground aria-pressed:text-foreground'
                            >
                                <Icon data-icon='inline-start' weight='bold' />
                                {label}
                            </ToggleGroupItem>
                        ))}
                    </ToggleGroup>
                </Field>
                <Separator />
                <Field orientation='horizontal'>
                    <FieldContent>
                        <FieldLabel className='text-sm block mb-0.5'>
                            Date format
                        </FieldLabel>
                        <FieldDescription>
                            How dates and times are shown
                        </FieldDescription>
                    </FieldContent>
                    <Select
                        items={dateFormatOptions}
                        value={dateFormat}
                        onValueChange={(value) =>
                            value !== null &&
                            saveDateFormat.mutate({
                                params: { path: { user_id: 'me' } },
                                body: { date_format: value },
                            })
                        }
                    >
                        <SelectTrigger
                            aria-label='Date format'
                            className='w-full sm:w-64 self-center'
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {dateFormatOptions.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                    {option.label}
                                    <span className='ml-auto text-muted-foreground'>
                                        {option.name}
                                    </span>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </Field>
            </FieldGroup>
        </section>
    );
}
