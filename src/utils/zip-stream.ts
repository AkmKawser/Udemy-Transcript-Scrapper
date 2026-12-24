export interface ZipEntry {
  path: string;
  data: Uint8Array | Blob;
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

async function crc32(blob: Blob) {
  let crc = 0xffffffff;
  const reader = blob.stream().getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    const bytes = next.value;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Little-endian fields, each given as [value, size in bytes]. */
function record(...fields: [number, 2 | 4 | 8][]) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [, size]) => sum + size, 0)));
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

const MAX = 0xffffffff;
const UTF8_NAMES = 0x800;

/**
 * Builds one zip of any size (ZIP64 past 4 GB). Nothing is compressed, so the
 * zip only points at the files' Blobs instead of copying a whole course.
 */
export async function buildZipBlob(
  entries: ZipEntry[],
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const size = (data: ZipEntry['data']) => (data instanceof Blob ? data.size : data.length);
  const total = entries.reduce((sum, entry) => sum + size(entry.data), 0);
  let done = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;

  for (const entry of entries) {
    const data = entry.data instanceof Blob ? entry.data : new Blob([new Uint8Array(entry.data)]);
    if (data.size >= MAX) throw new Error(`${entry.path} is too large for the zip.`);
    const name = new TextEncoder().encode(entry.path);
    const crc = await crc32(data);
    // What the local header and the directory both say about the file
    const about: [number, 2 | 4][] = [
      [UTF8_NAMES, 2], [0, 2], [time, 2], [date, 2], [crc, 4], [data.size, 4], [data.size, 4], [name.length, 2],
    ];
    const header = record([0x04034b50, 4], [20, 2], ...about, [0, 2]);
    parts.push(header, name, data);

    const far = offset >= MAX;
    const extra = far ? record([1, 2], [8, 2], [offset, 8]) : new Uint8Array();
    const listed = record(
      [0x02014b50, 4], [45, 2], [far ? 45 : 20, 2], ...about,
      [extra.length, 2], [0, 2], [0, 2], [0, 2], [0, 4], [far ? MAX : offset, 4]
    );
    directory.push(listed, name, extra);
    offset += header.length + name.length + data.size;
    directorySize += listed.length + name.length + extra.length;
    done += data.size;
    onProgress?.(total ? Math.floor((done / total) * 100) : 100);
  }

  const count = entries.length;
  const end: BlobPart[] = [];
  if (count >= 0xffff || offset >= MAX || directorySize >= MAX) {
    end.push(
      record(
        [0x06064b50, 4], [44, 8], [45, 2], [45, 2], [0, 4], [0, 4],
        [count, 8], [count, 8], [directorySize, 8], [offset, 8]
      ),
      record([0x07064b50, 4], [0, 4], [offset + directorySize, 8], [1, 4])
    );
  }
  end.push(
    record(
      [0x06054b50, 4], [0, 2], [0, 2], [Math.min(count, 0xffff), 2], [Math.min(count, 0xffff), 2],
      [Math.min(directorySize, MAX), 4], [Math.min(offset, MAX), 4], [0, 2]
    )
  );
  return new Blob([...parts, ...directory, ...end], { type: 'application/zip' });
}

/** Starts the download. Call what it returns once the file is on disk. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return () => URL.revokeObjectURL(url);
}
