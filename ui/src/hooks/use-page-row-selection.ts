import type { RowSelectionState } from '@tanstack/react-table';
import { useCallback, useMemo, useState } from 'react';

/**
 * Row selection for a server-paginated table that is cleared whenever `resetKey` changes.
 *
 * Pass everything that changes which rows are listed (page, page size, search, filters,
 * typically the list query), so the selection only ever covers rows of the current page.
 * `resetKey` is compared by its JSON serialization.
 *
 * `checkedIds` are the selected row ids (as given by the table's `getRowId`).
 */
export function usePageRowSelection(resetKey: unknown) {
    const key = JSON.stringify(resetKey) ?? '';
    const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
    const [selectionKey, setSelectionKey] = useState(key);

    if (selectionKey !== key) {
        setSelectionKey(key);
        setRowSelection({});
    }

    const checkedIds = useMemo(
        () => Object.keys(rowSelection).filter((id) => rowSelection[id]),
        [rowSelection],
    );
    const clearSelection = useCallback(() => setRowSelection({}), []);

    return { rowSelection, setRowSelection, checkedIds, clearSelection };
}
