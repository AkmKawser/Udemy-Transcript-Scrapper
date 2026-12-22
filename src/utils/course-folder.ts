/** Writes course files under Downloads/Udemy Download/<course>. */
import { browser } from 'wxt/browser';
import { sanitizeFileName } from './helpers';

export const ROOT_FOLDER = 'Udemy Download';
// Divisible by 3, so the base64 pieces can simply be joined
const PIECE = 6 * 1024 * 1024;

export const courseFolder = (courseTitle: string) =>
  sanitizeFileName(courseTitle.replace(/^Course:\s*/, '')).substring(0, 50).trim();

/** Chrome refuses names that start with a dot or ~, or end with a dot or space. */
export const safePath = (path: string) =>
  path
    .split('/')
    .map((part) => part.replace(/[\u0000-\u001f]/g, '').replace(/^[.~ ]+|[. ]+$/g, '') || 'untitled')
    .join('/');

const base64 = (piece: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(piece);
  });

/** Only the background may use the downloads API, so the file is sent to it in pieces. */
export async function saveToFolder(course: string, path: string, data: Uint8Array | Blob) {
  const blob = data instanceof Blob ? data : new Blob([new Uint8Array(data)]);
  const id = crypto.randomUUID();
  for (let from = 0; ; from += PIECE) {
    const last = from + PIECE >= blob.size;
    const reply = await browser.runtime.sendMessage({
      action: 'SAVE_FILE',
      id,
      piece: await base64(blob.slice(from, from + PIECE)),
      path: safePath(`${ROOT_FOLDER}/${course}/${path}`),
      last,
    });
    if (!reply?.ok) throw new Error(reply?.error || `Could not save ${path}`);
    if (last) return;
  }
}
