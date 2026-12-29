import PageBarButton from '@/components/layout/page-bar-button';
import { CheckIcon, FloppyDiskIcon } from '@phosphor-icons/react';
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useId,
    useRef,
    useState,
    type Dispatch,
    type ReactNode,
    type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';

import { Spinner } from '@/components/ui/spinner';

const SAVED_FEEDBACK_MS = 1500;

interface SettingsHeaderActionsContextValue {
    container: HTMLDivElement | null;
    setContainer: Dispatch<SetStateAction<HTMLDivElement | null>>;
}

const SettingsHeaderActionsContext =
    createContext<SettingsHeaderActionsContextValue | null>(null);

interface SaveEntry {
    isDirty: boolean;
    saving: boolean;
    save: () => void;
}

type SetSaveEntry = (id: string, entry: SaveEntry | null) => void;

// Set when the page has one Save button for all its forms: each `SettingsSaveButton`
// then registers its form here instead of showing a button of its own.
const SaveRegistryContext = createContext<SetSaveEntry | null>(null);
const SaveEntriesContext = createContext<ReadonlyMap<string, SaveEntry>>(new Map());

export function SettingsHeaderActionsProvider({
    combineSaves = false,
    children,
}: {
    combineSaves?: boolean;
    children: ReactNode;
}) {
    const [container, setContainer] = useState<HTMLDivElement | null>(null);
    const [saves, setSaves] = useState<ReadonlyMap<string, SaveEntry>>(new Map());
    const setSave = useCallback<SetSaveEntry>((id, entry) => {
        setSaves((previous) => {
            const next = new Map(previous);
            if (entry) next.set(id, entry);
            else next.delete(id);
            return next;
        });
    }, []);

    return (
        <SettingsHeaderActionsContext.Provider value={{ container, setContainer }}>
            <SaveRegistryContext.Provider value={combineSaves ? setSave : null}>
                <SaveEntriesContext.Provider value={saves}>
                    {children}
                </SaveEntriesContext.Provider>
            </SaveRegistryContext.Provider>
        </SettingsHeaderActionsContext.Provider>
    );
}

export function SettingsHeaderActionsTarget() {
    const context = useContext(SettingsHeaderActionsContext);
    const combinesSaves = useContext(SaveRegistryContext) !== null;

    return (
        <>
            <div ref={context?.setContainer} className='flex items-center gap-1' />
            {combinesSaves && <SaveAllButton />}
        </>
    );
}

function useSettingsHeaderActionsContainer() {
    return useContext(SettingsHeaderActionsContext)?.container ?? null;
}

export function SettingsHeaderActionsPortal({ children }: { children: ReactNode }) {
    const container = useSettingsHeaderActionsContainer();

    return container ? createPortal(children, container) : null;
}

interface SettingsSaveButtonProps {
    isDirty: boolean;
    saving: boolean;
    /** Click handler; omit when `form` submits the form instead. */
    onSave?: () => void;
    /** Id of the form to submit. */
    form?: string;
}

export function SettingsSaveButton({
    isDirty,
    saving,
    onSave,
    form,
}: SettingsSaveButtonProps) {
    const setSave = useContext(SaveRegistryContext);
    const id = useId();
    const saveRef = useRef<() => void>(() => {});

    useEffect(() => {
        saveRef.current = () => {
            const formElement = form && document.getElementById(form);
            if (onSave) onSave();
            else if (formElement instanceof HTMLFormElement)
                formElement.requestSubmit();
        };
    });

    useEffect(() => {
        setSave?.(id, { isDirty, saving, save: () => saveRef.current() });
    }, [setSave, id, isDirty, saving]);

    useEffect(() => (setSave ? () => setSave(id, null) : undefined), [setSave, id]);

    if (setSave) return null;

    return <SaveButton isDirty={isDirty} saving={saving} onSave={onSave} form={form} />;
}

function SaveAllButton() {
    const saves = [...useContext(SaveEntriesContext).values()];

    return (
        <SaveButton
            isDirty={saves.some((entry) => entry.isDirty)}
            saving={saves.some((entry) => entry.saving)}
            onSave={() =>
                saves.filter((entry) => entry.isDirty).forEach((entry) => entry.save())
            }
        />
    );
}

function SaveButton({ isDirty, saving, onSave, form }: SettingsSaveButtonProps) {
    const [prevSaving, setPrevSaving] = useState(saving);
    const [saved, setSaved] = useState(false);

    // Some forms only turn clean once the refetch resets them, so the end of a save is
    // latched and "Saved" shows when the form becomes clean; a failed save stays dirty.
    if (saving !== prevSaving) {
        setPrevSaving(saving);
        setSaved(prevSaving);
    }

    useEffect(() => {
        if (!saved) return;
        const timer = setTimeout(() => setSaved(false), SAVED_FEEDBACK_MS);
        return () => clearTimeout(timer);
    }, [saved]);

    const showSaved = saved && !isDirty && !saving;
    const label = saving ? 'Saving…' : showSaved ? 'Saved' : 'Save';

    return (
        <PageBarButton
            label={label}
            type={form ? 'submit' : 'button'}
            form={form}
            disabled={saving || !isDirty}
            onClick={onSave}
        >
            {saving ? (
                <Spinner />
            ) : showSaved ? (
                <CheckIcon weight='bold' />
            ) : (
                <FloppyDiskIcon weight='bold' />
            )}
        </PageBarButton>
    );
}
