import { useOpenExternalLink } from '@/components/base/external-link-confirm/external-link-confirm';
import { useAuthActions } from '@/hooks/auth/use-auth';
import { useNdjsonQuery } from '@/hooks/query';
import { CradleEditor } from '@/lib/editor/enhancements';
import {
    cradleLinkColorPlugin,
    cradleLinksPlugin,
    headingGutterLineClass,
    headingLineClassPlugin,
    hoveredGutterLineClass,
} from '@/lib/editor/link-plugin';
import {
    highlightNoteIssues,
    locateNoteIssues,
    noteIssueHighlight,
    type NoteIssueRow,
} from '@/lib/editor/note-issues';
import { revealAfterPointerSelection } from '@/lib/editor/plugin-decoration-utils';
import {
    referenceLinksPlugin,
    referenceLinkSyntax,
} from '@/lib/editor/reference-links';
import { renderedCopy } from '@/lib/editor/rendered-copy';
import { codemirrorEditorSyncPeerExtensions } from '@/lib/editor/sync/codemirror-peer';
import {
    connectLiveNote,
    type LiveEditorSyncConnection,
    type LiveNoteSession,
    type LiveStatus,
} from '@/lib/editor/sync/live-connection';
import { ReconnectTimer } from '@/lib/editor/sync/reconnect-timer';
import {
    type LivePeer,
    remoteCursorExtensions,
} from '@/lib/editor/sync/remote-cursors';
import { tablePlugin } from '@/lib/editor/table-plugin';
import { handleLinkClick } from '@/lib/editor/text-editor';
import { cradleThemes } from '@/lib/editor/theme';
import { titleLineExtension } from '@/lib/editor/title-line';
import { logger } from '@/lib/logger';
import {
    acceptCompletion,
    autocompletion,
    closeBrackets,
    closeBracketsKeymap,
} from '@codemirror/autocomplete';
import {
    defaultKeymap,
    history,
    historyKeymap,
    indentWithTab,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import {
    bracketMatching,
    foldKeymap,
    HighlightStyle,
    indentOnInput,
    syntaxHighlighting,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { lintKeymap } from '@codemirror/lint';
import {
    getSearchQuery,
    highlightSelectionMatches,
    openSearchPanel,
    search,
    searchKeymap,
    searchPanelOpen,
    SearchQuery,
    setSearchQuery,
} from '@codemirror/search';
import {
    EditorState,
    Extension,
    Prec,
    StateEffect,
    Transaction,
} from '@codemirror/state';
import {
    drawSelection,
    EditorView,
    highlightActiveLine,
    keymap,
    lineNumbers,
    rectangularSelection,
    ViewPlugin,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { GFM } from '@lezer/markdown';
import {
    additionalMarkdownSyntaxTags,
    baseSyntaxHighlights,
    clickLinkHandler,
    markdownTags,
    prosemarkBaseThemeSetup,
    prosemarkBasicSetup,
    prosemarkMarkdownSyntaxExtensions,
} from '@prosemark/core';
import { htmlBlockExtension } from '@prosemark/render-html';
import { CodeMirror, getCM, vim, Vim } from '@replit/codemirror-vim';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useTheme } from 'next-themes';
import {
    forwardRef,
    memo,
    type RefObject,
    useCallback,
    useEffect,
    useId,
    useImperativeHandle,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { type ConnectionNotice, ConnectionToast } from './connection-toast';
import {
    countText,
    EditorStatusBar,
    formatNoteStatusLabel,
    getSaveStatus,
    type TextCounts,
    type VimMode,
} from './editor-status-bar';
import FindReplace from './find-replace';
import { NoteIssuesPanel } from './note-issues-panel';

type FileDownload = components['schemas']['FileDownload'];
type FileReferenceWithNote = components['schemas']['FileReferenceWithNote'];
type NoteProcessingStatus = components['schemas']['NoteRetrieve']['status'];
type NoteStatusIssue = components['schemas']['NoteStatusIssue'];

const NO_NOTE_ISSUES: NoteStatusIssue[] = [];

// Vim instances whose mode changes already feed the status bar.
const vimModeListeners = new WeakSet<CodeMirror>();

interface RichEditorProps {
    noteid: string;
    markdownContent: string;
    setMarkdownContent: (content: string) => void;
    files: FileReferenceWithNote[];
    /** Uploads files pasted or dropped into the editor. */
    onUploadFiles?: (files: File[]) => void;
    saveNote: () => void;
    additionalExtensions?: Extension[];
    enableEditing?: boolean;
    source?: boolean;
    setLineNumber: (lineNumber: number) => void;
    editorUtils: CradleEditor;
    referenceMappings?: Record<string, FileReferenceWithNote>;
    isSaving?: boolean;
    isDirty?: boolean;
    saveError?: string | null;
    onSaveErrorClick?: () => void;
    onLiveSessionChange?: (session: LiveNoteSession | null) => void;
    onLiveUsersChange?: (users: LivePeer[]) => void;
    noteStatus?: NoteProcessingStatus;
    noteStatusMessage?: string | null;
    noteStatusIssues?: NoteStatusIssue[];
    findCarry: RefObject<FindCarry | null>;
}

/** The find bar of a note's editor that was unmounted with it open. */
export interface FindCarry {
    noteid: string;
    query: SearchQuery;
    replace: boolean;
}

interface RichEditorRef {
    view: EditorView | null;
    openFind: (replace: boolean) => void;
}

// Editing pauses once an edit has gone this long without the server accepting it, so
// a long outage can't pile up unbounded unsaved work; it resumes once they're accepted.
const MAX_UNSENT_MS = 120_000;

// The fold chevron and the space before it fill what .cm-line's 6px left padding
// (CodeMirror's, which prosemark's indents, quotes and code blocks build on) leaves of
// 1rem, so the note's text lines up with page headers and the note bar.
const FOLD_CHEVRON_SIZE = '10px';
const FOLD_GUTTER_INSET = `max(0px, 1rem - 6px - ${FOLD_CHEVRON_SIZE})`;

// Rich mode has only the fold gutter: drop the source-mode gutter chrome from
// cradleTheme (Prec.high) so it reads like prosemark's. Themes live at module level:
// one made inside the extensions memo adds its CSS again on every reconfigure.
const richModeGutter = [
    headingGutterLineClass,
    hoveredGutterLineClass,
    Prec.highest(
        EditorView.theme({
            '.cm-gutters': {
                backgroundColor: 'transparent',
                borderRight: 'none',
            },
            '.cm-foldGutter .cm-gutterElement': {
                fontSize: '0.9rem',
                paddingLeft: FOLD_GUTTER_INSET,
                cursor: 'pointer',
            },
            '.cm-foldGutter .cm-gutter-heading-1': { fontSize: '1.44rem' },
            '.cm-foldGutter .cm-gutter-heading-2': { fontSize: '1.26rem' },
            '.cm-foldGutter .cm-gutter-heading-3': { fontSize: '1.08rem' },
            '.cm-foldGutter .cm-gutterElement > span': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: FOLD_CHEVRON_SIZE,
                height: '1lh',
                padding: '0',
                color: 'transparent',
                position: 'relative',
            },
            '.cm-foldGutter .cm-gutterElement > span::before': {
                content: '""',
                position: 'absolute',
                width: FOLD_CHEVRON_SIZE,
                height: FOLD_CHEVRON_SIZE,
                backgroundColor: 'var(--muted-foreground)',
                mask: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6l4 4 4-4'/%3E%3C/svg%3E") center / contain no-repeat`,
                opacity: '0',
            },
            '.cm-foldGutter .cm-gutterElement.cm-gutter-hovered > span::before': {
                opacity: '1',
            },
            '.cm-foldGutter .cm-gutterElement:hover > span::before': {
                backgroundColor: 'var(--foreground)',
            },
            '.cm-foldGutter .cm-gutterElement > span[title="Unfold line"]::before': {
                transform: 'rotate(-90deg)',
                opacity: '1',
            },
            '.cm-content': { padding: '1rem 1rem 1rem 0' },
        }),
    ),
];

// The editor fills its container and scrolls inside it.
const fillContainer = EditorView.theme({
    '&': { height: '100%' },
    '.cm-scroller': { overflow: 'auto' },
});

// A non-editable editor can't take focus, so its keymaps (Find on Mod-f) would never
// run. The tabindex makes it focusable; the caret stays hidden so the note doesn't look
// editable.
const readOnlyFocus = [
    EditorView.contentAttributes.of({ tabindex: '0' }),
    EditorView.theme({ '.cm-cursorLayer': { display: 'none' } }),
];

// The CodeMirror basics prosemarkBasicSetup() gives rich mode, for source mode, which
// has no prosemark: all but its fold gutter (source mode shows line numbers), its
// formatting keys and its drop cursor, which never shows (the dock handles dragover
// before the editor). Both modes add autocompletion, which brings its own keymap.
const sourceModeSetup = [
    history(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...lintKeymap,
        indentWithTab,
    ]),
    EditorView.lineWrapping,
];

// Vim's `:w` is one command for every editor, so it saves the one it was typed in.
const vimSaves = new WeakMap<EditorView, () => void>();
Vim.defineEx('write', 'w', (cm: CodeMirror) => vimSaves.get(cm.cm6)?.());

const sourceModeSyntaxHighlighting = syntaxHighlighting(
    HighlightStyle.define([
        { tag: markdownTags.headerMark, color: 'var(--pm-header-mark-color)' },
        { tag: markdownTags.listMark, color: 'var(--pm-header-mark-color)' },
        { tag: tags.strong, fontWeight: 'bold' },
        { tag: tags.emphasis, fontStyle: 'italic' },
        { tag: tags.strikethrough, textDecoration: 'line-through' },
        { tag: tags.meta, color: 'var(--pm-muted-color)' },
        { tag: tags.comment, color: 'var(--pm-syntax-comment)' },
        { tag: markdownTags.escapeMark, color: 'var(--pm-muted-color)' },
        { tag: tags.monospace, color: 'var(--pm-syntax-keyword)' },
        {
            tag: markdownTags.linkURL,
            color: 'var(--pm-link-color)',
            textDecoration: 'underline',
        },
        { tag: tags.link, color: 'var(--pm-syntax-link)' },
        { tag: tags.keyword, color: 'var(--pm-syntax-keyword)' },
        {
            tag: [
                tags.atom,
                tags.bool,
                tags.url,
                tags.contentSeparator,
                tags.labelName,
            ],
            color: 'var(--pm-syntax-atom)',
        },
        { tag: [tags.literal, tags.inserted], color: 'var(--pm-syntax-literal)' },
        { tag: [tags.string, tags.deleted], color: 'var(--pm-syntax-string)' },
        {
            tag: [tags.regexp, tags.escape, tags.special(tags.string)],
            color: 'var(--pm-syntax-regexp)',
        },
        {
            tag: tags.definition(tags.variableName),
            color: 'var(--pm-syntax-definition-variable)',
        },
        {
            tag: tags.local(tags.variableName),
            color: 'var(--pm-syntax-local-variable)',
        },
        {
            tag: [tags.typeName, tags.namespace],
            color: 'var(--pm-syntax-type-namespace)',
        },
        { tag: tags.className, color: 'var(--pm-syntax-class-name)' },
        {
            tag: [tags.special(tags.variableName), tags.macroName],
            color: 'var(--pm-syntax-special-variable-macro)',
        },
        {
            tag: tags.definition(tags.propertyName),
            color: 'var(--pm-syntax-definition-property)',
        },
        { tag: tags.invalid, color: 'var(--pm-syntax-invalid)' },
    ]),
);

const RichEditor = forwardRef<RichEditorRef, RichEditorProps>(function RichEditor(
    {
        noteid,
        markdownContent,
        setMarkdownContent,
        files,
        onUploadFiles,
        saveNote,
        additionalExtensions = [],
        enableEditing = true,
        source = false,
        editorUtils,
        setLineNumber,
        referenceMappings: propReferenceMappings,
        isSaving = false,
        isDirty = false,
        saveError = null,
        onSaveErrorClick,
        onLiveSessionChange,
        onLiveUsersChange,
        noteStatus,
        noteStatusMessage,
        noteStatusIssues = NO_NOTE_ISSUES,
        findCarry,
    },
    ref,
) {
    const [isEditorReady, setIsEditorReady] = useState(false);
    const [selectionCounts, setSelectionCounts] = useState<TextCounts | null>(null);
    const [vimMode, setVimMode] = useState<VimMode>('normal');
    const { isLoggedIn } = useAuthActions();
    const { data: profile } = $api.useQuery(
        'get',
        '/users/{user_id}/',
        { params: { path: { user_id: 'me' } } },
        { enabled: isLoggedIn(), meta: { showErrorToast: false } },
    );
    const isDarkMode = useTheme().resolvedTheme === 'dark';
    const router = useRouter();
    const openExternalLink = useOpenExternalLink();
    const routerRef = useRef(router);
    routerRef.current = router;
    const navigate = useCallback((url: string) => {
        const dashboardMatch = url.match(/^\/dashboards\/([^/]+)\/([^/]+)\/?$/);
        if (dashboardMatch) {
            const subtype = dashboardMatch[1];
            const name = dashboardMatch[2];
            if (subtype !== undefined && name !== undefined) {
                routerRef.current.navigate({
                    to: '/dashboards/$subtype/$name',
                    params: {
                        subtype: decodeURIComponent(subtype),
                        name: decodeURIComponent(name),
                    },
                });
                return;
            }
        }
        routerRef.current.navigate({ to: url as any });
    }, []);
    const editorRef = useRef<HTMLDivElement>(null);
    const editorViewRef = useRef<EditorView | null>(null);
    const markdownContentRef = useRef(markdownContent);
    const setMarkdownContentRef = useRef(setMarkdownContent);
    const saveNoteRef = useRef(saveNote);
    const setLineNumberRef = useRef(setLineNumber);
    const onUploadFilesRef = useRef(onUploadFiles);
    const prevNoteIdRef = useRef(noteid);
    const editorSyncInitDocRef = useRef('');
    const [entryColors, setEntryColors] = useState<Map<string, string>>(new Map());

    const onLiveSessionChangeRef = useRef(onLiveSessionChange);
    onLiveSessionChangeRef.current = onLiveSessionChange;
    const [editorSyncEpoch, setEditorSyncEpoch] = useState(0);
    const [livePeers, setLivePeers] = useState<LivePeer[]>([]);
    const [liveUnavailable, setLiveUnavailable] = useState(false);
    const [liveConnected, setLiveConnected] = useState(true);
    const [liveRetryAt, setLiveRetryAt] = useState<number | null>(null);
    const [liveRetry] = useState(() => {
        const retry = new ReconnectTimer(
            () => setEditorSyncEpoch((epoch) => epoch + 1),
            () => setLiveRetryAt(retry.at),
        );
        return retry;
    });
    const [liveReconnectAt, setLiveReconnectAt] = useState<number | null>(null);
    const [editingPaused, setEditingPaused] = useState(false);
    const toastKey = useId();
    const liveUsers = useMemo(
        () => [...new Map(livePeers.map((p) => [p.username, p])).values()],
        [livePeers],
    );
    useEffect(() => {
        onLiveUsersChange?.(liveUsers);
        return () => onLiveUsersChange?.([]);
    }, [liveUsers, onLiveUsersChange]);

    const needsEditorSyncHydration = Boolean(noteid) && enableEditing;
    const [editorSyncHydrated, setEditorSyncHydrated] = useState(
        !needsEditorSyncHydration,
    );
    const [editorSyncSession, setEditorSyncSession] = useState<{
        noteid: string;
        startVersion: number;
        connection: LiveEditorSyncConnection;
    } | null>(null);

    useLayoutEffect(() => {
        setEditorSyncSession((prev) => {
            prev?.connection.close();
            return null;
        });
        if (needsEditorSyncHydration) setEditorSyncHydrated(false);
        else setEditorSyncHydrated(true);
    }, [noteid, needsEditorSyncHydration, editorSyncEpoch]);

    useEffect(() => {
        let cancelled = false;
        if (!needsEditorSyncHydration) {
            setEditorSyncHydrated(true);
            setLiveUnavailable(false);
            return () => {
                cancelled = true;
            };
        }
        let conn: LiveEditorSyncConnection | null = null;
        let stopResetListener: (() => void) | undefined;
        const unavailable = () => {
            setLiveUnavailable(true);
            setEditorSyncHydrated(true);
            liveRetry.schedule();
        };
        void (async () => {
            const live = await connectLiveNote(noteid);
            if (cancelled) {
                live?.close();
                return;
            }
            if (!live) {
                unavailable();
                return;
            }
            conn = live;
            try {
                const { version, doc } = await conn.getDocument();
                if (cancelled) return;
                editorSyncInitDocRef.current = doc;
                const view = editorViewRef.current;
                if (view && view.state.doc.toString() !== doc) {
                    view.dispatch({
                        changes: { from: 0, to: view.state.doc.length, insert: doc },
                        annotations: Transaction.addToHistory.of(false),
                    });
                }
                setEditorSyncSession({
                    noteid,
                    startVersion: version,
                    connection: conn,
                });
                if (doc !== (markdownContentRef.current ?? '')) {
                    setMarkdownContentRef.current(doc);
                }
                stopResetListener = live.live.onReset(() =>
                    setEditorSyncEpoch((epoch) => epoch + 1),
                );
                onLiveSessionChangeRef.current?.(live.live);
                liveRetry.resetBackoff();
                setLiveUnavailable(false);
                setEditorSyncHydrated(true);
            } catch {
                conn.close();
                conn = null;
                if (!cancelled) unavailable();
            }
        })();
        return () => {
            cancelled = true;
            liveRetry.cancel();
            stopResetListener?.();
            if (conn) onLiveSessionChangeRef.current?.(null);
            conn?.close();
        };
    }, [needsEditorSyncHydration, noteid, editorSyncEpoch, liveRetry]);

    useEffect(() => {
        liveRetry.resetBackoff();
    }, [liveRetry, noteid]);

    const syncExtensions = useMemo(() => {
        if (!editorSyncSession || editorSyncSession.noteid !== noteid) return [];
        const { connection, startVersion } = editorSyncSession;
        const { live } = connection;
        return [
            ...codemirrorEditorSyncPeerExtensions(startVersion, connection),
            ...remoteCursorExtensions(live, setLivePeers),
        ];
    }, [editorSyncSession, noteid]);

    const liveSession =
        editorSyncSession?.noteid === noteid ? editorSyncSession.connection.live : null;
    const canEdit =
        enableEditing &&
        (!needsEditorSyncHydration || (!!liveSession && !editingPaused));

    useEffect(() => {
        setLiveConnected(true);
        setEditingPaused(false);
        if (!liveSession) return;
        let since: number | null = null;
        let pauseTimer: ReturnType<typeof setTimeout> | undefined;
        const apply = ({ connected, reconnectAt, unsentSince }: LiveStatus) => {
            setLiveConnected(connected);
            setLiveReconnectAt(reconnectAt);
            if (unsentSince === since) return;
            since = unsentSince;
            clearTimeout(pauseTimer);
            setEditingPaused(false);
            if (unsentSince === null) return;
            pauseTimer = setTimeout(
                () => setEditingPaused(true),
                Math.max(0, unsentSince + MAX_UNSENT_MS - Date.now()),
            );
        };
        apply(liveSession.getStatus());
        const unsubscribe = liveSession.subscribe(apply);
        return () => {
            unsubscribe();
            clearTimeout(pauseTimer);
        };
    }, [liveSession]);

    const onUpdate = useMemo(
        () =>
            EditorView.updateListener.of((u) => {
                if (u.docChanged) setMarkdownContentRef.current(u.state.doc.toString());
                if (u.docChanged || u.selectionSet) {
                    const sel = u.state.selection.main;
                    const next = sel.empty
                        ? null
                        : countText(u.state.sliceDoc(sel.from, sel.to));
                    setSelectionCounts((prev) =>
                        prev?.words === next?.words && prev?.chars === next?.chars
                            ? prev
                            : next,
                    );
                }
                const cm = getCM(u.view);
                if (cm && !vimModeListeners.has(cm)) {
                    vimModeListeners.add(cm);
                    setVimMode('normal');
                    cm.on('vim-mode-change', (e: { mode: VimMode }) =>
                        setVimMode(e.mode),
                    );
                }
                const line = u.state.doc.lineAt(u.state.selection.main.head).number;
                setLineNumberRef.current(line);
            }),
        [],
    );

    const downloadFile = useMutation({
        mutationFn: async (fileId: string) => {
            const { data, error, response } = await fetchClient.GET(
                '/files/{file_id}/download/',
                {
                    params: {
                        path: {
                            file_id: fileId,
                        },
                    },
                },
            );
            if (error) throw { response, error };
            return {
                presigned_url: data!.presigned_url,
                expires_at: data!.expires_at,
            } satisfies FileDownload;
        },
        meta: {
            suppressNotification: true,
        },
    });

    const { data: entryClasses } = useNdjsonQuery({
        path: '/entry-classes/stream/',
        refetchOnWindowFocus: false,
        meta: { showErrorToast: false, suppressNotification: true },
    });

    useEffect(() => {
        if (entryClasses == null) return;
        const results = entryClasses;
        const map = new Map<string, string>();
        for (const entry of results) {
            if (entry.color) {
                map.set(entry.subtype, entry.color);
            }
        }
        setEntryColors((prev) => {
            if (
                prev.size !== map.size ||
                [...prev.entries()].some(([k, v]) => map.get(k) !== v) ||
                [...map.entries()].some(([k, v]) => prev.get(k) !== v)
            )
                return map;
            return prev;
        });
    }, [entryClasses]);

    const downloadMutateRef = useRef(downloadFile.mutateAsync);
    downloadMutateRef.current = downloadFile.mutateAsync;

    const fileDownloadFn = useCallback(
        async (file: { fileId: string }): Promise<FileDownload> => {
            return await downloadMutateRef.current(file.fileId);
        },
        [],
    );

    const cradleTheme = cradleThemes[isDarkMode ? 'dark' : 'light'];

    useImperativeHandle(
        ref,
        () => ({
            get view() {
                return editorViewRef.current;
            },
            openFind(replace: boolean) {
                const view = editorViewRef.current;
                if (!view) return;
                if (replace || !searchPanelOpen(view.state))
                    setFindReplaceOpen(replace);
                openSearchPanel(view);
            },
        }),
        [],
    );

    useEffect(() => {
        markdownContentRef.current = markdownContent;
    }, [markdownContent]);

    useEffect(() => {
        setMarkdownContentRef.current = setMarkdownContent;
        saveNoteRef.current = saveNote;
        setLineNumberRef.current = setLineNumber;
        onUploadFilesRef.current = onUploadFiles;
    }, [setMarkdownContent, saveNote, setLineNumber, onUploadFiles]);

    const fileUploadInteractionHandler = useMemo(() => {
        return Prec.high(
            EditorView.domEventHandlers({
                paste: (event, view) => {
                    if (view.state.readOnly || !onUploadFilesRef.current) return false;
                    const items = event.clipboardData?.items;
                    if (!items) return false;

                    const pastedFiles: File[] = [];
                    let hasText = false;
                    for (let i = 0; i < items.length; i++) {
                        const item = items[i];
                        if (!item) continue;
                        if (item.kind === 'file') {
                            const file = item.getAsFile();
                            if (file) pastedFiles.push(file);
                        } else if (
                            item.kind === 'string' &&
                            (item.type === 'text/plain' || item.type === 'text/html')
                        ) {
                            hasText = true;
                        }
                    }

                    if (pastedFiles.length > 0 && !hasText) {
                        event.preventDefault();
                        onUploadFilesRef.current(pastedFiles);
                        return true;
                    }
                    return false;
                },
                dragover: (event, view) => {
                    if (view.state.readOnly || !onUploadFilesRef.current) return false;
                    const types = event.dataTransfer?.types;
                    if (!types) return false;

                    const includesFiles = Array.from(types).some(
                        (type) => type === 'Files' || type === 'application/x-moz-file',
                    );
                    if (!includesFiles) return false;

                    event.preventDefault();
                    if (event.dataTransfer) {
                        event.dataTransfer.dropEffect = 'copy';
                    }
                    return true;
                },
                drop: (event, view) => {
                    if (view.state.readOnly || !onUploadFilesRef.current) return false;
                    const droppedFiles = Array.from(event.dataTransfer?.files ?? []);
                    if (droppedFiles.length === 0) return false;

                    event.preventDefault();
                    onUploadFilesRef.current(droppedFiles);
                    return true;
                },
            }),
        );
    }, []);

    const referenceMappings = useMemo(() => {
        if (propReferenceMappings) return propReferenceMappings;
        const mappings: Record<string, FileReferenceWithNote> = {};
        for (const file of files) {
            if (file.id) mappings[file.id] = file;
            mappings[`${file.id}-${file.name}`] = file;
        }
        return mappings;
    }, [files, propReferenceMappings]);

    const languageExtension = useMemo(
        () =>
            yamlFrontmatter({
                content: markdown({
                    codeLanguages: languages,
                    extensions: [
                        GFM,
                        CradleEditor.extension(),
                        referenceLinkSyntax(referenceMappings || {}),
                        ...(source
                            ? [additionalMarkdownSyntaxTags]
                            : [prosemarkMarkdownSyntaxExtensions]),
                    ],
                }),
            }),
        [referenceMappings, source],
    );

    const decorationPlugins = useMemo(
        () => [
            cradleLinksPlugin(entryColors, navigate, source),
            cradleLinkColorPlugin(entryColors, source),
            headingLineClassPlugin(source),
            referenceLinksPlugin(referenceMappings, fileDownloadFn, source),
            tablePlugin(entryColors, navigate, source),
        ],
        [entryColors, navigate, source, referenceMappings, fileDownloadFn],
    );

    const [findPanel, setFindPanel] = useState<{
        dom: HTMLElement;
        view: EditorView;
        query: SearchQuery;
    } | null>(null);
    const [findReplaceOpen, setFindReplaceOpen] = useState(false);
    const findReplaceOpenRef = useRef(findReplaceOpen);
    findReplaceOpenRef.current = findReplaceOpen;
    const searchExtension = useMemo(
        () =>
            search({
                createPanel: (view) => {
                    const dom = document.createElement('div');
                    dom.className = 'cm-find-panel';
                    const show = () =>
                        setFindPanel({ dom, view, query: getSearchQuery(view.state) });
                    return {
                        dom,
                        top: true,
                        mount: show,
                        update: (update) => {
                            const queryChanged = update.transactions.some((tr) =>
                                tr.effects.some((e) => e.is(setSearchQuery)),
                            );
                            if (queryChanged) show();
                        },
                        destroy: () =>
                            setFindPanel((panel) =>
                                panel?.dom === dom ? null : panel,
                            ),
                    };
                },
            }),
        [],
    );

    const extensions = useMemo(() => {
        const onLinkClick = handleLinkClick(navigate, openExternalLink);
        const exts: Extension[] = [
            ...decorationPlugins,
            noteIssueHighlight,
            languageExtension,
            ...(!source
                ? [
                      prosemarkBasicSetup(),
                      prosemarkBaseThemeSetup(),
                      htmlBlockExtension,
                      renderedCopy,
                      revealAfterPointerSelection,
                      titleLineExtension,
                      clickLinkHandler.of(openExternalLink),
                      EditorView.domEventHandlers({ click: onLinkClick }),
                      ViewPlugin.define((view) => {
                          view.contentDOM.addEventListener('auxclick', onLinkClick);
                          return {
                              destroy: () =>
                                  view.contentDOM.removeEventListener(
                                      'auxclick',
                                      onLinkClick,
                                  ),
                          };
                      }),
                      baseSyntaxHighlights,
                  ]
                : [sourceModeSetup, sourceModeSyntaxHighlighting]),
            fileUploadInteractionHandler,
            Prec.high(cradleTheme),
            searchExtension,
            highlightSelectionMatches(),
            drawSelection(),
            rectangularSelection(),
            ...(canEdit ? [highlightActiveLine()] : []),
            Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
            EditorState.readOnly.of(!canEdit),
            EditorView.editable.of(canEdit),
            ...(canEdit ? [] : readOnlyFocus),
            EditorView.contentAttributes.of({ 'aria-label': 'Note editor' }),
            onUpdate,
            keymap.of([
                {
                    key: 'Mod-s',
                    run: (cm: EditorView) => {
                        if (!canEdit) return false;
                        setMarkdownContentRef.current(cm.state.doc.toString());
                        saveNoteRef.current();
                        return true;
                    },
                },
            ]),
            autocompletion({ interactionDelay: 0 }),
            ...editorUtils.autocomplete(),
            editorUtils.lint(),
            fillContainer,
            ...additionalExtensions,
            ...syncExtensions,
        ];

        exts.push(source ? lineNumbers() : richModeGutter);

        return profile?.vim_mode ? [vim(), ...exts] : exts;
    }, [
        editorUtils,
        languageExtension,
        profile?.vim_mode,
        additionalExtensions,
        decorationPlugins,
        source,
        canEdit,
        cradleTheme,
        fileUploadInteractionHandler,
        navigate,
        openExternalLink,
        onUpdate,
        searchExtension,
        syncExtensions,
    ]);

    useEffect(() => {
        if (editorViewRef.current) {
            editorViewRef.current.dispatch({
                effects: [StateEffect.reconfigure.of(extensions)],
            });
        }
    }, [extensions]);

    useEffect(() => {
        if (prevNoteIdRef.current !== noteid) {
            if (editorViewRef.current) {
                editorViewRef.current.destroy();
                editorViewRef.current = null;
                setIsEditorReady(false);
                setSelectionCounts(null);
                setVimMode('normal');
            }
            prevNoteIdRef.current = noteid;
        }
    }, [noteid]);

    useEffect(() => {
        if (!editorViewRef.current && editorRef.current && extensions.length > 0) {
            if (needsEditorSyncHydration && !editorSyncHydrated) return;
            try {
                const initialDoc =
                    editorSyncSession && editorSyncSession.noteid === noteid
                        ? editorSyncInitDocRef.current
                        : markdownContent;
                logger.debug('Editor init', {
                    noteId: noteid,
                    initialDocLength: initialDoc.length,
                    extensionsCount: extensions.length,
                });
                const state = EditorState.create({
                    doc: initialDoc,
                    extensions,
                });

                const view = new EditorView({
                    state,
                    parent: editorRef.current,
                });

                editorViewRef.current = view;
                vimSaves.set(view, () => {
                    try {
                        setMarkdownContentRef.current(view.state.doc.toString());
                        saveNoteRef.current();
                    } catch (error) {
                        toast.error(
                            'Failed to save note. Please try again with Ctrl-S.',
                        );
                        logger.error('Save via Vim :w failed', error);
                    }
                });
                if (findCarry.current?.noteid === noteid) {
                    const { query, replace } = findCarry.current;
                    setFindReplaceOpen(replace);
                    view.dispatch({ effects: setSearchQuery.of(query) });
                    openSearchPanel(view);
                }
                setIsEditorReady(true);
            } catch (error) {
                logger.error('Editor init failed', error);
                toast.error(
                    `Failed to initialize editor: ${error instanceof Error ? error.message : 'Unknown error'}. Please refresh the page.`,
                );
            }
        }
    }, [
        noteid,
        markdownContent,
        extensions,
        editorSyncHydrated,
        needsEditorSyncHydration,
        editorSyncSession,
        findCarry,
    ]);

    useEffect(() => {
        return () => {
            const view = editorViewRef.current;
            if (view) {
                findCarry.current = searchPanelOpen(view.state)
                    ? {
                          noteid: prevNoteIdRef.current,
                          query: getSearchQuery(view.state),
                          replace: findReplaceOpenRef.current,
                      }
                    : null;
                view.destroy();
                editorViewRef.current = null;
            }
        };
    }, [findCarry]);

    useEffect(() => {
        const view = editorViewRef.current;
        if (!view) return;
        if (editorSyncSession && editorSyncSession.noteid === noteid) return;

        const currentContent = view.state.doc.toString();
        if (currentContent === markdownContent) return;

        const cursorPos = view.state.selection.main.head;
        const nextCursorPos = Math.min(cursorPos, markdownContent.length);

        view.dispatch({
            changes: {
                from: 0,
                to: currentContent.length,
                insert: markdownContent,
            },
            selection: { anchor: nextCursorPos, head: nextCursorPos },
            annotations: Transaction.addToHistory.of(false),
        });
    }, [markdownContent, editorSyncSession, noteid]);

    const counts = useMemo(() => countText(markdownContent), [markdownContent]);
    const noteIssueRows = useMemo(
        () => locateNoteIssues(markdownContent, noteStatusIssues),
        [markdownContent, noteStatusIssues],
    );
    const [issuesOpen, setIssuesOpen] = useState(false);
    if (issuesOpen && noteIssueRows.length === 0) setIssuesOpen(false);
    const issuesPanelId = useId();
    const issuesToggleRef = useRef<HTMLButtonElement>(null);
    const entryClassSubtypes =
        entryClasses?.map((entryClass) => entryClass.subtype) ?? [];
    useEffect(() => {
        const view = editorViewRef.current;
        if (view && isEditorReady) highlightNoteIssues(view, noteIssueRows);
    }, [noteIssueRows, isEditorReady]);
    const jumpToNoteIssue = useCallback((pos: number, focus: boolean) => {
        const view = editorViewRef.current;
        if (!view) return;
        if (pos > view.state.doc.length) return;
        view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        if (focus) view.focus();
    }, []);
    const replaceNoteIssue = (row: NoteIssueRow, text: string) => {
        const view = editorViewRef.current;
        if (!view || row.from === null || row.to === null) return;
        if (view.state.sliceDoc(row.from, row.to) !== row.text) return;
        view.dispatch({
            changes: { from: row.from, to: row.to, insert: text },
            effects: EditorView.scrollIntoView(row.from, { y: 'nearest' }),
            userEvent: 'input.replace',
        });
    };
    const saveStatus = getSaveStatus(markdownContent, isSaving, isDirty, !!saveError);

    const noteStatusBadgeDescription =
        noteStatusMessage?.trim() ||
        (noteStatus
            ? `Note status: ${formatNoteStatusLabel(noteStatus)}`
            : 'Note status unavailable');

    const connectionNotice: ConnectionNotice | null =
        needsEditorSyncHydration && liveUnavailable
            ? 'unreachable'
            : !liveSession
              ? null
              : editingPaused
                ? 'paused'
                : !liveConnected
                  ? 'offline'
                  : null;

    const retryLiveNow = useCallback(() => liveRetry.retrySoon(), [liveRetry]);
    const reconnect =
        needsEditorSyncHydration && liveUnavailable
            ? { at: liveRetryAt, now: retryLiveNow }
            : liveSession && !liveConnected
              ? { at: liveReconnectAt, now: liveSession.reconnectNow }
              : null;

    return (
        <div className='h-full w-full flex flex-col overflow-hidden'>
            <ConnectionToast
                id={`live-connection-${toastKey}`}
                notice={connectionNotice}
                reconnect={reconnect}
            />
            <div className='flex-1 min-h-0 relative'>
                <div
                    id='codemirror-container'
                    ref={editorRef}
                    className='absolute inset-0 rich-editor markdown-body'
                />
            </div>
            {findPanel &&
                createPortal(
                    <FindReplace
                        view={findPanel.view}
                        query={findPanel.query}
                        canReplace={canEdit}
                        replaceOpen={findReplaceOpen}
                        onReplaceOpenChange={setFindReplaceOpen}
                    />,
                    findPanel.dom,
                )}

            {issuesOpen && (
                <NoteIssuesPanel
                    id={issuesPanelId}
                    rows={noteIssueRows}
                    entryClassSubtypes={entryClassSubtypes}
                    onSelect={jumpToNoteIssue}
                    onReplace={canEdit ? replaceNoteIssue : undefined}
                    onClose={() => {
                        setIssuesOpen(false);
                        issuesToggleRef.current?.focus();
                    }}
                />
            )}

            <EditorStatusBar
                counts={counts}
                selection={selectionCounts}
                vimMode={profile?.vim_mode ? vimMode : null}
                liveStatus={connectionNotice ?? (liveSession ? 'live' : null)}
                saveStatus={saveStatus}
                saveError={saveError}
                onSaveErrorClick={onSaveErrorClick}
                noteStatus={noteStatus}
                noteStatusDescription={noteStatusBadgeDescription}
                noteIssueCount={noteIssueRows.length}
                issuesOpen={issuesOpen}
                issuesPanelId={issuesPanelId}
                issuesToggleRef={issuesToggleRef}
                onIssuesToggle={() => setIssuesOpen((open) => !open)}
            />
        </div>
    );
});

export default memo(RichEditor, (prevProps, nextProps) => {
    return (
        prevProps.noteid === nextProps.noteid &&
        prevProps.markdownContent === nextProps.markdownContent &&
        prevProps.files === nextProps.files &&
        prevProps.additionalExtensions === nextProps.additionalExtensions &&
        prevProps.source === nextProps.source &&
        prevProps.enableEditing === nextProps.enableEditing &&
        prevProps.editorUtils === nextProps.editorUtils &&
        prevProps.onUploadFiles === nextProps.onUploadFiles &&
        prevProps.setMarkdownContent === nextProps.setMarkdownContent &&
        prevProps.saveNote === nextProps.saveNote &&
        prevProps.setLineNumber === nextProps.setLineNumber &&
        prevProps.referenceMappings === nextProps.referenceMappings &&
        prevProps.isSaving === nextProps.isSaving &&
        prevProps.isDirty === nextProps.isDirty &&
        prevProps.saveError === nextProps.saveError &&
        prevProps.onSaveErrorClick === nextProps.onSaveErrorClick &&
        prevProps.onLiveSessionChange === nextProps.onLiveSessionChange &&
        prevProps.onLiveUsersChange === nextProps.onLiveUsersChange &&
        prevProps.noteStatus === nextProps.noteStatus &&
        prevProps.noteStatusMessage === nextProps.noteStatusMessage &&
        prevProps.noteStatusIssues === nextProps.noteStatusIssues
    );
});
