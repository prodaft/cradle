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
import { Field, FieldLabel, FieldTitle } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useAuthActions } from '@/hooks/auth/use-auth';
import { CradleEditor } from '@/lib/editor/enhancements';
import {
    sourceModeSetup,
    sourceModeSyntaxHighlighting,
} from '@/lib/editor/source-mode';
import { cradleThemes } from '@/lib/editor/theme';
import type { DialogRootChangeEventDetails } from '@base-ui/react/dialog';
import { markdown } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { languages } from '@codemirror/language-data';
import { highlightSelectionMatches } from '@codemirror/search';
import { EditorState, type Extension, Prec, StateEffect } from '@codemirror/state';
import {
    drawSelection,
    EditorView,
    highlightActiveLine,
    lineNumbers,
    placeholder,
    rectangularSelection,
} from '@codemirror/view';
import { GFM } from '@lezer/markdown';
import { additionalMarkdownSyntaxTags } from '@prosemark/core';
import { vim } from '@replit/codemirror-vim';
import { $api } from '@services/openapi/client';
import { useTheme } from 'next-themes';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * MarkdownEditorDialog component props
 */
interface MarkdownEditorDialogProps {
    /** Callback function when content is confirmed, receives content and title */
    onConfirm: (content: string, title: string) => Promise<void>;
    /** Title for the modal/note */
    title?: string;
    /** Whether the title is editable */
    titleEditable?: boolean;
    /** Whether the dialog is open */
    open: boolean;
    /** Callback when dialog open state changes */
    onOpenChange: (open: boolean) => void;
    /** Initial markdown content */
    initialContent?: string;
    /** Optional help text to display below the editor - can be a string or React node */
    helpText?: React.ReactNode;
    /** Optional description shown below the dialog title */
    description?: string;
}

// Note source mode's language, without the note's file references
const noteMarkdown = yamlFrontmatter({
    content: markdown({
        codeLanguages: languages,
        extensions: [GFM, CradleEditor.extension(), additionalMarkdownSyntaxTags],
    }),
});

const editorSize = EditorView.theme({
    '&': { height: '400px' },
    '.cm-scroller': { overflow: 'auto' },
});

/** The note editor's source mode as a controlled input. */
function MarkdownSourceEditor({
    value,
    onChange,
    labelledBy,
    vimMode,
}: {
    value: string;
    onChange: (value: string) => void;
    labelledBy: string;
    vimMode: boolean;
}): React.ReactElement {
    const parentRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const isDarkMode = useTheme().resolvedTheme === 'dark';

    const extensions = useMemo(() => {
        const exts: Extension[] = [
            noteMarkdown,
            sourceModeSetup,
            sourceModeSyntaxHighlighting,
            Prec.high(cradleThemes[isDarkMode ? 'dark' : 'light']),
            highlightSelectionMatches(),
            drawSelection(),
            rectangularSelection(),
            highlightActiveLine(),
            lineNumbers(),
            placeholder('Write your markdown content here...'),
            EditorView.contentAttributes.of({ 'aria-labelledby': labelledBy }),
            EditorView.updateListener.of((update) => {
                if (update.docChanged) onChangeRef.current(update.state.doc.toString());
            }),
            editorSize,
        ];
        return vimMode ? [vim(), ...exts] : exts;
    }, [isDarkMode, labelledBy, vimMode]);
    const initialRef = useRef({ value, extensions });

    useEffect(() => {
        const view = new EditorView({
            state: EditorState.create({
                doc: initialRef.current.value,
                extensions: initialRef.current.extensions,
            }),
            parent: parentRef.current!,
        });
        viewRef.current = view;
        return () => {
            view.destroy();
            viewRef.current = null;
        };
    }, []);

    useEffect(() => {
        viewRef.current?.dispatch({ effects: StateEffect.reconfigure.of(extensions) });
    }, [extensions]);

    useEffect(() => {
        const view = viewRef.current;
        if (view && value !== view.state.doc.toString()) {
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: value },
            });
        }
    }, [value]);

    return <div ref={parentRef} />;
}

