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

  // A page cannot choose a folder for its download, so zips are moved there as they start.
  // Chrome allows one listener, so it serves every course that is finishing.
  const zips = new Map<string, { folder: string; overwrite: boolean }>();
  const started = new Map<string, number>(); // zip name to download id
  const listener = (item: any, suggest: (s?: object) => void) => {
    const wanted = item.url.startsWith('blob:https://www.udemy.com/') && zips.get(item.filename);
    if (!wanted) {
      suggest();
      return;
    }
    zips.delete(item.filename);
    started.set(item.filename, item.id);
    // Answer first: Chrome ignores a suggestion from a listener already removed
    suggest({
      filename: `${wanted.folder}/${item.filename}`,
      conflictAction: wanted.overwrite ? 'overwrite' : 'uniquify',
    });
    if (!zips.size) (globalThis as any).chrome.downloads.onDeterminingFilename.removeListener(listener);
  };
  const nameZip = (name: string, folder = ROOT_FOLDER, overwrite = false) => {
    started.delete(name);
    const event = (globalThis as any).chrome?.downloads?.onDeterminingFilename;
    if (!event) return false; // Firefox: it stays in Downloads
    zips.set(name, { folder, overwrite });
    if (!event.hasListener(listener)) event.addListener(listener);
    setTimeout(() => {
      zips.delete(name);
      if (!zips.size) event.removeListener(listener);
    }, 30 * 60_000); // Chrome may first ask to allow several downloads
    return true;
  };

  browser.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
    if (message?.action === 'NAME_ZIP' && typeof message.name === 'string') {
      sendResponse({ ok: nameZip(message.name, message.folder, message.overwrite) });
      return false;
    }
    if (message?.action === 'ZIP_STATE' && typeof message.name === 'string') {
      // Waits here: timers in a background tab can be slowed to one a minute
      (async () => {
        let state = 'waiting';
        for (const until = Date.now() + 20_000; Date.now() < until; ) {
          if (!(globalThis as any).chrome?.downloads?.onDeterminingFilename) {
            state = 'unknown';
            break;
          }
          const id = started.get(message.name);
          if (id !== undefined) {
            const [item] = await browser.downloads.search({ id });
            state = item?.state ?? 'interrupted';
            if (state !== 'in_progress') {
              // Hundreds of backup files would bury the download list; the file stays
              if (state === 'complete' && message.forget) await browser.downloads.erase({ id });
              break;
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        sendResponse({ state });
      })();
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

