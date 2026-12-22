import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export interface ZipEntry {
  path: string;
  data: Uint8Array | Blob;
  /** Store without compressing (images, PDFs and other packed files). */
  store?: boolean;
}

/**
 * Builds a zip one file at a time. Output is handed to Blobs as it is made, so
 * a whole course of slide images does not have to sit in memory at once.
 */
export async function buildZipBlob(entries: ZipEntry[]): Promise<Blob> {
  const parts: Blob[] = [];
  let failure: Error | null = null;
  const archive = new Zip((err, chunk) => {
    if (err) failure = err;
    else parts.push(new Blob([new Uint8Array(chunk)]));
  });

  for (const entry of entries) {
    const file = entry.store
      ? new ZipPassThrough(entry.path)
      : new ZipDeflate(entry.path, { level: 1 });
    archive.add(file);
    const data =
      entry.data instanceof Blob ? new Uint8Array(await entry.data.arrayBuffer()) : entry.data;
    file.push(data, true);
    if (failure) throw failure;
  }

  archive.end();
  if (failure) throw failure;
  return new Blob(parts, { type: 'application/zip' });
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
