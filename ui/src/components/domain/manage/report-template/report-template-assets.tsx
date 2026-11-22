import { Button } from '@/components/ui/button';
import { FieldDescription } from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { invalidate, queryKeys } from '@/hooks/query';
import { TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useRef } from 'react';
import type { ReportTemplateDetail } from './report-template-options';

type Asset = components['schemas']['ReportTemplateAsset'];
type AssetKind = Asset['kind'];

const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.svg';
const FONT_ACCEPT = '.otf,.ttf,.woff,.woff2';

const IMAGE_SLOTS: { kind: AssetKind; label: string; description: string }[] = [
    {
        kind: 'logo',
        label: 'Logo',
        description: 'On the cover and in the page footer.',
    },
    {
        kind: 'cover_image',
        label: 'Cover image',
        description:
            'Hero image on the cover. Without one, the cover uses a gradient in the accent color.',
    },
    {
        kind: 'watermark',
        label: 'Watermark',
        description:
            'Drawn faintly in the middle of every page. Set its size, rotation and opacity with the --report-watermark-* variables (Typography & CSS tab).',
    },
];

const FILE_LISTS: {
    kind: AssetKind;
    title: string;
    uploadLabel: string;
    accept: string;
    description: ReactNode;
    empty: string;
}[] = [
    {
        kind: 'font',
        title: 'Fonts',
        uploadLabel: 'Upload fonts',
        accept: FONT_ACCEPT,
        description: (
            <>
                Name files &lt;Family&gt;-&lt;Style&gt;.otf (or .ttf, .woff, .woff2),
                for example Brand-Regular.otf, Brand-Bold.otf and
                Brand-SemiBoldItalic.woff2. Fonts are embedded in every HTML and PDF
                report, so make sure their license allows that.
            </>
        ),
        empty: 'No fonts; reports use Roboto.',
    },
    {
        kind: 'image',
        title: 'Stylesheet files',
        uploadLabel: 'Upload files',
        accept: `${IMAGE_ACCEPT},${FONT_ACCEPT}`,
        description: (
            <>
                Images (or fonts) for the custom CSS, such as a partner logo in the
                footer. Use them by file name, for example{' '}
                <code>url(&quot;partner.png&quot;)</code>; they are embedded into every
                report.
            </>
        ),
        empty: 'No stylesheet files.',
    },
];

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const ASSET_INVALIDATION = invalidate(
    queryKeys.reportTemplates.details(),
    queryKeys.reportTemplates.previews(),
);

function useAssetMutations(templateId: string) {
    const upload = useMutation({
        mutationFn: async ({ kind, file }: { kind: AssetKind; file: File }) => {
            const { error, response } = await fetchClient.POST(
                '/reports/templates/{template_id}/assets/',
                {
                    params: { path: { template_id: templateId } },
                    body: { kind, file: file as unknown as string },
                    bodySerializer: (body) => {
                        const form = new FormData();
                        form.append('kind', body.kind);
                        form.append('file', body.file as unknown as Blob);
                        return form;
                    },
                },
            );
            if (error) throw { response, error };
        },
        meta: { invalidateQueries: ASSET_INVALIDATION },
    });
    const remove = useMutation({
        mutationFn: async (assetId: string) => {
            const { error, response } = await fetchClient.DELETE(
                '/reports/templates/{template_id}/assets/{asset_id}/',
                { params: { path: { template_id: templateId, asset_id: assetId } } },
            );
            if (error) throw { response, error };
        },
        meta: { invalidateQueries: ASSET_INVALIDATION },
    });
    return { upload, remove };
}

interface UploadButtonProps {
    accept: string;
    multiple?: boolean;
    disabled: boolean;
    label: string;
    onFiles: (files: File[]) => void;
}

function UploadButton({
    accept,
    multiple,
    disabled,
    label,
    onFiles,
}: UploadButtonProps) {
    const input = useRef<HTMLInputElement>(null);
    return (
        <>
            <input
                ref={input}
                type='file'
                accept={accept}
                multiple={multiple}
                className='hidden'
                onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length) onFiles(files);
                }}
            />
            <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={disabled}
                onClick={() => input.current?.click()}
            >
                <UploadSimpleIcon weight='bold' data-icon='inline-start' />
                {label}
            </Button>
        </>
    );
}

