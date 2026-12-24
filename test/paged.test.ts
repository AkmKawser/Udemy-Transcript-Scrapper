import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchPaged } from '../src/utils/paged.ts';

/** A pretend Udemy: `statuses` answers the first requests, then pages of items. */
function server(total: number, size: number, statuses: number[] = []) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const status = statuses.shift() ?? 200;
    const page = Number(new URL(url).searchParams.get('page'));
    const from = (page - 1) * size;
    const results = Array.from({ length: Math.max(0, Math.min(size, total - from)) }, (_, i) => from + i);
    return new Response(JSON.stringify({ results, next: from + size < total ? 'more' : null }), { status });
  };
  return { get, asked };
}

test('collects every page in order', async () => {
  const { get, asked } = server(712, 100);
  const all = await fetchPaged<number>('https://u.test/items?page_size=100', get, 0);
  assert.equal(all.length, 712);
  assert.deepEqual([all[0], all[100], all[711]], [0, 100, 711]);
  assert.equal(asked.length, 8);
});

test('asks again when the server is busy', async () => {
  const { get, asked } = server(5, 100, [503, 429]);
  assert.equal((await fetchPaged('https://u.test/items?page_size=100', get, 0)).length, 5);
  assert.equal(asked.length, 3);
});

test('gives up after four tries and names the status', async () => {
  const { get, asked } = server(5, 100, [503, 503, 503, 503]);
  await assert.rejects(fetchPaged('https://u.test/items?page_size=100', get, 0), /503/);
  assert.equal(asked.length, 4);
});

test('does not retry a refusal', async () => {
  const { get, asked } = server(5, 100, [403]);
  await assert.rejects(fetchPaged('https://u.test/items?page_size=100', get, 0), /403/);
  assert.equal(asked.length, 1);
});
