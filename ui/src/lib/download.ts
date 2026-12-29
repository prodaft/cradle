/**
 * Start a browser download of a URL that answers with `Content-Disposition: attachment`,
 * without opening a tab: one hidden frame each, so several downloads neither cancel each
 * other nor trip the popup blocker. The browser may still ask before allowing several
 * downloads, and a storage error answered to the frame can't be seen from here.
 */
export function downloadInBackground(url: string) {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = url;
    document.body.appendChild(frame);
    window.setTimeout(() => frame.remove(), 60_000);
}
