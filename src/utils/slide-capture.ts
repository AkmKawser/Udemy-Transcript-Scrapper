/** Pure logic for slide capture (no DOM), so it can be unit tested. */

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** A stretch of the video during which one picture was on screen. */
export interface Segment {
  image: number;
  start: number;
}

export interface Slide {
  start: number;
  end: number;
  /** index into the list of pictures */
  image: number;
}

const PIXEL_DELTA = 30; // grey levels before a pixel counts as changed
const SAME_RATIO = 0.008; // at most this share of changed pixels = same picture
export const THUMB_W = 320; // size of the grey copies that are compared
export const THUMB_H = 180;
const WINDOW = 16; // square searched for small additions such as a new label
const LOCAL_PIXELS = 10; // changed pixels in one square that count as an addition

export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of vtt.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [start, end] = lines[at]
      .split('-->')
      .map((side) => side.trim().split(' ')[0].split(':').reduce((total, part) => total * 60 + Number(part), 0));
    const text = lines.slice(at + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

export function diffRatio(a: Uint8Array, b: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > PIXEL_DELTA) changed++;
  }
  return changed / a.length;
}

/** True when some small square changed clearly, even if the whole frame barely did. */
export function hasLocalChange(a: Uint8Array, b: Uint8Array): boolean {
  const rows = Math.ceil(a.length / THUMB_W);
  for (let top = 0; top < rows; top += WINDOW / 2) {
    for (let left = 0; left < THUMB_W; left += WINDOW / 2) {
      let changed = 0;
      for (let y = top; y < Math.min(top + WINDOW, rows); y++) {
        for (let x = left; x < Math.min(left + WINDOW, THUMB_W); x++) {
          const i = y * THUMB_W + x;
          if (Math.abs(a[i] - b[i]) > PIXEL_DELTA) changed++;
        }
      }
      if (changed >= LOCAL_PIXELS) return true;
    }
  }
  return false;
}

/** A near-black flat frame: what a protected or not-yet-loaded video draws. */
export function isBlank(gray: Uint8Array): boolean {
  let sum = 0;
  let squares = 0;
  for (const v of gray) {
    sum += v;
    squares += v * v;
  }
  const mean = sum / gray.length;
  return mean < 10 && Math.sqrt(Math.max(0, squares / gray.length - mean * mean)) < 6;
}

const MOVING_LIMIT = 10; // seconds before a picture that never holds still is taken anyway

const samePicture = (a: Uint8Array, b: Uint8Array) =>
  diffRatio(a, b) <= SAME_RATIO && !hasLocalChange(a, b);

/** Turns sampled frames into a timeline of which picture was shown when. */
export class SlideTimeline {
  readonly segments: Segment[] = [];
  private images: Uint8Array[] = [];
  private candidate: { frame: Uint8Array; time: number } | null = null;
  private movingSince: number | null = null;

  /**
   * Feed one sampled frame, in time order. Returns true when this frame is a
   * picture not seen before, so the caller should save it.
   */
  push(frame: Uint8Array, time: number): boolean {
    if (isBlank(frame)) return false;
    const current = this.segments.length
      ? this.images[this.segments[this.segments.length - 1].image]
      : null;

    if (current && samePicture(current, frame)) {
      this.candidate = null;
      this.movingSince = null;
      return false;
    }

    // A small addition leaves most of the frame as it was
    const small = current !== null && diffRatio(current, frame) <= SAME_RATIO;
    const held =
      this.candidate !== null &&
      diffRatio(this.candidate.frame, frame) <= SAME_RATIO &&
      (!small || !hasLocalChange(this.candidate.frame, frame));

    if (!small) this.movingSince ??= time;
    const movingTooLong = !small && time - this.movingSince! >= MOVING_LIMIT;

    if (!held) {
      this.candidate = { frame, time };
      if (!movingTooLong) return false;
    }

    let image = this.images.findIndex((known) => samePicture(known, frame));
    const isNew = image < 0;
    if (isNew) image = this.images.push(frame) - 1;
    const start = this.candidate!.time;
    this.candidate = null;
    this.movingSince = null;
    if (this.segments[this.segments.length - 1]?.image !== image) {
      this.segments.push({ image, start });
    }
    return isNew;
  }
}

export interface VideoStream {
  type?: string;
  label?: string;
  file?: string;
}

/** The sharpest directly playable video file, or null if there is none. */
export function pickMp4(streams: VideoStream[]): string | null {
  const best = streams
    .filter((s) => s.type === 'video/mp4' && s.file)
    .sort((a, b) => (Number(b.label) || 0) - (Number(a.label) || 0))[0];
  return best?.file ?? null;
}

