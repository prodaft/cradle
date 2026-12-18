import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import { Field, FieldContent, FieldGroup, FieldLabel } from '@/components/ui/field';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InfoIcon } from '@phosphor-icons/react';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { DEFAULT_GRAPH_CONFIG, type GraphConfig } from './graph-config';

/** Base UI passes a bare number for single-thumb pointer changes even when `value` is an array. */
function sliderValue(values: number | readonly number[]): number | undefined {
    return typeof values === 'number' ? values : values[0];
}

export interface GraphSettingsProps {
    config: GraphConfig;
    setConfig: Dispatch<SetStateAction<GraphConfig>>;
    /** The graph is large (see isLargeGraph): Link Width applies once its slider is let go, as it redraws every link. */
    large: boolean;
}

export default function GraphSettings({
    config,
    setConfig,
    large,
}: GraphSettingsProps) {
    /** Link Width while its slider is held on a large graph, not applied yet. */
    const [heldLinkWidth, setHeldLinkWidth] = useState<number | null>(null);
    const linkWidth = heldLinkWidth ?? config.linkWidthCoefficient;

    const applyPreset = () => {
        const { simulationGravity, simulationRepulsion, simulationFriction } =
            DEFAULT_GRAPH_CONFIG;
        setConfig((prev) => ({
            ...prev,
            simulationGravity,
            simulationRepulsion,
            simulationFriction,
        }));
    };

    const simulationSettings = [
        {
            label: 'Gravity',
            description: 'Pulls nodes toward center',
            value: config.simulationGravity,
            min: 0,
            max: 0.5,
            step: 0.01,
            key: 'simulationGravity' as keyof GraphConfig,
        },
        {
            label: 'Repulsion',
            description: 'Force pushing nodes apart',
            value: config.simulationRepulsion,
            min: 0,
            max: 2,
            step: 0.01,
            key: 'simulationRepulsion' as keyof GraphConfig,
        },
        {
            label: 'Friction',
            description: 'Resistance to movement',
            value: config.simulationFriction,
            min: 0,
            max: 1,
            step: 0.01,
            key: 'simulationFriction' as keyof GraphConfig,
        },
    ];

    return (
        <div className='px-4 pt-3'>
            <Tabs defaultValue='appearance' className='w-full'>
                <TabsList className='flex-nowrap overflow-x-auto overflow-y-hidden w-full md:w-fit min-w-0 justify-start md:justify-center [&>button]:shrink-0 [&>button]:flex-none'>
                    <TabsTrigger value='appearance'>Appearance</TabsTrigger>
                    <TabsTrigger value='physics'>Physics</TabsTrigger>
                </TabsList>

                <TabsContent value='appearance' className='mt-3'>
                    <ScrollArea className='max-h-[50vh]'>
                        <FieldGroup className='gap-4'>
                            {/* Node Size */}
                            <Field>
                                <div className='flex items-center justify-between w-full mb-1.5'>
                                    <FieldLabel className='text-xs'>
                                        Node Size
                                    </FieldLabel>
                                    <span className='text-xs text-muted-foreground tabular-nums'>
                                        {config.nodeRadiusCoefficient.toFixed(1)}x
                                    </span>
                                </div>
                                <Slider
                                    min={0.5}
                                    max={3}
                                    step={0.1}
                                    value={[config.nodeRadiusCoefficient]}
                                    onValueChange={(values) => {
                                        const v = sliderValue(values);
                                        if (v === undefined) return;
                                        setConfig((prev) => ({
                                            ...prev,
                                            nodeRadiusCoefficient: v,
                                        }));
                                    }}
                                />
                            </Field>

                            {/* Link Width */}
                            <Field>
                                <div className='flex items-center justify-between w-full mb-1.5'>
                                    <FieldLabel className='text-xs'>
                                        Link Width
                                    </FieldLabel>
                                    <span className='text-xs text-muted-foreground tabular-nums'>
                                        {linkWidth.toFixed(1)}x
                                    </span>
                                </div>
                                <Slider
                                    min={0.5}
                                    max={2}
                                    step={0.1}
                                    value={[linkWidth]}
                                    onValueChange={(values) => {
                                        const v = sliderValue(values);
                                        if (v === undefined) return;
                                        if (large) {
                                            setHeldLinkWidth(v);
                                            return;
                                        }
                                        setConfig((prev) => ({
                                            ...prev,
                                            linkWidthCoefficient: v,
                                        }));
                                    }}
                                    onValueCommitted={(values) => {
                                        const v = sliderValue(values);
                                        setHeldLinkWidth(null);
                                        if (v === undefined) return;
                                        setConfig((prev) => ({
                                            ...prev,
                                            linkWidthCoefficient: v,
                                        }));
                                    }}
                                />
                            </Field>

                            <div className='border-t pt-3 space-y-2'>
                                <Field orientation='horizontal'>
                                    <FieldContent>
                                        <FieldLabel
                                            htmlFor='showLinks'
                                            className='text-xs'
                                        >
                                            Show links
                                        </FieldLabel>
                                    </FieldContent>
                                    <Switch
                                        id='showLinks'
                                        size='sm'
                                        checked={config.showLinks}
                                        onCheckedChange={(checked) =>
                                            setConfig((prev) => ({
                                                ...prev,
                                                showLinks: checked,
                                            }))
                                        }
                                        className='self-start md:self-center'
                                    />
                                </Field>
                                <Field orientation='horizontal'>
                                    <FieldContent>
                                        <FieldLabel
                                            htmlFor='curvedLinks'
                                            className='text-xs'
                                        >
                                            Curved links
                                        </FieldLabel>
                                    </FieldContent>
                                    <Switch
                                        id='curvedLinks'
                                        size='sm'
                                        checked={config.curvedLinks}
                                        onCheckedChange={(checked) =>
                                            setConfig((prev) => ({
                                                ...prev,
                                                curvedLinks: checked,
                                            }))
                                        }
                                        className='self-start md:self-center'
                                    />
                                </Field>
                            </div>
                        </FieldGroup>
                    </ScrollArea>
                </TabsContent>

                <TabsContent value='physics' className='mt-3'>
                    <ScrollArea className='max-h-[50vh]'>
                        <div className='pr-2'>
                            <Button
                                variant='outline'
                                size='sm'
                                onClick={applyPreset}
                                className='w-full mb-3'
                            >
                                Reset to defaults
                            </Button>

                            <FieldGroup className='gap-4'>
                                {simulationSettings.map(
                                    ({
                                        label,
                                        description,
                                        value,
                                        min,
                                        max,
                                        step,
                                        key,
                                    }) => (
                                        <Field key={key}>
                                            <div className='flex items-center justify-between w-full mb-1'>
                                                <div className='flex items-center gap-1'>
                                                    <FieldLabel className='text-xs'>
                                                        {label}
                                                    </FieldLabel>
                                                    <TooltipHint
                                                        label={description}
                                                        side='right'
                                                    >
                                                        <InfoIcon
                                                            className='size-3 text-muted-foreground cursor-help'
                                                            weight='bold'
                                                        />
                                                    </TooltipHint>
                                                </div>
                                                <span className='text-xs text-muted-foreground tabular-nums w-12 text-right'>
                                                    {value.toFixed(2)}
                                                </span>
                                            </div>
                                            <Slider
                                                min={min}
                                                max={max}
                                                step={step}
                                                value={[value]}
                                                onValueChange={(values) => {
                                                    const v = sliderValue(values);
                                                    if (v === undefined) return;
                                                    setConfig((prev) => ({
                                                        ...prev,
                                                        [key]: v,
                                                    }));
                                                }}
                                            />
                                        </Field>
                                    ),
                                )}
                            </FieldGroup>
                        </div>
                    </ScrollArea>
                </TabsContent>
            </Tabs>
        </div>
    );
}
