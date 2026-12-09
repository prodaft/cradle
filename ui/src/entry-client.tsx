import { registerOpenapiAuthCallbacks } from '@services/openapi/client-auth';
import { StartClient } from '@tanstack/react-start/client';
import { StrictMode, startTransition } from 'react';
import { hydrateRoot } from 'react-dom/client';

registerOpenapiAuthCallbacks();

// A deploy removes the previous build's files. TanStack Router reloads once when a page's
// code is missing; Vite reports a missing CSS file of that page first, so reload once here.
window.addEventListener('vite:preloadError', (event) => {
    const { message } = event.payload;
    const key = `cradle:preload-reload:${message}`;
    if (!message.startsWith('Unable to preload CSS') || sessionStorage.getItem(key)) {
        return;
    }
    sessionStorage.setItem(key, '1');
    event.preventDefault();
    location.reload();
});

startTransition(() => {
    hydrateRoot(
        document,
        <StrictMode>
            <StartClient />
        </StrictMode>,
    );
});
