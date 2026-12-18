import { ComponentType, useEffect, useRef, useState } from 'react';

import { Alert as AlertComponent, AlertDescription } from '@/components/ui/alert';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { $api } from '@services/openapi/client';
import { type GraphEdge, graphNodes, type Node } from './graph-filter-utils';

interface Alert {
    show: boolean;
    message: string;
    color: string;
}

interface NoteGraphSearchProps {
    addEdges: (edges: GraphEdge[]) => void;
    addNodes: (nodes: Node[]) => void;
    addBoth?: (nodes: Node[], edges: GraphEdge[]) => void;
    onLoadingChange?: (isLoading: boolean) => void;
}

export default function NoteGraphSearch(
    noteId: string,
): ComponentType<NoteGraphSearchProps> {
    return function NoteGraphSearchComponent({
        addEdges,
        addNodes,
        addBoth,
        onLoadingChange,
    }: NoteGraphSearchProps) {
        const [alert, setAlert] = useState<Alert>({
            show: false,
            message: '',
            color: 'red',
        });
        const lastAppliedFetchAtRef = useRef<number>(0);

        const { data, isPending, dataUpdatedAt } = $api.useQuery(
            'get',
            '/notes/{note_id}/graph/',
            { params: { path: { note_id: noteId } } },
            {
                enabled: !!noteId,
                meta: {
                    showErrorToast: true,
                },
            },
        );

        useEffect(() => {
            onLoadingChange?.(isPending);
        }, [isPending, onLoadingChange]);

        useEffect(() => {
            if (!data || dataUpdatedAt === 0) return;
            if (lastAppliedFetchAtRef.current === dataUpdatedAt) return;
            lastAppliedFetchAtRef.current = dataUpdatedAt;

            const nodes = graphNodes(data);
            const { edges } = data;
            if (nodes.length > 0 || edges.length > 0) {
                if (addBoth) {
                    addBoth(nodes, edges);
                } else {
                    addNodes(nodes);
                    addEdges(edges);
                }
                setAlert({ show: false, message: '', color: 'red' });
            } else {
                setAlert({
                    show: true,
                    message: 'No graph data available for this note.',
                    color: 'yellow',
                });
            }
        }, [data, dataUpdatedAt, addBoth, addNodes, addEdges]);

        return (
            <div className='px-2 mt-2 w-full'>
                {alert.show && (
                    <AlertComponent
                        variant={
                            alert.color === 'red' || alert.color === 'error'
                                ? 'destructive'
                                : 'default'
                        }
                    >
                        <WarningCircleIcon weight='fill' />
                        <AlertDescription>{alert.message}</AlertDescription>
                    </AlertComponent>
                )}
            </div>
        );
    };
}