/** The pictures listed in an HLS master playlist. */
function variants(playlist: string, playlistUrl: string) {
  const lines = playlist.split(/\r?\n/);
  const found: Array<{ width: number; height: number; url: string }> = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const size = lines[i].match(/^#EXT-X-STREAM-INF:.*RESOLUTION=(\d+)x(\d+)/);
    if (!size) continue;
    const url = new URL(lines[i + 1].trim(), playlistUrl).href;
    found.push({ width: Number(size[1]), height: Number(size[2]), url });
  }
  return found.sort((a, b) => a.width * a.height - b.width * b.height);
}

/** URL of the largest picture, used for the saved slides. */
export function bestVariant(playlist: string, playlistUrl: string): string | null {
  return variants(playlist, playlistUrl).pop()?.url ?? null;
}

/** URL of a small but readable picture, used to find when slides change. */
export function smallVariant(playlist: string, playlistUrl: string): string | null {
  const all = variants(playlist, playlistUrl);
  return (all.find((v) => v.height >= 360) ?? all.pop())?.url ?? null;
}

/** The smallest plain mp4 that is still readable, small enough to download whole. */
export function pickSmallMp4(streams: VideoStream[]): string | null {
  const usable = streams
    .filter((s) => s.type === 'video/mp4' && s.file && Number(s.label) >= 360)
    .sort((a, b) => Number(a.label) - Number(b.label));
  return usable[0]?.file ?? null;
}

const STEP_SECONDS = 0.5;

/** Where to look in a video: twice a second, so picture times are that exact. */
export function sampleTimes(duration: number): number[] {
  const last = Math.max(0, duration - 0.05);
  const times: number[] = [];
  for (let t = 0; t < duration; t += STEP_SECONDS) times.push(Math.min(t, last));
  return times;
}

// Some streams end their picture before their stated length, and then never
// answer a jump into that last split second
const END_MARGIN = 0.25;

/** Where to jump for the picture at `time`: earlier frames follow, in case one never answers. */
export function seekTimes(time: number, duration: number): number[] {
  const first = Math.max(0, Math.min(time, duration - END_MARGIN));
  return [...new Set([first, Math.max(0, first - 1), Math.max(0, first - 3)])];
}

const LONGEST_SENTENCE = 12; // seconds; for captions without punctuation
const PAUSE = 1.5; // seconds of silence that also end a sentence

/** Joins caption fragments into sentences, estimating where each begins and ends. */
export function toSentences(cues: Cue[]): Cue[] {
  const sentences: Cue[] = [];
  let open: Cue | null = null;
  for (const cue of cues) {
    if (open && cue.start - open.end >= PAUSE) {
      sentences.push(open);
      open = null;
    }
    const perChar = (cue.end - cue.start) / cue.text.length;
    let used = 0;
    for (const piece of cue.text.split(/(?<=[.?!।])\s+/)) {
      const start = cue.start + used * perChar;
      used += piece.length + 1;
      const end = Math.min(cue.end, cue.start + used * perChar);
      open = open ? { start: open.start, end, text: `${open.text} ${piece}` } : { start, end, text: piece };
      if (/[.?!।]["')\]]*$/.test(piece) || open.end - open.start >= LONGEST_SENTENCE) {
        sentences.push(open);
        open = null;
      }
    }
  }
  if (open) sentences.push(open);
  return sentences;
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Each slide with its times and the sentences said mostly while it was shown.
 * Pictures are embedded as data URLs, defined once at the end so the text above
 * stays readable and a repeated slide is not stored twice.
 */
export function buildSlidesMarkdown(
  courseTitle: string,
  lectureTitle: string,
  slides: Slide[],
  cues: Cue[],
  images: string[]
): string {
  const words: string[][] = slides.map(() => []);
  for (const sentence of toSentences(cues)) {
    let best = 0;
    let most = -Infinity;
    slides.forEach((slide, i) => {
      // Negative when they do not meet, so a stray sentence goes to the nearest slide
      const overlap = Math.min(sentence.end, slide.end) - Math.max(sentence.start, slide.start);
      if (overlap > most) {
        most = overlap;
        best = i;
      }
    });
    words[best]?.push(sentence.text);
  }

  let md = `# ${lectureTitle}\n\nCourse: ${courseTitle}\n`;
  slides.forEach((slide, i) => {
    md +=
      `\n## Slide ${i + 1} (${clock(slide.start)} – ${clock(slide.end)})\n\n![Slide ${i + 1}][image-${slide.image + 1}]\n\n` +
      `${words[i].join(' ') || (cues.length ? '_Nothing was said here._' : '_No transcript available._')}\n`;
  });
  md += `\n${images.map((url, i) => `[image-${i + 1}]: ${url}`).join('\n')}\n`;
  return md;
}
