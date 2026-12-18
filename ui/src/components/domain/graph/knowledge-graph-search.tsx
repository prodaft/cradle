import { useEffect, useRef, useState } from 'react';

import { Alert as AlertComponent, AlertDescription } from '@/components/ui/alert';
import { queryKeys } from '@/hooks/query';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import { useQuery } from '@tanstack/react-query';
import { type GraphEdge, graphNodes, type Node } from './graph-filter-utils';

interface Alert {
    show: boolean;
    message: string;
    color: string;
}

interface KnowledgeGraphSearchProps {
    addEdges: (edges: GraphEdge[]) => void;
    addNodes: (nodes: Node[]) => void;
    addBoth?: (nodes: Node[], edges: GraphEdge[]) => void;
    onLoadingChange?: (isLoading: boolean) => void;
}

export default function KnowledgeGraphSearch({
    addEdges,
    addNodes,
    addBoth,
    onLoadingChange,
}: KnowledgeGraphSearchProps) {
    const [alert, setAlert] = useState<Alert>({
        show: false,
        message: '',
        color: 'red',
    });
    const lastAppliedFetchAtRef = useRef<number>(0);

    const { data, isLoading, dataUpdatedAt } = useQuery({
        queryKey: queryKeys.knowledgeGraph.full(),
        queryFn: async () => {
            const {
                data: payload,
                error,
                response,
            } = await fetchClient.GET('/knowledge-graph/');
            if (error) throw { response, error };

            return { nodes: graphNodes(payload!), edges: payload!.edges };
        },
        meta: {
            showErrorToast: true,
        },
    });

    useEffect(() => {
        onLoadingChange?.(isLoading);
    }, [isLoading, onLoadingChange]);

    useEffect(() => {
        if (!data || dataUpdatedAt === 0) return;
        if (lastAppliedFetchAtRef.current === dataUpdatedAt) return;
        lastAppliedFetchAtRef.current = dataUpdatedAt;

        if (data.nodes.length > 0 || data.edges.length > 0) {
            if (addBoth) {
                addBoth(data.nodes, data.edges);
            } else {
                addNodes(data.nodes);
                addEdges(data.edges);
            }
            setAlert({ show: false, message: '', color: 'red' });
        } else {
            setAlert({
                show: true,
                message: 'No graph data available.',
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
}
