import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8, strToU8 } from 'fflate';
import { buildZipBlob } from '../src/utils/zip-stream.ts';

test('buildZipBlob keeps folders, text and binary files from bytes or Blobs', async () => {
  const image = new Uint8Array([255, 216, 1, 2, 3]);
  const blob = await buildZipBlob([
    { path: '01_Intro/a.md', data: strToU8('hello '.repeat(100)) },
    { path: 'slides/01_Intro/01_A/images/slide_001.jpg', data: new Blob([image]), store: true },
    { path: 'slides/বাংলা.md', data: strToU8('x') },
  ]);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(strFromU8(files['01_Intro/a.md']), 'hello '.repeat(100));
  assert.deepEqual(files['slides/01_Intro/01_A/images/slide_001.jpg'], image);
  assert.equal(strFromU8(files['slides/বাংলা.md']), 'x');
});
