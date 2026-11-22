import type { RowSelectionState } from '@tanstack/react-table';
import { useState } from 'react';

/**
 * Row selection for a server-paginated table that is cleared whenever `resetKey` changes.
 *
 * Pass everything that changes which rows are listed (page, page size, search, filters,
 * typically the list query), so the selection only ever covers rows of the current page.
 * `resetKey` is compared by its JSON serialization.
 */
export function usePageRowSelection(resetKey: unknown) {
    const key = JSON.stringify(resetKey) ?? '';
    const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
    const [selectionKey, setSelectionKey] = useState(key);

    if (selectionKey !== key) {
        setSelectionKey(key);
        setRowSelection({});
    }

    return [rowSelection, setRowSelection] as const;
}
