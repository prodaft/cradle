import { registerOpenapiAuthCallbacks } from '@services/openapi/client-auth';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getRouter } from './router';

registerOpenapiAuthCallbacks();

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

createRoot(document.getElementById('app')!).render(
    <StrictMode>
        <RouterProvider router={getRouter()} />
    </StrictMode>,
);
