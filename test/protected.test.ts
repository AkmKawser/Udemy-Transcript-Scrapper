import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isProtectedError, protectedNotice, PROTECTED_MESSAGE } from '../src/utils/protected.ts';

test('a copy protected video is told apart from other failures', () => {
  assert.equal(isProtectedError(new Error(PROTECTED_MESSAGE)), true);
  assert.equal(isProtectedError(new Error('The video took too long to load.')), false);
});

test('protectedNotice says nothing until a video is protected', () => {
  assert.equal(protectedNotice(undefined), '');
  assert.equal(protectedNotice(0), '');
  assert.equal(
    protectedNotice(21),
    'This course is copy protected: pictures cannot be taken from 21 video(s). Transcripts and resources are still saved.'
  );
});