/**
 * MarkdownEditorDialog component - provides a markdown editor with syntax highlighting
 *
 * Uses CodeMirror for markdown editing with support for code blocks in multiple languages.
 *
 * @example
 * ```tsx
 * const [open, setOpen] = useState(false);
 * <MarkdownEditorDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   title="My Note"
 *   titleEditable={true}
 *   initialContent="# Hello World"
 *   onConfirm={(content, title) => console.log(content, title)}
 *   helpText="This note will be saved to your collection"
 * />
 *
 * // With custom HTML
 * <MarkdownEditorDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   title="My Note"
 *   titleEditable={true}
 *   initialContent="# Hello World"
 *   onConfirm={(content, title) => console.log(content, title)}
 *   helpText={<div>Custom <strong>HTML</strong> content</div>}
 * />
 * ```
 */
export default function MarkdownEditorDialog({
    onConfirm,
    title,
    titleEditable = false,
    open,
    onOpenChange,
    initialContent = '',
    helpText,
    description = 'Edit markdown content below.',
}: MarkdownEditorDialogProps): React.ReactElement {
    const [userInput, setUserInput] = useState(initialContent);
    const [noteTitle, setNoteTitle] = useState(title || '');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const titleFieldId = useId();
    const contentLabelId = useId();
    const editorBoxRef = useRef<HTMLDivElement>(null);
    const { isLoggedIn } = useAuthActions();
    const { data: profile } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: 'me' } } },
        { enabled: isLoggedIn(), meta: { showErrorToast: false } },
    );
    const vimMode = !!profile?.vim_mode;

    useEffect(() => {
        if (open) {
            setUserInput(initialContent ?? '');
            setNoteTitle(title ?? '');
        } else {
            setIsSubmitting(false);
        }
    }, [open, initialContent, title]);

    const handleConfirm = async () => {
        setIsSubmitting(true);
        try {
            await onConfirm(userInput, noteTitle);
            onOpenChange(false);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setNoteTitle(e.target.value);
    };

    const handleOpenChange = (
        nextOpen: boolean,
        details: DialogRootChangeEventDetails,
    ) => {
        if (details.reason === 'escape-key') {
            const { defaultPrevented, target } = details.event;
            const inEditor = editorBoxRef.current?.contains(target as Node | null);
            if (defaultPrevented || (vimMode && inEditor)) {
                details.cancel();
                return;
            }
        }
        onOpenChange(nextOpen);
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title ?? 'Note Snippet'}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>

                {titleEditable && (
                    <Field>
                        <FieldLabel htmlFor={titleFieldId}>Title</FieldLabel>
                        <Input
                            id={titleFieldId}
                            type='text'
                            value={noteTitle}
                            onChange={handleTitleChange}
                            placeholder='Enter title'
                        />
                    </Field>
                )}

                {/* Editor Section */}
                <Field>
                    <FieldTitle id={contentLabelId}>Content</FieldTitle>
                    <div
                        ref={editorBoxRef}
                        className='border border-border rounded-lg overflow-hidden'
                    >
                        <MarkdownSourceEditor
                            value={userInput}
                            onChange={setUserInput}
                            labelledBy={contentLabelId}
                            vimMode={vimMode}
                        />
                    </div>
                </Field>

                {/* Help Text Section */}
                {helpText && (
                    <div className='p-4 border border-border bg-secondary/30 rounded-lg'>
                        <div className='flex items-start gap-3'>
                            <div className='w-2 h-2 rounded-full bg-primary mt-1.5 flex-shrink-0' />
                            <div className='text-xs text-muted-foreground leading-relaxed'>
                                {helpText}
                            </div>
                        </div>
                    </div>
                )}

                <DialogFooter>
                    <DialogClose
                        render={
                            <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                disabled={isSubmitting}
                            />
                        }
                    >
                        Cancel
                    </DialogClose>
                    <Button
                        type='button'
                        variant='default'
                        size='sm'
                        onClick={handleConfirm}
                        disabled={isSubmitting}
                    >
                        {isSubmitting ? 'Saving...' : 'Save'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