function AssetRow({
    asset,
    editable,
    removing,
    onRemove,
}: {
    asset: Asset;
    editable: boolean;
    removing: boolean;
    onRemove: () => void;
}) {
    return (
        <div className='flex items-center justify-between gap-3 rounded-md border px-3 py-2'>
            <div className='min-w-0'>
                <div className='text-sm truncate'>{asset.filename}</div>
                <div className='text-xs text-muted-foreground'>
                    {formatSize(asset.size)}
                </div>
            </div>
            {editable && asset.id && (
                <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={`Remove ${asset.filename}`}
                    disabled={removing}
                    onClick={onRemove}
                >
                    <TrashIcon weight='bold' />
                </Button>
            )}
        </div>
    );
}

/** Images and fonts of a template; uploads and removals only for custom templates. */
export default function ReportTemplateAssets({
    template,
}: {
    template: ReportTemplateDetail;
}) {
    const { upload, remove } = useAssetMutations(template.id);
    const busy = upload.isPending || remove.isPending;

    const uploadAll = async (kind: AssetKind, files: File[]) => {
        for (const file of files) {
            try {
                await upload.mutateAsync({ kind, file });
            } catch {
                // Shown by the mutation's error handling; keep uploading the rest.
            }
        }
    };

    return (
        <div className='flex flex-col gap-8'>
            <div className='flex flex-col gap-4'>
                <div className='space-y-4'>
                    <h3 className='font-semibold text-base'>Images</h3>
                    <Separator />
                </div>
                {IMAGE_SLOTS.map((slot) => {
                    const asset = template.assets.find((a) => a.kind === slot.kind);
                    return (
                        <div
                            key={slot.kind}
                            className='flex flex-col gap-2 md:flex-row md:items-start md:justify-between md:gap-6'
                        >
                            <div className='space-y-1 md:max-w-sm'>
                                <div className='text-sm font-medium'>{slot.label}</div>
                                <FieldDescription>{slot.description}</FieldDescription>
                            </div>
                            <div className='flex flex-col gap-2 md:w-80 shrink-0'>
                                {asset ? (
                                    <AssetRow
                                        asset={asset}
                                        editable={template.editable}
                                        removing={busy}
                                        onRemove={() =>
                                            asset.id && remove.mutate(asset.id)
                                        }
                                    />
                                ) : (
                                    <div className='text-sm text-muted-foreground'>
                                        None
                                    </div>
                                )}
                                {template.editable && (
                                    <div>
                                        <UploadButton
                                            accept={IMAGE_ACCEPT}
                                            disabled={busy}
                                            label={asset ? 'Replace' : 'Upload'}
                                            onFiles={(files) =>
                                                uploadAll(slot.kind, files)
                                            }
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
            {FILE_LISTS.map((list) => {
                const files = template.assets.filter(
                    (asset) => asset.kind === list.kind,
                );
                return (
                    <div key={list.kind} className='flex flex-col gap-4'>
                        <div className='space-y-4'>
                            <div className='flex items-center justify-between gap-2'>
                                <h3 className='font-semibold text-base'>
                                    {list.title}
                                </h3>
                                {template.editable && (
                                    <UploadButton
                                        accept={list.accept}
                                        multiple
                                        disabled={busy}
                                        label={list.uploadLabel}
                                        onFiles={(picked) =>
                                            uploadAll(list.kind, picked)
                                        }
                                    />
                                )}
                            </div>
                            <Separator />
                        </div>
                        <FieldDescription>{list.description}</FieldDescription>
                        {files.length ? (
                            <div className='grid gap-2 md:grid-cols-2'>
                                {files.map((asset, index) => (
                                    <AssetRow
                                        // Pack files have no ID, and two may share a name.
                                        key={asset.id ?? `${list.kind}-${index}`}
                                        asset={asset}
                                        editable={template.editable}
                                        removing={busy}
                                        onRemove={() =>
                                            asset.id && remove.mutate(asset.id)
                                        }
                                    />
                                ))}
                            </div>
                        ) : (
                            <div className='text-sm text-muted-foreground'>
                                {list.empty}
                            </div>
                        )}
                    </div>
                );
            })}
            {upload.isPending && (
                <div className='flex items-center gap-2 text-sm text-muted-foreground'>
                    <Spinner /> Uploading...
                </div>
            )}
        </div>
    );
}
