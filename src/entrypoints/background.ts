import { defineBackground, browser } from '#imports';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/** Resolves once the file is on disk, so "saved" is only said when it is. */
async function written(id: number) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const [item] = await browser.downloads.search({ id });
    if (!item) return;
    // Chrome holds some file types until the user allows them; that is theirs to do
    if (item.state === 'complete' || (item.danger && item.danger !== 'safe' && item.danger !== 'accepted')) return;
    if (item.state === 'interrupted') throw new Error(item.error || 'download interrupted');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('writing the file took too long');
}

export default defineBackground(() => {
  // Chrome only; Firefox has its own sidebar button
  (browser as any).sidePanel
    ?.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err: unknown) => console.error(err));
  if ((browser as any).sidebarAction) {
    browser.action.onClicked.addListener(() => (browser as any).sidebarAction.toggle());
  }

  // Files arriving in pieces from the course page
  const pieces = new Map<string, string[]>();

  browser.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
    if (message?.action === 'SAVE_FILE') {
      const parts = pieces.get(message.id) ?? [];
      parts.push(message.piece);
      if (!message.last) {
        pieces.set(message.id, parts);
        sendResponse({ ok: true });
        return false;
      }
      pieces.delete(message.id);
      browser.downloads
        .download({
          url: `data:application/octet-stream;base64,${parts.join('')}`,
          filename: message.path,
          conflictAction: 'overwrite',
          saveAs: false,
        })
        .then(written)
        .then(() => sendResponse({ ok: true }))
        .catch((err: any) => sendResponse({ ok: false, error: `${message.path}: ${err?.message || err}` }));
      return true;
    }
    if (message?.action === 'FETCH_BINARY' && typeof message.url === 'string') {
      (async () => {
        try {
          const isUdemyMain = message.url.includes('udemy.com') && !message.url.includes('udemycdn.com');
          let response = await fetch(message.url, {
            credentials: isUdemyMain ? 'include' : 'omit',
          });

          if (!response.ok && isUdemyMain) {
            response = await fetch(message.url, { credentials: 'omit' });
          }

          if (!response.ok) {
            sendResponse({
              ok: false,
              status: response.status,
              error: `HTTP ${response.status}`,
            });
            return;
          }

          const buffer = await response.arrayBuffer();
          const base64 = arrayBufferToBase64(buffer);
          const contentDisposition = response.headers.get('content-disposition') || '';
          const contentType = response.headers.get('content-type') || '';

          sendResponse({
            ok: true,
            base64,
            contentDisposition,
            contentType,
          });
        } catch (err: any) {
          sendResponse({
            ok: false,
            error: err?.message || String(err),
          });
        }
      })();

      return true; // Keep message channel open for async response
    }
    return false;
  });
});

