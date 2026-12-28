import { AlertDialogAction } from '@/components/custom/alert-dialog';
import { ConfirmDialog } from '@/components/custom/confirm-dialog';
import { TooltipHint } from '@/components/custom/tooltip';
import EnrichmentRequestDialog from '@/components/domain/enrichment/dialogs/enrichment-request-dialog';
import ShareNoteDialog from '@/components/domain/notes/dialogs/share-note-dialog';
import { notePageParams } from '@/components/domain/notes/note-search-schema';
import RestrictedNote from '@/components/domain/notes/restricted-note';
import ReportGenerationDialog from '@/components/domain/reports/dialogs/report-generation-dialog';
import LoadError from '@/components/feedback/load-error';
import {
    useDockPanelTab,
    useDockPanelTabPresence,
    type DockPanelTabMetadata,
    type DockPanelTabPresence,
} from '@/components/layout/dock-panel-tab-context';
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
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
} from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import { triggerSessionExpiredOnce } from '@/contexts/query/query-client';
import { useAuthState } from '@/hooks/auth/use-auth';
import { apiKey, queryKeys } from '@/hooks/query';
import {
    isLoadFailure,
    isRetryableError,
    parseAPIError,
    parseQueryError,
} from '@/lib/api';
import { useFormatDateTime } from '@/lib/date-format';
import { CradleEditor } from '@/lib/editor/enhancements';
import extractHeaderHierarchy, { HeaderNode } from '@/lib/editor/outline';
import type { LiveNoteSession, LiveStatus } from '@/lib/editor/sync/live-connection';
import type { LivePeer } from '@/lib/editor/sync/remote-cursors';
import { formatFileSize } from '@/lib/files';
import { parseMarkdownInline } from '@/lib/parser/parse';
import { cn, pluralize } from '@/lib/utils';
import { Prec } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { PaperclipIcon, XIcon } from '@phosphor-icons/react';
import { SessionExpiredException } from '@services/openapi/auth-exceptions';
import { $api, fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams, useRouter, useSearch } from '@tanstack/react-router';
import React, {
    Fragment,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { toast } from 'sonner';
import GraphExplorer from '../graph/graph-explorer';
import NoteGraphSearch from '../graph/note-graph-search';
import ActionsDropdown from './actions-dropdown';
import {
    SIDEBAR_SECTION_TITLES,
    SIDEBAR_SECTIONS,
    ViewMode,
    type SidebarSection,
} from './constants';
import FilesOutline from './files-outline';
import NoteBar from './note-bar';
import NoteHistory from './note-history';
import NoteOutline from './note-outline';
import ReferencesOutline from './references-outline';
import RichEditor, { type FindCarry } from './rich-editor';
import { useNoteFileUploads } from './use-note-file-uploads';

type FileReferenceWithNote = components['schemas']['FileReferenceWithNote'];
type NoteRetrieve = components['schemas']['NoteRetrieve'];

const CONFLICT_MESSAGE = 'This note was changed by someone else since you loaded it.';
type NoteMetadata = { title?: string; description?: string };

interface LocationState {
    from?: { pathname: string };
    state?: {
        notes?: NoteRetrieve[];
        [key: string]: unknown;
    };
}

const EMPTY_FILES: FileReferenceWithNote[] = [];
const EMPTY_ENTRY_CLASSES: string[] = [];

const SIDEBAR_SECTIONS_KEY = 'noteSidebarSections';

/** Sidebar sections to show, top to bottom in the order they were turned on. */
function readSidebarSections(): SidebarSection[] {
    try {
        const stored: unknown = JSON.parse(
            localStorage.getItem(SIDEBAR_SECTIONS_KEY) ?? 'null',
        );
        if (Array.isArray(stored)) {
            return SIDEBAR_SECTIONS.filter((section) => stored.includes(section)).sort(
                (a, b) => stored.indexOf(a) - stored.indexOf(b),
            );
        }
    } catch {
        // Unreadable value: fall through to the default.
    }
    // Before sections, the sidebar held only the outline.
    return localStorage.getItem('showOutline') === 'true' ? ['outline'] : [];
}

export default function NoteViewer() {
    const formatDateTime = useFormatDateTime();
    const params = useParams({
        from: '/_authenticated/notes/$id' as any,
        strict: false,
    });
    const router = useRouter();
    const location = useLocation();
    const search = useSearch({ from: '/_authenticated/notes/$id' }) as {
        source?: boolean;
        view?: ViewMode;
        share?: string;
    };
    const richEditor: boolean =
        search.source !== undefined
            ? !search.source
            : localStorage.getItem('richEditor') !== 'false';
    const activeView: ViewMode = search.view || ViewMode.CONTENT;

    const queryClient = useQueryClient();
    const noteId = useMemo(() => {
        const routeId = (params as { id?: string }).id;
        if (routeId) {
            return routeId;
        }
        const match = location.pathname.match(/\/notes\/([^/]+)/);
        return match?.[1] ?? '';
    }, [params, location.pathname]);
    const locationState = (location.state as LocationState) || {};
    const { isAdmin, userId } = useAuthState();
    const { from } = locationState;

    const [note, setNote] = useState<NoteRetrieve | null>(null);
    const [markdownContent, setMarkdownContent] = useState('');
    const [isEnrichOpen, setIsEnrichOpen] = useState(false);
    const [enrichmentEntities, setEnrichmentEntities] = useState<
        Promise<Array<{ type: string; value: string }>> | undefined
    >(undefined);
    const [enrichmentArtifacts, setEnrichmentArtifacts] = useState<
        Promise<string> | undefined
    >(undefined);
    const [isReportOpen, setIsReportOpen] = useState(false);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [isUnpublishOpen, setIsUnpublishOpen] = useState(false);
    const [isShareOpen, setIsShareOpen] = useState(false);
    const [isAboutOpen, setIsAboutOpen] = useState(false);
    const [files, setFiles] = useState<FileReferenceWithNote[]>([]);
    const [initialMarkdown, setInitialMarkdown] = useState('');
    const [isFleeting, setIsFleeting] = useState(false);
    const [enableEditing, setEnableEditing] = useState(false);
    const [isDirty, setIsDirty] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [isConflictOpen, setIsConflictOpen] = useState(false);
    const [liveSession, setLiveSession] = useState<LiveNoteSession | null>(null);
    const [liveUsers, setLiveUsers] = useState<LivePeer[]>([]);
    const liveSessionRef = useRef<LiveNoteSession | null>(null);
    const liveUnsentRef = useRef(false);
    const [sidebarSections, setSidebarSections] =
        useState<SidebarSection[]>(readSidebarSections);
    const isSidebarOpen = sidebarSections.length > 0;
    const [lineNumber, setLineNumber] = useState(0);
    const [noteOutline, setNoteOutline] = useState<HeaderNode[]>([]);
    const [isLspLoaded, setIsLspLoaded] = useState(false);
    const editorRef = useRef<any>(null);
    const findCarry = useRef<FindCarry | null>(null);

    const publishNote = useMutation({
        mutationFn: async (noteId: string) => {
            const { data, error, response } = await fetchClient.POST(
                '/notes/{note_id}/publish/',
                { params: { path: { note_id: noteId } } },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiDetail(noteId) },
                { queryKey: queryKeys.notes.apiList() },
            ],
            successMessage: 'Note published successfully.',
        },
        onSuccess: (response) => {
            router.navigate({ to: `/notes/${response.id}` as any, replace: true });
        },
    });

    const unpublishNote = useMutation({
        mutationFn: async (noteId: string) => {
            const { data, error, response } = await fetchClient.POST(
                '/notes/{note_id}/unpublish/',
                { params: { path: { note_id: noteId } } },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiDetail(noteId) },
                { queryKey: queryKeys.notes.apiList() },
            ],
            successMessage: 'Note unpublished. It is a private draft again.',
        },
    });

    const relinkNote = useMutation({
        mutationFn: async (noteId: string) => {
            const { data, error, response } = await fetchClient.POST(
                '/notes/{note_id}/relink/',
                { params: { path: { note_id: noteId } }, body: undefined },
            );
            if (error) throw { response, error };
            return data;
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiDetail(noteId) },
                { queryKey: queryKeys.notes.apiList() },
            ],
            successMessage: 'Relinking started.',
        },
    });

    const editorUtils = React.useMemo(() => {
        CradleEditor.clearCache();
        return new CradleEditor(null, async (error) => {
            const parsed = await parseAPIError(error);
            if (
                parsed.code !== 'UNAUTHENTICATED' &&
                parsed.code !== 'SESSION_EXPIRED'
            ) {
                toast.error(parsed.detail, { duration: 5000 });
            }
        });
    }, []);

    // Subscribe after mount: the instance is created during render, so a setter passed
    // to its constructor could fire for a render React discarded before committing.
    useEffect(() => {
        let cancelled = false;
        editorUtils.ready().then((ready) => {
            if (!cancelled) setIsLspLoaded(ready);
        });
        return () => {
            cancelled = true;
        };
    }, [editorUtils]);

    const changeView = useCallback(
        (view: ViewMode) => {
            router.navigate({
                to: location.pathname as any,
                search: { ...notePageParams(search), view } as any,
                replace: true,
            });
        },
        [router, location.pathname, search],
    );

    const changeRichEditor = useCallback(
        (rich: boolean) => {
            localStorage.setItem('richEditor', rich.toString());
            router.navigate({
                to: location.pathname as any,
                search: {
                    ...notePageParams(search),
                    source: !rich,
                    view: undefined,
                } as any,
                replace: true,
            });
        },
        [router, location.pathname, search],
    );

    useEffect(() => {
        localStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(sidebarSections));
    }, [sidebarSections]);

    const toggleSidebarSection = useCallback((section: SidebarSection) => {
        setSidebarSections((prev) =>
            prev.includes(section)
                ? prev.filter((shown) => shown !== section)
                : [...prev, section],
        );
    }, []);

    const smartLink = useCallback(
        async (onlyTimestamps: boolean) => {
            if (!editorRef.current) {
                return;
            }

            const view = editorRef.current?.view;
            if (!view || !view.state) {
                return;
            }

            let { from, to } = view.state.selection.main;
            if (to === from) {
                from = 0;
                to = view.state.doc.length;
            }

            const [count, changes] = await editorUtils.autoFormatLinks(
                view,
                from,
                to,
                onlyTimestamps,
                new Date(note?.updated_at || note?.created_at || new Date()),
            );

            view.dispatch({ changes });
            if (count > 0) {
                toast.success(
                    `${pluralize(count, 'link')} ${onlyTimestamps ? 'timestamped.' : 'found in text.'}`,
                );
            } else {
                toast.info(
                    `No link${onlyTimestamps ? 's timestamped.' : 's found in text.'}`,
                );
            }
        },
        [editorUtils, note?.updated_at, note?.created_at],
    );

    const enrich = useCallback(async () => {
        if (!editorRef.current) return;
        const view = editorRef.current?.view;
        if (!view) return;

        let to = view.state.selection.main.to;
        let from = view.state.selection.main.from;
        const content = view.state.doc.toString();

        if (to === from) {
            from = 0;
            to = content.length;
        }
        const result = editorUtils.artifactsAndEntries(view, from, to);
        const entities = result.then((result) => result.entities);
        const artifacts = result.then((result) =>
            result.artifacts
                .map((artifact) => `${artifact.type}:${artifact.value}`)
                .join('\n'),
        );

        setEnrichmentEntities(entities);
        setEnrichmentArtifacts(artifacts);
        setIsEnrichOpen(true);
    }, [editorUtils]);

    const shareToken = search.share;
    const joinedTokenRef = useRef<string | null>(null);
    const [joinFailure, setJoinFailure] = useState<{
        token: string;
        error: unknown;
    } | null>(null);
    const [joinAttempt, setJoinAttempt] = useState(0);
    useEffect(() => {
        if (!shareToken || !noteId || joinedTokenRef.current === shareToken) return;
        joinedTokenRef.current = shareToken;
        void (async () => {
            let failure: unknown = null;
            try {
                const { error, response } = await fetchClient.POST(
                    '/notes/{note_id}/shares/join/',
                    {
                        params: { path: { note_id: noteId } },
                        body: { token: shareToken },
                    },
                );
                if (error) failure = { response, error };
            } catch (thrown) {
                if (thrown instanceof SessionExpiredException) {
                    triggerSessionExpiredOnce();
                    return;
                }
                failure = thrown;
            }
            if (failure && isRetryableError(failure)) {
                setJoinFailure({ token: shareToken, error: failure });
                return;
            }
            if (failure) {
                const parsed = parseQueryError(failure);
                toast.error(
                    parsed.isValidationError
                        ? 'This share link is invalid or no longer active.'
                        : parsed.detail,
                );
            }
            const { share: _share, ...rest } = search;
            router.navigate({
                to: location.pathname as any,
                search: rest as any,
                replace: true,
            });
        })();
    }, [shareToken, noteId, search, router, location.pathname, joinAttempt]);

    const retryJoin = () => {
        joinedTokenRef.current = null;
        setJoinFailure(null);
        setJoinAttempt((n) => n + 1);
    };

    const {
        data: noteData,
        isLoading,
        error: noteError,
        failureReason: noteFailureReason,
        refetch: refetchNote,
        isFetching: isFetchingNote,
    } = $api.useQuery(
        'get',
        '/notes/{note_id}/',
        {
            params: {
                path: { note_id: noteId || '' },
            },
        },
        {
            enabled: !!noteId && !shareToken,
            meta: {
                showErrorToast: false,
            },
        },
    );

    const loadError = noteError ?? noteFailureReason;
    const failed = isLoadFailure(loadError, noteData);
    const isRestricted = failed && loadError?.status === 403;

    const loggedOpenRef = useRef<string | null>(null);
    const openedNoteId = noteData?.id;
    useEffect(() => {
        if (!openedNoteId || loggedOpenRef.current === openedNoteId) return;
        loggedOpenRef.current = openedNoteId;
        void fetchClient
            .POST('/notes/{note_id}/open/', {
                params: { path: { note_id: openedNoteId } },
            })
            .then(async () => {
                const queryKey = apiKey('/history/');
                await queryClient.cancelQueries({ queryKey });
                await queryClient.invalidateQueries({ queryKey });
            });
    }, [openedNoteId, queryClient]);

    const dockPanelTab = useMemo((): DockPanelTabMetadata => {
        if (isRestricted) {
            return { title: 'Restricted note', icon: 'not-found' };
        }
        const src = noteData ?? note;
        const isSourceFleeting = Boolean(src?.fleeting);
        const raw = (
            (src?.metadata as NoteMetadata | undefined)?.title ||
            src?.title ||
            ''
        ).trim();
        let parsedTitle: string;
        try {
            parsedTitle = (parseMarkdownInline(raw) ?? '').trim() || raw;
        } catch {
            parsedTitle = raw;
        }
        const icon = isSourceFleeting ? 'fleeting-note' : 'notes';
        if (!src) {
            return { title: '', icon };
        }
        return { title: parsedTitle || 'Untitled', icon };
    }, [isRestricted, note, noteData]);
    useDockPanelTab(dockPanelTab, !failed || isRestricted);

    const permissionSource = noteData ?? note;
    const isReadable =
        permissionSource?.permission === 'read' ||
        permissionSource?.permission === 'read-write';
    const isWritable = permissionSource?.permission === 'read-write';
    const isEditing = enableEditing && isWritable;
    const isAuthor = Boolean(userId) && permissionSource?.created_by?.id === userId;
    const canShare = permissionSource?.can_share === true;

    const tabPresence = useMemo((): DockPanelTabPresence | null => {
        const [first] = liveUsers;
        return first
            ? { names: liveUsers.map((p) => p.username), color: first.color }
            : null;
    }, [liveUsers]);
    useDockPanelTabPresence(tabPresence);

    const hasFiles = files.length > 0;
    const totalFileSize = useMemo(
        () => files.reduce((sum, file) => sum + (file.size ?? 0), 0),
        [files],
    );
    const fileInputRef = useRef<HTMLInputElement>(null);

    const enableEditingRef = useRef(enableEditing);
    useEffect(() => {
        enableEditingRef.current = enableEditing;
    }, [enableEditing]);

    const editorDraftRef = useRef({ markdownContent: '', initialMarkdown: '' });
    editorDraftRef.current = { markdownContent, initialMarkdown };

    const prevNoteIdForDetailRef = useRef<string | null>(null);
    const wasEditableFleetingRef = useRef(false);

    useEffect(() => {
        if (!noteData) {
            setNote(null);
            setIsFleeting(false);
            setFiles([]);
            setMarkdownContent('');
            setInitialMarkdown('');
            prevNoteIdForDetailRef.current = null;
            return;
        }

        const switchedNote = prevNoteIdForDetailRef.current !== noteId;
        prevNoteIdForDetailRef.current = noteId;
        setNote(noteData);
        const nextIsFleeting = Boolean(noteData.fleeting);
        setIsFleeting(nextIsFleeting);
        const nextCanWrite = noteData.permission === 'read-write';
        const isEditableFleeting = nextIsFleeting && nextCanWrite;
        const becameEditableFleeting =
            isEditableFleeting && !wasEditableFleetingRef.current;
        wasEditableFleetingRef.current = isEditableFleeting;
        if (switchedNote) {
            setEnableEditing(isEditableFleeting);
        } else if (!nextCanWrite && enableEditingRef.current) {
            setEnableEditing(false);
        } else if (becameEditableFleeting && !enableEditingRef.current) {
            setEnableEditing(true);
        }

        const { markdownContent: md, initialMarkdown: init } = editorDraftRef.current;
        const applyServerBody =
            switchedNote ||
            (!liveSessionRef.current && md === init && noteData.content !== md);

        if (switchedNote) {
            setSaveError(null);
            setIsConflictOpen(false);
        }

        if (applyServerBody) {
            setMarkdownContent(noteData.content);
            setInitialMarkdown(noteData.content);
            setIsDirty(false);
        }

        setFiles(noteData.files || EMPTY_FILES);
    }, [noteData, noteId]);

    const deleteNote = useMutation({
        mutationFn: async () => {
            const { error, response } = await fetchClient.DELETE('/notes/{note_id}/', {
                params: { path: { note_id: noteId } },
            });
            if (error) throw { response, error };
        },
        meta: {
            invalidateQueries: [
                { queryKey: queryKeys.notes.apiDetail(noteId) },
                { queryKey: queryKeys.notes.apiList() },
            ],
            successMessage: 'Note deleted successfully',
        },
    });

    const saveNow = useCallback(() => {
        liveSessionRef.current?.saveNow();
    }, []);

    useEffect(() => {
        liveSessionRef.current = liveSession;
        if (!liveSession) return;

        let previous = liveSession.getStatus().saveState;
        let lostAccess = false;
        const apply = ({
            saveState,
            message,
            dirty,
            accessLost,
            unsent,
        }: LiveStatus) => {
            liveUnsentRef.current = unsent;
            if (accessLost && !lostAccess) {
                lostAccess = true;
                toast.error('You can no longer edit this note.');
                queryClient.invalidateQueries({
                    queryKey: queryKeys.notes.apiDetail(noteId),
                });
            }
            setIsDirty(dirty);
            setIsSaving(saveState === 'saving');
            setSaveError(
                saveState === 'conflict'
                    ? CONFLICT_MESSAGE
                    : saveState === 'error'
                      ? message || 'The note could not be saved.'
                      : null,
            );
            if (saveState === 'conflict' && previous !== 'conflict')
                setIsConflictOpen(true);
            if (saveState === 'saved' && previous !== 'saved') {
                queryClient.invalidateQueries({
                    queryKey: queryKeys.notes.apiDetail(noteId),
                });
                queryClient.invalidateQueries({ queryKey: queryKeys.notes.apiList() });
            }
            previous = saveState;
        };
        apply(liveSession.getStatus());
        const unsubscribe = liveSession.subscribe(apply);
        return () => {
            unsubscribe();
            setIsSaving(false);
            setIsDirty(false);
            setSaveError(null);
            if (!liveUnsentRef.current) {
                setInitialMarkdown(editorDraftRef.current.markdownContent);
                return;
            }
            liveUnsentRef.current = false;
            toast.warning('Your latest changes to this note could not be saved.');
            const saved = queryClient.getQueryData<NoteRetrieve>(
                queryKeys.notes.apiDetail(noteId),
            )?.content;
            if (saved !== undefined) {
                setMarkdownContent(saved);
                setInitialMarkdown(saved);
            }
            queryClient.invalidateQueries({
                queryKey: queryKeys.notes.apiDetail(noteId),
            });
        };
    }, [liveSession, noteId, queryClient]);

    const openSaveError = useCallback(() => {
        if (saveError === CONFLICT_MESSAGE) setIsConflictOpen(true);
        else saveNow();
    }, [saveError, saveNow]);

    const overwriteWithMine = useCallback(() => {
        liveSessionRef.current?.resolveConflict('mine');
    }, []);

    const loadLatest = useCallback(() => {
        liveSessionRef.current?.resolveConflict('theirs');
    }, []);

    const deleteCurrentNote = useCallback(async () => {
        if (!noteId) return;

        try {
            await deleteNote.mutateAsync();

            queryClient.invalidateQueries({ queryKey: queryKeys.notes.apiList() });

            router.navigate({ to: (from?.pathname || '/') as any, replace: true });
        } catch (_error) {
            // Error already handled by mutation
        }
    }, [noteId, deleteNote, queryClient, router, from]);

    const publish = useCallback(() => {
        if (!noteId || !markdownContent || markdownContent.trim().length === 0) {
            toast.error('Cannot publish an empty note.');
            return;
        }

        setIsSaving(true);
        publishNote.mutate(noteId, {
            onSettled: () => {
                setIsSaving(false);
            },
        });
    }, [noteId, markdownContent, publishNote]);

    const relink = useCallback(() => {
        if (!noteId) return;
        relinkNote.mutate(noteId);
    }, [noteId, relinkNote]);

    const exportReport = useCallback(() => {
        if (!note || !noteId) return;
        setIsReportOpen(true);
    }, [note, noteId]);

    const confirmDelete = useCallback(() => {
        setIsDeleteOpen(true);
    }, []);

    const confirmUnpublish = useCallback(() => {
        setIsUnpublishOpen(true);
    }, []);

    const unpublish = useCallback(() => {
        if (!noteId) return;
        unpublishNote.mutate(noteId);
    }, [noteId, unpublishNote]);

    const {
        uploads,
        upload: startUploads,
        retry: retryUpload,
        dismiss: dismissUpload,
    } = useNoteFileUploads(noteId, setFiles);

    const uploadFiles = useCallback(
        (selected: File[]) => {
            if (selected.length === 0) return;
            if (isSidebarOpen)
                setSidebarSections((prev) =>
                    prev.includes('files') ? prev : [...prev, 'files'],
                );
            else
                toast.info(
                    `Uploading ${pluralize(selected.length, 'file')}. Open Files at the top of the note to follow progress.`,
                );
            startUploads(selected);
        },
        [isSidebarOpen, startUploads],
    );

    const jumpToPosition = useCallback((pos: number) => {
        const view: EditorView | undefined = editorRef.current?.view;
        if (!view || pos > view.state.doc.length) return;
        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        view.focus();
    }, []);

    const insertIntoEditor = useCallback((text: string) => {
        const view: EditorView | undefined = editorRef.current?.view;
        if (!view) return;
        view.dispatch(view.state.replaceSelection(text));
        view.focus();
    }, []);

    const find = useCallback(() => editorRef.current?.openFind(false), []);

    const replace = useCallback(() => editorRef.current?.openFind(true), []);

    const customKeymap = useMemo(() => {
        const bindings = [
            {
                key: 'Mod-f',
                run: () => {
                    find();
                    return true;
                },
            },
        ];
        if (isEditing) {
            bindings.push(
                {
                    key: 'Mod-s',
                    run: () => {
                        saveNow();
                        return true;
                    },
                },
                {
                    key: 'Mod-h',
                    run: () => {
                        replace();
                        return true;
                    },
                },
            );
        }
        return [
            keymap.of(bindings.map((binding) => ({ ...binding, scope: 'note' }))),
            Prec.highest(
                EditorView.domEventHandlers({
                    keydown: (event, view) => runScopeHandlers(view, event, 'note'),
                }),
            ),
        ];
    }, [find, replace, saveNow, isEditing]);

    useEffect(() => {
        if (!isDirty && !isSaving) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [isDirty, isSaving]);

    useEffect(() => {
        setNoteOutline(extractHeaderHierarchy(markdownContent || '', jumpToPosition));
    }, [markdownContent, jumpToPosition]);

    const sidebarSectionContent = (section: SidebarSection) => {
        const title = SIDEBAR_SECTION_TITLES[section];
        return (
            <div className='flex h-full flex-col'>
                <div className='flex h-8 shrink-0 items-center gap-2 border-b border-border pr-1 pl-3 text-xs font-medium'>
                    <span>{title}</span>
                    {section === 'files' && hasFiles && (
                        <span className='font-mono text-muted-foreground'>
                            {files.length}
                            {totalFileSize > 0 && ` · ${formatFileSize(totalFileSize)}`}
                        </span>
                    )}
                    <div className='ml-auto flex items-center'>
                        {section === 'files' && enableEditing && (
                            <>
                                <input
                                    ref={fileInputRef}
                                    type='file'
                                    multiple
                                    hidden
                                    onChange={(event) => {
                                        const picked = Array.from(
                                            event.target.files ?? [],
                                        );
                                        event.target.value = '';
                                        uploadFiles(picked);
                                    }}
                                />
                                <TooltipHint label='Attach files'>
                                    <Button
                                        variant='ghost'
                                        size='icon-xs'
                                        className='text-muted-foreground'
                                        aria-label='Attach files'
                                        onClick={() => fileInputRef.current?.click()}
                                    >
                                        <PaperclipIcon weight='bold' />
                                    </Button>
                                </TooltipHint>
                            </>
                        )}
                        <TooltipHint label={`Hide ${title.toLowerCase()}`}>
                            <Button
                                variant='ghost'
                                size='icon-xs'
                                className='text-muted-foreground'
                                aria-label={`Hide ${title.toLowerCase()}`}
                                onClick={() => toggleSidebarSection(section)}
                            >
                                <XIcon weight='bold' />
                            </Button>
                        </TooltipHint>
                    </div>
                </div>
                <ScrollArea className='min-h-0 flex-1'>
                    {section === 'files' ? (
                        <FilesOutline
                            files={files}
                            setFiles={setFiles}
                            content={markdownContent}
                            currentLine={lineNumber}
                            insertText={insertIntoEditor}
                            jumpToPosition={jumpToPosition}
                            canEdit={enableEditing}
                            onUpload={uploadFiles}
                            onBrowse={() => fileInputRef.current?.click()}
                            uploads={uploads}
                            onRetryUpload={retryUpload}
                            onDismissUpload={dismissUpload}
                        />
                    ) : section === 'references' ? (
                        <ReferencesOutline
                            noteId={noteId || ''}
                            entryClasses={note?.entry_classes ?? EMPTY_ENTRY_CLASSES}
                        />
                    ) : (
                        <NoteOutline
                            data={noteOutline}
                            showSeparators={true}
                            currentLine={lineNumber}
                        />
                    )}
                </ScrollArea>
            </div>
        );
    };

    if (shareToken && joinFailure?.token === shareToken) {
        return <LoadError error={joinFailure.error} onRetry={retryJoin} />;
    }

    if (failed && !shareToken) {
        if (isRestricted) return <RestrictedNote noteId={noteId} />;
        return (
            <LoadError
                error={loadError}
                onRetry={refetchNote}
                retrying={isFetchingNote}
                notFoundMessage='The note you are looking for does not exist.'
            />
        );
    }

    if (isLoading || shareToken) {
        return (
            <div className='flex items-center justify-center h-full w-full py-8'>
                <Spinner className='size-10' />
            </div>
        );
    }

    return (
        <>
            <div className='w-full h-full flex flex-col'>
                <NoteBar
                    liveUsers={liveUsers}
                    isContentView={activeView === ViewMode.CONTENT}
                    isWritable={permissionSource ? isWritable : null}
                    enableEditing={enableEditing}
                    setEnableEditing={setEnableEditing}
                    sidebarSections={sidebarSections}
                    setSidebarSections={setSidebarSections}
                    onAbout={note ? () => setIsAboutOpen(true) : undefined}
                    actions={
                        isReadable && (
                            <ActionsDropdown
                                activeView={activeView}
                                richEditor={richEditor}
                                enableEditing={isEditing}
                                setActiveView={changeView}
                                setRichEditor={changeRichEditor}
                                isLspLoaded={isLspLoaded}
                                smartLink={smartLink}
                                isAdmin={isAdmin}
                                relink={relink}
                                isFleeting={isFleeting}
                                isAuthor={isAuthor}
                                canShare={canShare}
                                share={() => setIsShareOpen(true)}
                                publish={publish}
                                isSaving={isSaving}
                                exportReport={exportReport}
                                confirmDelete={confirmDelete}
                                canUnpublish={!isFleeting && isAuthor}
                                confirmUnpublish={confirmUnpublish}
                                isWritable={isWritable}
                                find={find}
                                replace={replace}
                                enrich={enrich}
                            />
                        )
                    }
                />
                <div className='flex-1 min-h-0'>
                    {activeView === ViewMode.CONTENT && (
                        <div className='w-full h-full overflow-hidden flex flex-col'>
                            <div className='h-full w-full overflow-y-hidden'>
                                {/* One tree whether or not the sidebar is open, so toggling
                                    a section never remounts the editor. */}
                                <ResizablePanelGroup orientation='horizontal'>
                                    <ResizablePanel defaultSize='85%' minSize='50%'>
                                        <div
                                            className={cn(
                                                'h-full flex flex-col relative',
                                                isSidebarOpen && 'border-r',
                                            )}
                                        >
                                            <div className='flex-1 min-h-0'>
                                                <RichEditor
                                                    editorUtils={editorUtils}
                                                    additionalExtensions={customKeymap}
                                                    key={`${noteId}-${richEditor ? 'rich' : 'source'}`}
                                                    ref={editorRef}
                                                    findCarry={findCarry}
                                                    noteid={noteId || ''}
                                                    markdownContent={markdownContent}
                                                    setMarkdownContent={
                                                        setMarkdownContent
                                                    }
                                                    files={files}
                                                    onUploadFiles={uploadFiles}
                                                    source={!richEditor}
                                                    saveNote={saveNow}
                                                    enableEditing={enableEditing}
                                                    setLineNumber={setLineNumber}
                                                    isSaving={isSaving}
                                                    isDirty={isDirty}
                                                    saveError={saveError}
                                                    onSaveErrorClick={openSaveError}
                                                    onLiveSessionChange={setLiveSession}
                                                    onLiveUsersChange={setLiveUsers}
                                                    noteStatus={note?.status}
                                                    noteStatusMessage={
                                                        note?.status_message
                                                    }
                                                    noteStatusIssues={
                                                        note?.status_issues
                                                    }
                                                />
                                            </div>
                                        </div>
                                    </ResizablePanel>
                                    {isSidebarOpen && (
                                        <>
                                            <ResizableHandle className='w-[2px] border-x border-border hover:bg-primary hover:bg-opacity-50 transition-colors' />
                                            <ResizablePanel
                                                defaultSize='15%'
                                                minSize='10%'
                                                maxSize='30%'
                                            >
                                                <ResizablePanelGroup orientation='vertical'>
                                                    {sidebarSections.map(
                                                        (section, index) => (
                                                            <Fragment key={section}>
                                                                {index > 0 && (
                                                                    <ResizableHandle />
                                                                )}
                                                                <ResizablePanel
                                                                    id={section}
                                                                    minSize='15%'
                                                                >
                                                                    {sidebarSectionContent(
                                                                        section,
                                                                    )}
                                                                </ResizablePanel>
                                                            </Fragment>
                                                        ),
                                                    )}
                                                </ResizablePanelGroup>
                                            </ResizablePanel>
                                        </>
                                    )}
                                </ResizablePanelGroup>
                            </div>
                        </div>
                    )}

                    {activeView === ViewMode.GRAPH && note && noteId && (
                        <GraphExplorer GraphSearchComponent={NoteGraphSearch(noteId)} />
                    )}

                    {activeView === ViewMode.HISTORY && noteId && (
                        <div className='py-4 px-4'>
                            <NoteHistory
                                noteId={noteId}
                                currentContentHash={noteData?.content_hash}
                                isWritable={isWritable}
                            />
                        </div>
                    )}
                </div>
            </div>
            <EnrichmentRequestDialog
                open={isEnrichOpen}
                onOpenChange={setIsEnrichOpen}
                entitiesList={enrichmentEntities}
                artifactsList={enrichmentArtifacts}
            />
            <ReportGenerationDialog
                open={isReportOpen}
                onOpenChange={setIsReportOpen}
                noteId={noteId}
                noteTitle={note?.title}
            />
            <AlertDialog open={isConflictOpen} onOpenChange={setIsConflictOpen}>
                <AlertDialogContent className='sm:max-w-md'>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            This note was changed elsewhere
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            Someone else saved this note after you opened it, so your
                            latest edits have not been saved. Autosave is paused until
                            you choose which version to keep.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel variant='outline' size='sm'>
                            Decide later
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant='outline'
                            size='sm'
                            onClick={loadLatest}
                        >
                            Discard mine and load theirs
                        </AlertDialogAction>
                        <AlertDialogAction
                            variant='destructive'
                            size='sm'
                            onClick={overwriteWithMine}
                        >
                            Overwrite with mine
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <ConfirmDialog
                open={isDeleteOpen}
                onOpenChange={setIsDeleteOpen}
                description='Are you sure you want to delete this note? This action is irreversible.'
                onConfirm={deleteCurrentNote}
            />
            <ConfirmDialog
                open={isUnpublishOpen}
                onOpenChange={setIsUnpublishOpen}
                title='Unpublish'
                description='The note becomes a private draft again. It is removed from the graph, and only you can see it until you share it or publish it again.'
                confirmLabel='Unpublish'
                onConfirm={unpublish}
            />
            {canShare && (
                <ShareNoteDialog
                    open={isShareOpen}
                    onOpenChange={setIsShareOpen}
                    noteId={noteId}
                />
            )}
            {note && (
                <Dialog open={isAboutOpen} onOpenChange={setIsAboutOpen}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>About</DialogTitle>
                            <DialogDescription>
                                When this note was created and last edited, and by whom.
                            </DialogDescription>
                        </DialogHeader>
                        <FieldSet className='gap-3 pt-1'>
                            <FieldGroup>
                                <Field>
                                    <FieldLabel htmlFor='about-created'>
                                        Created at
                                    </FieldLabel>
                                    <Input
                                        id='about-created'
                                        readOnly
                                        className='text-muted-foreground bg-muted/50'
                                        value={formatDateTime(note.created_at)}
                                    />
                                </Field>
                                {!isFleeting && (
                                    <Field>
                                        <FieldLabel htmlFor='about-author'>
                                            Author
                                        </FieldLabel>
                                        <Input
                                            id='about-author'
                                            readOnly
                                            className='bg-muted/50'
                                            value={
                                                note?.created_by
                                                    ? note.created_by.username
                                                    : 'Unknown'
                                            }
                                        />
                                    </Field>
                                )}
                                {!isFleeting && note.updated_by && (
                                    <>
                                        <Field>
                                            <FieldLabel htmlFor='about-edited'>
                                                Edited at
                                            </FieldLabel>
                                            <Input
                                                id='about-edited'
                                                readOnly
                                                className='text-muted-foreground bg-muted/50'
                                                value={formatDateTime(note.updated_at)}
                                            />
                                        </Field>
                                        <Field>
                                            <FieldLabel htmlFor='about-editor'>
                                                Editor
                                            </FieldLabel>
                                            <Input
                                                id='about-editor'
                                                readOnly
                                                className='bg-muted/50'
                                                value={
                                                    note?.updated_by
                                                        ? note.updated_by.username
                                                        : 'Unknown'
                                                }
                                            />
                                        </Field>
                                    </>
                                )}
                                {note.linked_at && (
                                    <Field>
                                        <FieldLabel htmlFor='about-last-linked'>
                                            Last linked
                                        </FieldLabel>
                                        <Input
                                            id='about-last-linked'
                                            readOnly
                                            className='text-muted-foreground bg-muted/50'
                                            value={formatDateTime(note.linked_at)}
                                        />
                                    </Field>
                                )}
                            </FieldGroup>
                        </FieldSet>
                    </DialogContent>
                </Dialog>
            )}
        </>
    );
}
