import MarkdownEditorDialog from '@/components/base/markdown-editor-dialog/markdown-editor-dialog';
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
    FieldGroup,
    FieldLabel,
} from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { queryKeys } from '@/hooks/query';
import { parseQueryError } from '@/lib/api';
import { zodResolver } from '@hookform/resolvers/zod';
import { $api } from '@services/openapi/client';
import { useEffect, useId, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import * as z from 'zod';

interface AccountEditorFormProps {
    target?: string;
}

const schema = z.object({
    vim_mode: z.boolean().optional(),
});

type FormData = z.infer<typeof schema>;

export default function AccountEditorForm({ target = 'me' }: AccountEditorFormProps) {
    const vimModeId = useId();
    const formId = useId();
    const noteTemplateActionId = useId();
    const noteSnippetsActionId = useId();
    const snippetListRef = useRef<SnippetListRef>(null);

    const [isTemplateOpen, setIsTemplateOpen] = useState(false);
    const [noteTemplateContent, setNoteTemplateContent] = useState('');

    const {
        data: userSettings,
        error: settingsError,
        failureReason,
        refetch: refetchSettings,
        isFetching: isSettingsFetching,
    } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: target } } },
        { enabled: !!target },
    );
    const loadError = settingsError ?? failureReason;

    const saveSettings = $api.useMutation('patch', '/users/{user_id}/', {
        meta: {
            successMessage: 'Settings saved successfully',
            invalidateQueries: [{ queryKey: queryKeys.users.apiDetails() }],
        },
    });

    const { refetch: refetchNoteTemplate, isFetching: isTemplateFetching } =
        $api.useQuery(
            'get',
            '/users/{user_id}/default-note-template/',
            { params: { path: { user_id: target } } },
            { enabled: false, retry: false },
        );

    const saveNoteTemplate = $api.useMutation(
        'patch',
        '/users/{user_id}/default-note-template/',
        {
            meta: { successMessage: 'Note template saved successfully' },
        },
    );

    const {
        reset,
        control,
        handleSubmit,
        formState: { isDirty },
    } = useForm<FormData>({
        resolver: zodResolver(schema) as any,
        defaultValues: { vim_mode: false },
    });

    useEffect(() => {
        if (userSettings) {
            reset({ vim_mode: userSettings.vim_mode || false });
        }
    }, [userSettings, reset]);

    const save = (values: FormData) => {
        saveSettings.mutate({
            params: {
                path: {
                    user_id: target,
                },
            },
            body: {
                vim_mode: values.vim_mode,
            },
        });
    };

    const openNoteTemplateDialog = async () => {
        const { data: noteTemplate, error } = await refetchNoteTemplate();
        if (error) {
            toast.error(parseQueryError(error).detail);
            return;
        }
        setNoteTemplateContent(noteTemplate?.template ?? '');
        setIsTemplateOpen(true);
    };

    if (!userSettings && loadError) {
        return (
            <SectionLoadError
                title="Couldn't load your editor settings"
                error={loadError}
                onRetry={refetchSettings}
                retrying={isSettingsFetching}
            />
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
            <form id={formId} onSubmit={handleSubmit(save)}>
                <section id='editor'>
                    <div className='flex flex-col gap-4'>
                        <div className='flex items-center justify-between gap-4'>
                            <div className='flex-1'>
                                <Label
                                    htmlFor={vimModeId}
                                    className='text-sm block mb-0.5'
                                >
                                    Vim Mode
                                </Label>
                                <p className='text-sm text-muted-foreground'>
                                    Use Vim keybindings in the markdown editor
                                </p>
                            </div>
                            <Controller
                                name='vim_mode'
                                control={control}
                                render={({ field }) => (
                                    <Switch
                                        id={vimModeId}
                                        name={field.name}
                                        data-testid='vim-toggle'
                                        checked={field.value}
                                        onCheckedChange={field.onChange}
                                    />
                                )}
                            />
                        </div>

                        <Separator />

                        <FieldGroup className='gap-4'>
                            <Field orientation='horizontal'>
                                <FieldContent>
                                    <FieldLabel
                                        className='text-sm block mb-0.5'
                                        htmlFor={noteTemplateActionId}
                                    >
                                        Note Template
                                    </FieldLabel>
                                    <FieldDescription>
                                        Preset structure for new notes you create
                                    </FieldDescription>
                                </FieldContent>
                                <Button
                                    id={noteTemplateActionId}
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    className='self-center'
                                    onClick={openNoteTemplateDialog}
                                    disabled={isTemplateFetching}
                                >
                                    {isTemplateFetching ? <Spinner /> : null}
                                    Edit
                                </Button>
                            </Field>

                            <Separator />

                            <Field orientation='horizontal'>
                                <FieldContent>
                                    <FieldLabel
                                        className='text-sm block mb-0.5'
                                        htmlFor={noteSnippetsActionId}
                                    >
                                        Note Snippets
                                    </FieldLabel>
                                    <FieldDescription>
                                        Reusable text blocks you can insert with
                                        shortcuts
                                    </FieldDescription>
                                </FieldContent>
                                <Button
                                    id={noteSnippetsActionId}
                                    type='button'
                                    variant='outline'
                                    size='sm'
                                    className='self-center'
                                    onClick={() =>
                                        snippetListRef.current?.handleAddSnippet()
                                    }
                                >
                                    New Snippet
                                </Button>
                            </Field>
                        </FieldGroup>
                        <SnippetList
                            ref={snippetListRef}
                            userId={target}
                            showTitle={false}
                        />
                    </div>
                </section>
            </form>

            <MarkdownEditorDialog
                open={isTemplateOpen}
                onOpenChange={setIsTemplateOpen}
                title='Note Template'
                titleEditable={false}
                description='Edit the markdown template used for new notes.'
                initialContent={noteTemplateContent}
                helpText='This markdown template will be used as the starting content for new notes you create.'
                onConfirm={async (content) => {
                    await saveNoteTemplate.mutateAsync({
                        params: {
                            path: {
                                user_id: target,
                            },
                        },
                        body: {
                            template: content,
                        },
                    });
                }}
            />
        </>
    );
}
