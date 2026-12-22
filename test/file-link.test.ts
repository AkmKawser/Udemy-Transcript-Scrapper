import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileLink } from '../src/utils/file-link.ts';

test('fileLink survives spaces, brackets and # in names', () => {
  assert.equal(fileLink('04_proxy vs reverse proxy.pdf'), '[04_proxy vs reverse proxy.pdf](04_proxy%20vs%20reverse%20proxy.pdf)');
  assert.equal(fileLink('01_C# [v2] (final).zip'), '[01_C# \\[v2\\] (final).zip](01_C%23%20%5Bv2%5D%20%28final%29.zip)');
});

test('fileLink can point into a folder', () => {
  assert.equal(fileLink('a b.pdf', '01_Intro/02_Get it/a b.pdf'), '[a b.pdf](01_Intro/02_Get%20it/a%20b.pdf)');
});
