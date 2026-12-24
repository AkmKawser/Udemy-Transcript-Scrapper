interface Item {
  id: number;
  type: string;
  isCompleted?: boolean;
  asset?: { asset_type?: string };
}

export const isVideo = (item: Item) => item.asset?.asset_type?.toLowerCase() === 'video';

/** Lectures fully saved: the text, and for a video its slides too. */
export function countProgress(curriculum: Item[], videosRead: Set<number>) {
  const lectures = curriculum.filter((i) => i.type === 'lecture');
  const done = lectures.filter((l) => l.isCompleted && (!isVideo(l) || videosRead.has(l.id))).length;
  return { done, total: lectures.length };
}

/** One measure for the whole run: finished lectures plus the part-read videos. */
export function overallProgress(curriculum: Item[], finished: Set<number>, shares: Map<number, number>) {
  const { done, total } = countProgress(curriculum, finished);
  let partial = 0;
  for (const [id, share] of shares) if (!finished.has(id)) partial += share;
  const percent = total ? Math.min(100, Math.floor(((done + partial) / total) * 100)) : 0;
  return { done, total, percent };
}

/** What the panel shows while the course list loads: what was kept from earlier runs. */
export function savedProgress(entry?: { done: number; total: number; completed: boolean }) {
  if (!entry?.total || entry.completed) return {};
  return {
    totalLectures: entry.total,
    completedLectures: entry.done,
    percent: Math.floor((entry.done / entry.total) * 100),
  };
}

/** A listed course has its button under "Saved courses", so no second one on top. */
export const isListed = (entry?: { total: number }) => !!entry && entry.total > 0;
