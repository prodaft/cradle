import * as React from 'react';

import { cn } from '@/lib/utils';

interface FileDropzoneProps extends Omit<React.ComponentProps<'div'>, 'onDrop'> {
    /** Called with the dropped or browsed file. */
    onFile: (file: File) => void;
    disabled?: boolean;
    invalid?: boolean;
    /** Id of the hidden file input, so a `<label htmlFor>` opens the file browser. */
    inputId?: string;
}

/**
 * Area that takes one file by drag and drop, or by a click anywhere in it, which opens
 * the file browser. Put a button inside as the keyboard path; its click bubbles here.
 */
function FileDropzone({
    onFile,
    disabled = false,
    invalid = false,
    inputId,
    className,
    children,
    ...props
}: FileDropzoneProps) {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = React.useState(false);

    const take = (files: FileList | null) => {
        const file = files?.[0];
        if (file && !disabled) onFile(file);
    };

    return (
        <>
            <div
                data-slot='file-dropzone'
                data-dragging={dragging || undefined}
                data-disabled={disabled || undefined}
                data-invalid={invalid || undefined}
                className={cn(
                    'flex select-none flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 transition-colors hover:bg-accent/30 data-disabled:pointer-events-none data-disabled:opacity-50 data-dragging:border-primary/30 data-dragging:bg-accent/30 data-invalid:border-destructive',
                    className,
                )}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node | null,
                        )
                    ) {
                        setDragging(false);
                    }
                }}
                onDrop={(event) => {
                    event.preventDefault();
                    setDragging(false);
                    take(event.dataTransfer.files);
                }}
                {...props}
            >
                {children}
            </div>
            {/* Outside the zone, so the input's own click does not bubble back into it. */}
            <input
                ref={inputRef}
                id={inputId}
                type='file'
                hidden
                disabled={disabled}
                onChange={(event) => {
                    take(event.target.files);
                    // Clear it, so picking the same file again still fires onChange.
                    event.target.value = '';
                }}
            />
        </>
    );
}

export { FileDropzone };
