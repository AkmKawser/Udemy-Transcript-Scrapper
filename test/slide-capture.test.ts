import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVtt, diffRatio, isBlank, SlideTimeline, toSentences, buildSlidesMarkdown, pickMp4, sampleTimes, bestVariant, smallVariant, pickSmallMp4, seekTimes,
} from '../src/utils/slide-capture.ts';

// Real thumbnail size: white slide, dark title bar, plus dark blocks [x, y, w, h]
const slide = (marks: Array<[number, number, number, number]> = []) => {
  const a = new Uint8Array(320 * 180).fill(255);
  a.fill(40, 0, 320 * 20);
  for (const [x, y, w, h] of marks) {
    for (let row = y; row < y + h; row++) a.fill(60, row * 320 + x, row * 320 + x + w);
  }
  return a;
};
const A = slide([[20, 40, 100, 50]]);
const B = slide([[180, 100, 100, 50]]);
const LABEL = slide([[20, 40, 100, 50], [150, 120, 10, 3]]);
const feed = (t: SlideTimeline, frames: Array<[Uint8Array, number]>) => frames.map(([f, at]) => t.push(f, at));

test('parseVtt keeps start and end times and strips tags', () => {
  const cues = parseVtt('WEBVTT\r\n\r\n1\r\n00:01.000 --> 00:02.500\r\n<i>Hello</i>\r\nthere\r\n\r\n01:00:03.500 --> 01:00:04.000 align:start\r\nBye\r\n');
  assert.deepEqual(cues, [{ start: 1, end: 2.5, text: 'Hello there' }, { start: 3603.5, end: 3604, text: 'Bye' }]);
});

test('diffRatio and isBlank', () => {
  assert.equal(diffRatio(A, A), 0);
  assert.equal(isBlank(new Uint8Array(100)), true);
  assert.equal(isBlank(A), false);
});

test('each change of picture starts a new segment at the time it appeared', () => {
  const t = new SlideTimeline();
  feed(t, [[A, 0], [A, 0.5], [A, 1], [B, 6], [B, 6.5]]);
  assert.deepEqual(t.segments, [{ image: 0, start: 0 }, { image: 1, start: 6 }]);
});

test('going back to an earlier slide makes a new segment that reuses its image', () => {
  const t = new SlideTimeline();
  const results = feed(t, [[A, 0], [A, 0.5], [B, 5], [B, 5.5], [A, 9], [A, 9.5]]);
  assert.deepEqual(t.segments, [{ image: 0, start: 0 }, { image: 1, start: 5 }, { image: 0, start: 9 }]);
  assert.equal(results.filter(Boolean).length, 2); // only two pictures to save
});

test('a transition that does not hold still is not a segment', () => {
  const t = new SlideTimeline();
  const mid = slide([[100, 70, 100, 50]]);
  feed(t, [[A, 0], [A, 0.5], [mid, 4], [B, 4.5], [B, 5]]);
  assert.deepEqual(t.segments.map((s) => s.start), [0, 4.5]);
});

test('a small label is a new segment, a passing cursor is not', () => {
  const t = new SlideTimeline();
  feed(t, [[A, 0], [A, 0.5]]);
  for (let i = 0; i < 6; i++) t.push(slide([[20, 40, 100, 50], [130 + i * 25, 150, 6, 6]]), 1 + i / 2);
  assert.equal(t.segments.length, 1);
  feed(t, [[LABEL, 9], [LABEL, 9.5]]);
  assert.deepEqual(t.segments.map((s) => s.start), [0, 9]);
});

test('a picture that keeps moving is still captured after 10 seconds', () => {
  const t = new SlideTimeline();
  feed(t, [[A, 0], [A, 0.5]]);
  for (let i = 0; i <= 22; i++) t.push(slide([[(i % 2) * 150 + 10, 40 + (i % 5) * 20, 120, 40]]), 1 + i / 2);
  assert.equal(t.segments.length, 2);
});

test('toSentences joins cue fragments and times the parts', () => {
  const s = toSentences([
    { start: 0, end: 4, text: 'There is a lot of work. There is' },
    { start: 4, end: 6, text: 'a team.' },
  ]);
  assert.deepEqual(s.map((x) => x.text), ['There is a lot of work.', 'There is a team.']);
  assert.equal(s[0].start, 0);
  assert.ok(s[1].start > 2 && s[1].start < 4);
  assert.equal(s[1].end, 6);
});

