/**
 * What has been downloaded of each unfinished course. It lives in the Udemy
 * page's IndexedDB, which holds pictures and files and survives a restart.
 */
import type { DownloadedResource } from './types';

export interface SavedLecture {
  courseId: number;
  lectureId: number;
  content?: string;
  resources?: DownloadedResource[];
  /** set once the video is read; the note is null when the picture was blank */
  video?: { note: Blob | null; blank: boolean };
}

const STORE = 'lectures';
let opened: Promise<IDBDatabase> | undefined;

function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('udemy-transcript-scrapper', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE, { keyPath: ['courseId', 'lectureId'] });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened;
}

/** Runs one transaction. A failure only costs the ability to continue later. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest, fallback: T) {
  try {
    const db = await open();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result as T);
      tx.onabort = () => reject(tx.error);
    });
  } catch (err) {
    console.info('[Udemy Transcript Scrapper] Progress could not be saved or read:', err);
    return fallback;
  }
}

const ofCourse = (courseId: number) => IDBKeyRange.bound([courseId], [courseId, Infinity]);

export const loadCourse = (courseId: number) =>
  run<SavedLecture[]>('readonly', (store) => store.getAll(ofCourse(courseId)), []);

export async function saveLecture(courseId: number, lectureId: number, part: Partial<SavedLecture>) {
  await run('readwrite', (store) => {
    const get = store.get([courseId, lectureId]);
    get.onsuccess = () => store.put({ ...get.result, ...part, courseId, lectureId });
    return get;
  }, undefined);
}

export async function deleteCourse(courseId: number) {
  await run('readwrite', (store) => store.delete(ofCourse(courseId)), undefined);
}

/** Frees the space of courses no longer in the list. */
export async function deleteCoursesExcept(keep: Set<number>) {
  const keys = await run<[number, number][]>('readonly', (store) => store.getAllKeys(), []);
  for (const id of new Set(keys.map(([courseId]) => courseId))) {
    if (!keep.has(id)) await deleteCourse(id);
  }
}
