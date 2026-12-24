/**
 * Loads backup files back into the page's database. It runs on the Udemy page,
 * because the files are far too large to pass from the side panel.
 */
import { unpackLecture, type BackupMeta } from './backup';
import { loadCourse, saveLecture } from './progress-db';
import { courseHistory, removedCourses } from './history';

async function restore(files: File[], tell: (text: string) => void) {
  const courses = new Map<number, { meta: BackupMeta; videos: Set<number> }>();
  let restored = 0;
  let refused = 0;
  for (const [index, file] of files.entries()) {
    const done = Math.floor(((index + 1) / files.length) * 20);
    tell(`[${'#'.repeat(done)}${'-'.repeat(20 - done)}] ${index + 1} of ${files.length}`);
    try {
      const { meta, saved } = unpackLecture(new Uint8Array(await file.arrayBuffer()));
      await saveLecture(meta.courseId, meta.lectureId, { ...saved, backedUp: true });
      const course = courses.get(meta.courseId) ?? { meta, videos: new Set<number>() };
      if (meta.hasVideo) course.videos.add(meta.lectureId);
      courses.set(meta.courseId, course);
      restored++;
    } catch (err) {
      console.info('[Udemy Transcript Scrapper] Not restored:', file.name, err);
      refused++;
    }
  }
  // A course removed earlier and now restored must not be cleaned up
  await removedCourses.setValue((await removedCourses.getValue()).filter((id) => !courses.has(id)));
  for (const [courseId, { meta, videos }] of courses) {
    const complete = (await loadCourse(courseId)).filter(
      (l) => l.content !== undefined && (l.video || !videos.has(l.lectureId))
    ).length;
    await navigator.locks.request('uts-history', async () => {
      const all = await courseHistory.getValue();
      const before = all[courseId];
      await courseHistory.setValue({
        ...all,
        [courseId]: {
          courseId,
          title: meta.courseTitle.replace(/^Course:\s*/, ''),
          url: meta.url,
          done: Math.max(before?.done ?? 0, complete),
          total: before?.total || meta.total || complete,
          completed: before?.completed ?? false,
          elapsedMs: before?.elapsedMs,
          updatedAt: Date.now(),
        },
      });
    });
  }
  tell(
    `Restored ${restored} lectures. Press Continue under Saved courses.` +
      (refused ? ` ${refused} file(s) were not backup files.` : '')
  );
}

/** A small box on the page: a file chooser needs a click on the page itself. */
export function showRestore() {
  document.getElementById('uts-restore')?.remove();
  const box = document.createElement('div');
  box.id = 'uts-restore';
  box.style.cssText =
    'position:fixed;top:16px;left:16px;z-index:2147483647;background:#fff;color:#1c1d1f;' +
    'border:2px solid #a435f0;border-radius:8px;padding:16px;max-width:360px;font:14px sans-serif;';
  const text = document.createElement('p');
  text.textContent =
    'Open Downloads > Udemy Download > _Backup > your course, press Ctrl+A to pick every file, then Open.';
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = '.zip';
  const close = document.createElement('button');
  close.textContent = 'Close';
  close.style.cssText = 'display:block;margin-top:12px;';
  close.addEventListener('click', () => box.remove());
  input.addEventListener('change', () => {
    input.disabled = close.disabled = true;
    void restore([...(input.files ?? [])], (line) => (text.textContent = line)).finally(
      () => (close.disabled = false)
    );
  });
  box.append(text, input, close);
  document.body.append(box);
}
