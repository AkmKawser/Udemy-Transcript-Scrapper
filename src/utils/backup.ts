/**
 * A copy of each finished lecture as a small zip on disk, so that nothing that
 * happens to the extension or to Chrome's storage can lose it.
 */
import { unzipSync, strFromU8, strToU8 } from 'fflate';
import { buildZipBlob, type ZipEntry } from './zip-stream.ts';
import { sanitizeFileName } from './helpers.ts';
import type { DownloadedResource } from './types';
import type { SavedLecture } from './progress-db';

export const BACKUP_FOLDER = '_Backup';

export interface BackupMeta {
  courseId: number;
  lectureId: number;
  title: string;
  courseTitle: string;
  url: string;
  total: number; // lectures in the course
  hasVideo: boolean;
}

export const backupName = (title: string, lectureId: number) =>
  `${sanitizeFileName(title).substring(0, 50).trim().replace(/^[.~ ]+/, '')} [${lectureId}].zip`;

export async function packLecture(meta: BackupMeta, saved: Partial<SavedLecture>) {
  const files: ZipEntry[] = [];
  const resources = (saved.resources ?? []).map(({ data, ...rest }, i) => {
    if (!data) return rest;
    const file = `files/${i}_${sanitizeFileName(rest.filename)}`;
    files.push({ path: file, data });
    return { ...rest, file };
  });
  if (saved.video?.note) files.push({ path: 'note.md', data: saved.video.note });
  const about = {
    meta,
    content: saved.content,
    resources,
    video: saved.video && { blank: saved.video.blank },
  };
  return buildZipBlob([{ path: 'backup.json', data: strToU8(JSON.stringify(about)) }, ...files]);
}

export function unpackLecture(bytes: Uint8Array) {
  const files = unzipSync(bytes);
  if (!files['backup.json']) throw new Error('Not a backup file.');
  const about = JSON.parse(strFromU8(files['backup.json']));
  const meta = about.meta as BackupMeta;
  const saved: SavedLecture = {
    courseId: meta.courseId,
    lectureId: meta.lectureId,
    content: about.content,
    resources: about.resources.map(({ file, ...rest }: DownloadedResource & { file?: string }) =>
      file ? { ...rest, data: files[file] } : rest
    ),
  };
  if (about.video) {
    const note = files['note.md'];
    saved.video = { note: note ? new Blob([new Uint8Array(note)]) : null, blank: about.video.blank };
  }
  return { meta, saved };
}