test('markdown shows times, whole sentences and each picture embedded once', () => {
  const md = buildSlidesMarkdown('C', 'L',
    [{ start: 0, end: 10, image: 0 }, { start: 10, end: 20, image: 1 }, { start: 20, end: 65, image: 0 }],
    [{ start: 1, end: 8, text: 'First.' }, { start: 9, end: 15, text: 'Second.' }, { start: 21, end: 25, text: 'Third.' }],
    ['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,BBB']);
  assert.match(md, /Slide 1 \(0:00 – 0:10\)\n\n!\[Slide 1\]\[image-1\]\n\nFirst\.\n/);
  assert.match(md, /Slide 2 \(0:10 – 0:20\)\n\n!\[Slide 2\]\[image-2\]\n\nSecond\.\n/);
  assert.match(md, /Slide 3 \(0:20 – 1:05\)\n\n!\[Slide 3\]\[image-1\]\n\nThird\.\n/);
  assert.equal(md.split('data:image/jpeg;base64,AAA').length, 2);
  assert.match(md, /\n\[image-1\]: data:image\/jpeg;base64,AAA\n\[image-2\]: data:image\/jpeg;base64,BBB\n$/);
});

test('markdown says so when there are no captions', () => {
  assert.match(buildSlidesMarkdown('C', 'L', [{ start: 0, end: 5, image: 0 }], [], ['data:x']), /No transcript available/);
});

test('pickMp4 takes the sharpest plain mp4', () => {
  assert.equal(pickMp4([{ type: 'application/x-mpegURL', file: 'a' }, { type: 'video/mp4', label: '360', file: 'l' }, { type: 'video/mp4', label: '720', file: 'h' }]), 'h');
  assert.equal(pickMp4([]), null);
});

test('sampleTimes looks twice a second and reaches the end', () => {
  assert.deepEqual(sampleTimes(1.6), [0, 0.5, 1, 1.5]);
  assert.deepEqual(sampleTimes(1.02), [0, 0.5, 0.97]);
});

test('a pause ends a sentence even without punctuation', () => {
  const s = toSentences([{ start: 1, end: 2, text: 'first words' }, { start: 8, end: 9, text: 'second words' }]);
  assert.deepEqual(s.map((x) => x.text), ['first words', 'second words']);
});

test('bestVariant picks the largest picture in an HLS master playlist', () => {
  const master = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=900,RESOLUTION=1280x720',
    '720.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000,CODECS="a,b",RESOLUTION=1920x1080',
    'https://cdn.test/hi/1080.m3u8?t=1',
    '#EXT-X-STREAM-INF:BANDWIDTH=300,RESOLUTION=640x360',
    '360.m3u8',
  ].join('\r\n');
  assert.equal(bestVariant(master, 'https://cdn.test/a/master.m3u8'), 'https://cdn.test/hi/1080.m3u8?t=1');
  assert.equal(bestVariant(master.replace('1920x1080', '320x180'), 'https://cdn.test/a/master.m3u8'), 'https://cdn.test/a/720.m3u8');
  assert.equal(bestVariant('#EXTM3U\n#EXTINF:4,\nseg.ts', 'https://cdn.test/a.m3u8'), null);
});

test('smallVariant picks the smallest picture that is at least 360 high', () => {
  const list = ['1920x1080', '426x240', '768x432', '640x360']
    .map((size) => `#EXT-X-STREAM-INF:RESOLUTION=${size}\n${size}.m3u8`).join('\n');
  assert.equal(smallVariant(list, 'https://cdn.test/a/m.m3u8'), 'https://cdn.test/a/640x360.m3u8');
  assert.equal(smallVariant('#EXT-X-STREAM-INF:RESOLUTION=426x240\nlow.m3u8', 'https://cdn.test/a/m.m3u8'), 'https://cdn.test/a/low.m3u8');
  assert.equal(smallVariant('#EXTM3U', 'https://cdn.test/a.m3u8'), null);
});

test('pickSmallMp4 takes the smallest mp4 of at least 360', () => {
  const mp4 = (label: string) => ({ type: 'video/mp4', label, file: label });
  assert.equal(pickSmallMp4([mp4('720'), mp4('144'), mp4('360'), { type: 'application/x-mpegURL', label: 'auto', file: 'a' }]), '360');
  assert.equal(pickSmallMp4([mp4('144'), mp4('240')]), null);
});

test('seekTimes stays clear of the very end, where some streams never answer', () => {
  // 1080p stream of a 404.12 s lecture: 404.07 hangs, 403.87 answers
  assert.ok(seekTimes(404.07, 404.12)[0] <= 404.12 - 0.25);
});

test('seekTimes tries slightly earlier frames if one never answers', () => {
  assert.deepEqual(seekTimes(10, 100), [10, 9, 7]);
  assert.deepEqual(seekTimes(0, 100), [0]);
});
