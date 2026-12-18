export function getStorageItem(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

export function setStorageItem(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // ignore storage failures (private mode, blocked storage, quota)
    }
}

export function removeStorageItem(key: string): void {
    try {
        localStorage.removeItem(key);
    } catch {
        // ignore storage failures (private mode, blocked storage, quota)
    }
}

export function getCsrfToken(): string | null {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
    const raw = match?.[1];
    return raw === undefined ? null : decodeURIComponent(raw);
}
