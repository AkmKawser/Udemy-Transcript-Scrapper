import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packLecture, unpackLecture, backupName } from '../src/utils/backup.ts';

const meta = { courseId: 7, lectureId: 42, title: 'TCP', courseTitle: 'CCNA', url: 'https://www.udemy.com/course/x/learn/lecture/42', total: 580, hasVideo: true };

test('a lecture comes back from its backup file exactly as it was saved', async () => {
  const saved = {
    courseId: 7,
    lectureId: 42,
    content: '# TCP\nহ্যান্ডশেক',
    resources: [
      { id: 1, title: 'Sheet', filename: 'sheet.pdf', assetType: 'File', data: new Uint8Array([1, 2, 3]) },
      { id: 2, title: 'Link', filename: '', assetType: 'ExternalLink', externalUrl: 'https://example.com' },
    ],
    video: { note: new Blob(['![slide](data:image/jpeg;base64,AAAA)']), blank: false },
  };
  const back = unpackLecture(new Uint8Array(await (await packLecture(meta, saved)).arrayBuffer()));
  assert.deepEqual(back.meta, meta);
  assert.equal(back.saved.content, saved.content);
  assert.deepEqual(back.saved.resources, saved.resources);
  assert.equal(await back.saved.video!.note!.text(), await saved.video.note.text());
  assert.equal(back.saved.video!.blank, false);
});

test('an article has no video, and a blank video has no note', async () => {
  const read = async (saved: any) => unpackLecture(new Uint8Array(await (await packLecture(meta, saved)).arrayBuffer())).saved;
  assert.equal((await read({ content: 'a' })).video, undefined);
  assert.deepEqual((await read({ content: 'a', video: { note: null, blank: true } })).video, { note: null, blank: true });
});

test('a zip that is not a backup is refused', () => {
  assert.throws(() => unpackLecture(new Uint8Array([1, 2, 3])));
});

test('backupName is readable and unique per lecture', () => {
  assert.equal(backupName('82. TCP 3 Way: Handshake?', 42), '82. TCP 3 Way Handshake [42].zip');
});
