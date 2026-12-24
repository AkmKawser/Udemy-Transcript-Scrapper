/**
 * Reads a long Udemy list page by page. Asking for a big course in one request
 * takes Udemy so long that it answers 503.
 * @param url - The list address, already holding its page_size
 * @param pause - How long to wait before the first retry; it grows each time
 * @throws {Error} If a page is refused, or Udemy stays busy
 */
export async function fetchPaged<T>(
  url: string,
  get: (url: string) => Promise<Response> = (u) => fetch(u, { signal: AbortSignal.timeout(60_000) }),
  pause = 3000
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const data = await readPage(`${url}&page=${page}`, get, pause);
    all.push(...((data.results || []) as T[]));
    if (!data.next) return all;
  }
}

async function readPage(url: string, get: (url: string) => Promise<Response>, pause: number) {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let worthRetrying = true;
    try {
      const response = await get(url);
      if (response.ok) return await response.json();
      problem = String(response.status);
      worthRetrying = response.status === 429 || response.status >= 500;
    } catch (err: any) {
      problem = err?.name === 'TimeoutError' ? 'no answer' : err?.message || 'network error';
    }
    if (!worthRetrying || attempt === 4) throw new Error(`Curriculum API Error: ${problem}`);
    await new Promise((resolve) => setTimeout(resolve, pause * attempt));
  }
}
