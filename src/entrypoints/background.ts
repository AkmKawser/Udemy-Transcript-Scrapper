import { ROOT_FOLDER } from '@/utils/course-folder';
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

export default defineBackground(() => {
  // Chrome only; Firefox has its own sidebar button
  (browser as any).sidePanel
    ?.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err: unknown) => console.error(err));
  if ((browser as any).sidebarAction) {
    browser.action.onClicked.addListener(() => (browser as any).sidebarAction.toggle());
  }

  // A page cannot choose a folder for its download, so the zip is moved there as it starts
  const nameZip = (name: string) => {
    const api = (globalThis as any).chrome?.downloads;
    if (!api?.onDeterminingFilename) return false; // Firefox: it stays in Downloads
    const listener = (item: any, suggest: (s?: object) => void) => {
      if (!item.url.startsWith('blob:https://www.udemy.com/') || !item.filename.endsWith('.zip')) {
        suggest();
        return;
      }
      // Answer first: Chrome ignores a suggestion from a listener already removed
      suggest({ filename: `${ROOT_FOLDER}/${name}`, conflictAction: 'uniquify' });
      api.onDeterminingFilename.removeListener(listener);
    };
    api.onDeterminingFilename.addListener(listener);
    setTimeout(() => api.onDeterminingFilename.removeListener(listener), 60_000);
    return true;
  };

  browser.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
    if (message?.action === 'NAME_ZIP' && typeof message.name === 'string') {
      sendResponse({ ok: nameZip(message.name) });
      return false;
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

