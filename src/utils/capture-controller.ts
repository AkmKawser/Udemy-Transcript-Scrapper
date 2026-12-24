/**
 * Reads a lecture video in a hidden player and keeps one image per slide,
 * with the matching transcript. Nothing plays on screen.
 * A small version of the video is downloaded and searched for slide changes;
 * only the slides themselves are then fetched from the sharpest one.
 */
import {
  SlideTimeline,
  buildSlidesMarkdown,
  sampleTimes,
  seekTimes,
  THUMB_W,
  THUMB_H,
} from './slide-capture';
import { getLectureMedia } from './udemy-api';
import { isProtectedError } from './protected';

const WAIT_MS = 60_000; // two courses at once share the connection
const DOWNLOAD_MS = 300_000;
const SILENT_MS = 30_000; // no data at all for this long
const PICTURE_PLAYERS = 3; // fetching a picture is mostly waiting for the network

function waitFor(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', start: () => void) {
  return new Promise<void>((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ok);
      video.removeEventListener('error', fail);
      error ? reject(error) : resolve();
    };
    const ok = () => done();
    const fail = () => done(new Error('The video could not be loaded.'));
    const timer = setTimeout(() => done(new Error('The video took too long to load.')), WAIT_MS);
    video.addEventListener(event, ok);
    video.addEventListener('error', fail);
    start();
  });
}

/** Opens the first address that loads; later ones are fallbacks. */
async function load(video: HTMLVideoElement, urls: string[]) {
  for (const [i, url] of urls.entries()) {
    try {
      await waitFor(video, 'loadeddata', () => (video.src = url));
      return;
    } catch (err) {
      if (i === urls.length - 1) throw err;
      console.info('[Udemy Transcript Scrapper] Falling back to a smaller video:', err);
    }
  }
}

function draw(video: HTMLVideoElement, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, width, height);
  return { canvas, ctx };
}

/**
 * The whole small video, kept in memory: searching a local copy is many times
 * faster than seeking over the network. Null when it cannot be fetched.
 */
async function download(
  url: string | null,
  isCancelled: () => boolean
): Promise<string | null> {
  if (!url) return null;
  const abort = new AbortController();
  // Pause and Stop should not wait for a whole video to arrive
  const watch = setInterval(() => isCancelled() && abort.abort(), 200);
  const limit = setTimeout(() => abort.abort(), DOWNLOAD_MS);
  let silent = setTimeout(() => abort.abort(), SILENT_MS);
  const heard = () => {
    clearTimeout(silent);
    silent = setTimeout(() => abort.abort(), SILENT_MS);
  };
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const parts: BlobPart[] = [];
    for (;;) {
      heard();
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value as BlobPart);
    }
    return URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
  } catch (err) {
    console.info('[Udemy Transcript Scrapper] Searching the video online instead:', err);
    return null;
  } finally {
    clearInterval(watch);
    clearTimeout(limit);
    clearTimeout(silent);
  }
}

async function seek(video: HTMLVideoElement, time: number) {
  const times = seekTimes(time, video.duration);
  for (const [i, at] of times.entries()) {
    if (Math.abs(video.currentTime - at) <= 0.01) return;
    try {
      await waitFor(video, 'seeked', () => (video.currentTime = at));
      return;
    } catch (err) {
      if (i === times.length - 1) throw err;
    }
  }
}

function hiddenPlayer() {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous'; // needed to read frames back
  video.muted = true;
  video.preload = 'auto';
  return video;
}

function unload(video: HTMLVideoElement) {
  video.removeAttribute('src');
  video.load(); // stop buffering
}

/** Small grayscale copy of the current frame, used for comparisons. */
function thumbnail(video: HTMLVideoElement): Uint8Array {
  const { data } = draw(video, THUMB_W, THUMB_H).ctx.getImageData(0, 0, THUMB_W, THUMB_H);
  const gray = new Uint8Array(THUMB_W * THUMB_H);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
  }
  return gray;
}

/** The current frame as a full-size JPEG data URL. */
async function jpeg(video: HTMLVideoElement): Promise<string> {
  const { canvas } = draw(video, video.videoWidth, video.videoHeight);
  return canvas.toDataURL('image/jpeg', 0.92);
}

export interface LectureSlides {
  title: string;
  count: number;
  /** Markdown with the pictures inside; null when blank or cancelled */
  note: Blob | null;
}

async function readLecture(
  courseId: number,
  courseTitle: string,
  lectureId: number,
  onProgress: (percent: number, count: number) => void,
  isCancelled: () => boolean,
  /** what is being waited for, so a stall can be seen */
  onStep: (step: string) => void = () => {}
): Promise<LectureSlides> {
  const scan = hiddenPlayer();
  const sharp: HTMLVideoElement[] = [];
  let local: string | null = null;
  try {
    onStep('getting lecture info');
    const { title, videoUrls, scanUrls, scanFile, cues } = await getLectureMedia(courseId, lectureId);
    const cancelled = { title, count: 0, note: null };

    // 1. Find when each new picture appears
    onStep('downloading the video');
    local = await download(scanFile, isCancelled);
    if (isCancelled()) return cancelled;
    onStep('opening the video');
    await load(scan, local ? [local, ...scanUrls] : scanUrls);
    const duration = scan.duration;
    const timeline = new SlideTimeline();
    const shots: number[] = [];
    const times = sampleTimes(duration);
    for (let i = 0; i < times.length; i++) {
      if (isCancelled()) return cancelled;
      await seek(scan, times[i]);
      if (timeline.push(thumbnail(scan), times[i])) shots.push(times[i]);
      onProgress(Math.round(((i + 1) / times.length) * 80), shots.length);
    }
    unload(scan);

    // 2. Take just those pictures at full quality, a few at a time
    onStep('taking the pictures');
    const images = new Array<string>(shots.length);
    let next = 0;
    let taken = 0;
    const takePictures = async () => {
      const video = hiddenPlayer();
      sharp.push(video);
      await load(video, videoUrls);
      while (next < shots.length && !isCancelled()) {
        const shot = next++;
        await seek(video, shots[shot]);
        images[shot] = await jpeg(video);
        onProgress(80 + Math.round((++taken / shots.length) * 20), taken);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PICTURE_PLAYERS, shots.length) }, takePictures)
    );
    if (isCancelled()) return cancelled;

    const { segments } = timeline;
    const slides = segments.map((segment, i) => ({
      start: i === 0 ? 0 : segment.start,
      end: segments[i + 1]?.start ?? duration,
      image: segment.image,
    }));
    const note = slides.length
      ? new Blob([buildSlidesMarkdown(courseTitle, title, slides, cues, images)])
      : null;
    return { title, count: images.length, note };
  } finally {
    unload(scan);
    sharp.forEach(unload);
    if (local) URL.revokeObjectURL(local);
  }
}

/** Reads one lecture's video and returns its note, trying twice as streams can stall. */
export async function captureLecture(
  ...args: Parameters<typeof readLecture>
): Promise<LectureSlides> {
  try {
    return await readLecture(...args);
  } catch (err) {
    if (isProtectedError(err)) throw err; // trying again cannot help
    console.info('[Udemy Transcript Scrapper] Trying the lecture again:', err);
    return readLecture(...args);
  }
}
