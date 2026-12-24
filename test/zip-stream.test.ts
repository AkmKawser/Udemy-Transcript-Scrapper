import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8, strToU8 } from 'fflate';
import { buildZipBlob } from '../src/utils/zip-stream.ts';

test('buildZipBlob keeps folders, text and binary files from bytes or Blobs', async () => {
  const image = new Uint8Array([255, 216, 1, 2, 3]);
  const blob = await buildZipBlob([
    { path: '01_Intro/a.md', data: strToU8('hello '.repeat(100)) },
    { path: 'slides/01_Intro/01_A/images/slide_001.jpg', data: new Blob([image]) },
    { path: 'slides/বাংলা.md', data: strToU8('x') },
  ]);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(strFromU8(files['01_Intro/a.md']), 'hello '.repeat(100));
  assert.deepEqual(files['slides/01_Intro/01_A/images/slide_001.jpg'], image);
  assert.equal(strFromU8(files['slides/বাংলা.md']), 'x');
});

test('buildZipBlob writes the CRC that unzip tools check', async () => {
  const blob = await buildZipBlob([{ path: 'a.txt', data: strToU8('123456789') }]);
  const bytes = new DataView(await blob.arrayBuffer());
  assert.equal(bytes.getUint32(14, true), 0xcbf43926); // the standard CRC-32 check value
});

test('buildZipBlob reports how much of the zip is done', async () => {
  const seen: number[] = [];
  await buildZipBlob(
    [{ path: 'a', data: new Uint8Array(300) }, { path: 'b', data: new Uint8Array(100) }],
    (percent) => seen.push(percent)
  );
  assert.deepEqual(seen, [75, 100]);
});
