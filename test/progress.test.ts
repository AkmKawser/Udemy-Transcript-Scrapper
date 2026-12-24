import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countProgress, overallProgress, savedProgress, isListed } from '../src/utils/progress.ts';

const lecture = (id: number, asset_type: string, isCompleted: boolean) =>
  ({ id, type: 'lecture' as const, isCompleted, asset: { asset_type } });

test('countProgress counts a video only once its slides are read', () => {
  const items = [
    { id: 1, type: 'chapter' as const },
    lecture(2, 'Video', true),
    lecture(3, 'Video', true),
    lecture(4, 'Article', true),
    lecture(5, 'Article', false),
  ];
  assert.deepEqual(countProgress(items, new Set([2])), { done: 2, total: 4 });
});

test('overallProgress measures all lectures, with videos partly read', () => {
  const items = [lecture(1, 'Video', true), lecture(2, 'Video', true), lecture(3, 'Article', true), lecture(4, 'Video', true)];
  // one video finished (its share must not count twice), one half read
  const shares = new Map([[1, 1], [2, 0.5]]);
  assert.deepEqual(overallProgress(items, new Set([1]), shares), { done: 2, total: 4, percent: 62 });
  assert.deepEqual(overallProgress([], new Set(), new Map()), { done: 0, total: 0, percent: 0 });
});

test('savedProgress shows what is kept while the course list loads', () => {
  assert.deepEqual(savedProgress({ done: 545, total: 712, completed: false }),
    { totalLectures: 712, completedLectures: 545, percent: 76 });
  // nothing kept, or a finished course downloaded again, starts at zero
  assert.deepEqual(savedProgress(undefined), {});
  assert.deepEqual(savedProgress({ done: 712, total: 712, completed: true }), {});
});

test('a course listed under Saved courses gets its only button there', () => {
  assert.equal(isListed({ total: 580 }), true);
  // never started, or stopped before the course list was read
  assert.equal(isListed(undefined), false);
  assert.equal(isListed({ total: 0 }), false);
});
