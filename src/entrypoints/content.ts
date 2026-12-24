import { defineContentScript, browser } from '#imports';
import { getState, setState, emptyState } from '@/utils/storage';
import { MessagePayload, DownloadedResource, ProcessingState } from '@/utils/types';
import {
  getCourseId,
  fetchCurriculum,
  fetchLectureContent,
  fetchLectureResources,
} from '@/utils/udemy-api';
import { buildCourseFiles } from '@/utils/file-generator';
import { courseFolder, safePath, ROOT_FOLDER } from '@/utils/course-folder';
import { packLecture, backupName, BACKUP_FOLDER } from '@/utils/backup';
import { showRestore } from '@/utils/restore';
import { buildZipBlob, saveBlob } from '@/utils/zip-stream';
import { unlockMedia } from '@/utils/media-unlock';
import { captureLecture } from '@/utils/capture-controller';
import { elapsed, timeLeft, Timing } from '@/utils/timing';
import { countProgress, overallProgress, savedProgress, isVideo } from '@/utils/progress';
import { courseHistory, removedCourses } from '@/utils/history';
import { loadCourse, saveLecture, deleteCourse, loadLecture } from '@/utils/progress-db';

const CONCURRENCY = 5;
// Each video being read takes memory and bandwidth
// Shared by all courses downloading at once
const TURBO_VIDEOS = 4;

export default defineContentScript({
  matches: [
    '*://www.udemy.com/course/*/learn/lecture/*',
    '*://www.udemy.com/course/*/learn/*',
  ],
  async main() {
    console.log('Udemy Transcript Scrapper: Content Script Loaded');

    // Keep binary resource buffers in memory (avoids serializing large Uint8Arrays into chrome.storage.local)
    const lectureResourcesMap = new Map<number, DownloadedResource[]>();
    const slideNotes = new Map<number, Blob>();
    let turbo = true;
    let timing: Timing & { expectedEnd?: number } = {};

    // Videos already read, so continuing does not read them again
    const readVideos = new Set<number>();
    // This run: videos that could not be read, and how far each one has got
    const failedVideos = new Set<number>();
    const videoShares = new Map<number, number>();
    let courseUrl = '';
    let myCourseId: number | null = null; // the course this tab downloads
    let writing = Promise.resolve();

    /** Keeps the course's place in the "Saved courses" list. */
    const remember = (state: ProcessingState, elapsedMs: number) => {
      const courseId = state.courseId;
      if (!courseId || state.status === 'idle') return Promise.resolve();
      const { done, total } = countProgress(state.curriculum, readVideos);
      // The list is shared by every course tab, so one writes at a time
      writing = writing.then(async () => { await navigator.locks.request('uts-history', async () => {
        const all = await courseHistory.getValue();
        const before = all[courseId];
        // With pictures still missing, the course stays open to be continued
        const completed = state.status === 'completed' && !state.incomplete;
        await courseHistory.setValue({
          ...all,
          [courseId]: {
            courseId,
            title: state.courseTitle.replace(/^Course:\s*/, ''),
            url: courseUrl || before?.url || location.href,
            // Until the curriculum is loaded, keep what was known
            done: completed ? total : total ? done : (before?.done ?? 0),
            total: total || (before?.total ?? 0),
            completed,
            elapsedMs,
            updatedAt: Date.now(),
          },
        });
      }); });
      return writing;
    };

    /**
     * Starts a download into a folder and waits until Chrome has it on disk.
     * 'blocked': it never started, e.g. multiple downloads are not allowed.
     */
    const saveFile = async (blob: Blob, name: string, folder: string, patience: number, backup = false) => {
      const moved = await browser.runtime.sendMessage({ action: 'NAME_ZIP', name, folder, overwrite: backup });
      // Without a folder (Firefox), hundreds of backups would flood Downloads
      if (backup && !moved?.ok) return 'unknown';
      const release = saveBlob(blob, name);
      const since = Date.now();
      while (true) {
        const { state } = await browser.runtime.sendMessage({ action: 'ZIP_STATE', name, forget: backup });
        if (state === 'complete') {
          release();
          return 'saved';
        }
        if (state === 'unknown') return 'unknown';
        if (state === 'interrupted') return 'failed';
        if (state === 'waiting' && Date.now() - since >= patience) return 'blocked';
      }
    };

    // One backup file is written at a time, alongside the download
    let backups = Promise.resolve();
    let backupProblem = '';
    const queueBackup = (courseId: number, item: { id: number; title: string; asset?: any }) => {
      const courseTitle = document.title.split('|')[0].trim();
      const url = courseUrl;
      backups = backups.then(async () => {
        if (backupProblem || orphaned()) return;
        const kept = await loadLecture(courseId, item.id);
        const hasVideo = isVideo({ ...item, type: 'lecture' });
        if (!kept || kept.backedUp || kept.content === undefined || (hasVideo && !kept.video)) return;
        const total = (await courseHistory.getValue())[courseId]?.total ?? 0;
        const zip = await packLecture(
          { courseId, lectureId: item.id, title: item.title, courseTitle, url, total, hasVideo },
          kept
        );
        const folder = `${ROOT_FOLDER}/${BACKUP_FOLDER}/${courseFolder(courseTitle)}`;
        const result = await saveFile(zip, backupName(item.title, item.id), folder, 60_000, true);
        if (result === 'saved') await saveLecture(courseId, item.id, { backedUp: true });
        else if (result === 'blocked') {
          backupProblem = 'Backup is not being saved: allow multiple downloads for udemy.com, then press Continue.';
        }
      }).catch((err) => console.info('[Udemy Transcript Scrapper] Backup failed:', item.title, err));
    };

    /**
     * After the extension is reloaded or updated, this copy of the script stays in
     * the page but can no longer reach the extension. It stops instead of failing;
     * finished lectures are already kept in the page's database.
     */
    const orphaned = () => {
      if (browser.runtime?.id) return false;
      isPaused = true;
      queued = false;
      halt();
      return true;
    };

    /** Saves the state with the clock, which only runs while downloading. */
    const save = async (next: ProcessingState) => {
      if (orphaned()) return;
      try {
        await write(next);
      } catch (err) {
        if (!orphaned()) throw err; // reloaded in the middle of saving
      }
    };
    const write = async (next: ProcessingState) => {
      const now = Date.now();
      if (next.status === 'running') {
        timing.runStartedAt ??= now;
      } else {
        timing = { elapsedMs: elapsed(timing, now) };
      }
      await remember(next, elapsed(timing, now));
      // Every save shows the same measure, whichever phase made it
      let shown = {};
      if (!next.curriculum.length && next.courseId && (next.status === 'running' || next.status === 'paused')) {
        shown = savedProgress((await courseHistory.getValue())[next.courseId]);
      }
      if (next.curriculum.length) {
        const all = overallProgress(
          next.curriculum,
          new Set([...readVideos, ...failedVideos]),
          // part-read videos start again after a pause
          next.status === 'running' && !queued ? videoShares : new Map()
        );
        const complete = next.status === 'completed';
        shown = {
          totalLectures: all.total,
          completedLectures: complete ? all.total : all.done,
          percent: complete ? 100 : all.percent,
        };
      }
      await setState({
        ...next,
        warning: backupProblem || undefined,
        percent: undefined,
        ...shown,
        elapsedMs: timing.elapsedMs,
        runStartedAt: timing.runStartedAt,
        expectedEnd: timing.expectedEnd,
      });
    };
    let isPaused = false;
    let isRunning = false;
    let isStopped = false; // stopping also sets isPaused, which ends the loops
    let isZipping = false; // too late to stop: the zip is being written
    let isOffline = false;
    // Pause and Stop must not wait for work already under way: a request may never answer
    let runId = 0;
    let halt = () => {};
    let hasRun = false; // false again after a refresh

    /** Without a connection, lectures would be saved as empty or skipped. */
    const connectionLost = () => {
      if (navigator.onLine) return false;
      isOffline = isPaused = true;
      halt();
      return true;
    };
    const pausedBecause = () =>
      isOffline ? 'Internet connection lost. Press Resume when it is back.' : 'Paused by user.';

    // --- Orchestration Logic ---

    /** Returns to the start. What was downloaded is kept for later. */
    const reset = async () => {
      lectureResourcesMap.clear();
      slideNotes.clear();
      readVideos.clear();
      timing = {};
      if (!myCourseId || orphaned()) return;
      await save({
        ...emptyState(myCourseId),
        courseTitle: (await getState(myCourseId)).courseTitle,
        currentTask: 'Stopped. Progress is kept in Saved courses.',
        lastUpdated: Date.now(),
      });
    };

    const processDownload = async () => {
      if (isRunning) return;
      isRunning = true;
      isPaused = false;
      isStopped = false;
      isOffline = false;
      courseUrl = location.href;
      const myRun = ++runId;
      backupProblem = '';
      // True for this run's leftovers too, once another run has started
      const stopped = () => isPaused || myRun !== runId;
      const halted = new Promise<void>((resolve) => (halt = resolve));
      hasRun = true;

      try {
        const currentCourseId = getCourseId();
        // Ask Chrome not to clear the saved lectures when space runs low
        void navigator.storage.persist?.().catch(() => false);
        myCourseId = currentCourseId;
        let state = emptyState(currentCourseId);

        // --- Initialization Phase: what was saved before is not fetched again ---
        lectureResourcesMap.clear();
        slideNotes.clear();
        readVideos.clear();
        failedVideos.clear();
        videoShares.clear();
        const entry = (await courseHistory.getValue())[currentCourseId];
        timing = { elapsedMs: entry && !entry.completed ? entry.elapsedMs : 0 };
        state = {
          ...state,
          status: 'running',
          courseId: currentCourseId,
          courseTitle: document.title.split('|')[0].trim(),
          totalLectures: 0,
          completedLectures: 0,
          currentTask: 'Fetching Curriculum...',
          logs: [],
          curriculum: [],
          lastUpdated: Date.now(),
        };
        await save(state);

        const fetched = await Promise.race([
          fetchCurriculum(currentCourseId),
          halted.then(() => null),
        ]);
        if (!fetched) return;
        const saved = new Map(
          (await loadCourse(currentCourseId)).map((l) => [l.lectureId, l])
        );
        const skippedBlank = new Set<number>();
        for (const item of fetched) {
          const kept = saved.get(item.id);
          if (!kept) continue;
          if (kept.content !== undefined) {
            item.isCompleted = true;
            item.markdownContent = kept.content;
            if (kept.resources?.length) lectureResourcesMap.set(item.id, kept.resources);
          }
          if (kept.video) {
            readVideos.add(item.id);
            if (kept.video.note) slideNotes.set(item.id, kept.video.note);
            if (kept.video.blank) skippedBlank.add(item.id);
          }
        }
        const totals = countProgress(fetched, readVideos);
        state = {
          ...state,
          totalLectures: totals.total,
          completedLectures: fetched.filter((i) => i.type === 'lecture' && i.isCompleted).length,
          currentTask: saved.size
            ? `Continuing: ${totals.done} of ${totals.total} lectures already saved.`
            : 'Starting download...',
          logs: ['Curriculum loaded'],
          curriculum: fetched,
          lastUpdated: Date.now(),
        };
        await save(state);

        const courseId = state.courseId;
        if (!courseId) {
          throw new Error('Course ID not available. Cannot proceed with download.');
        }

        for (const item of state.curriculum) {
          if (item.type === 'lecture' && saved.has(item.id)) queueBackup(courseId, item);
        }

        const curriculum = [...state.curriculum];
        let completedLectures = curriculum.filter(
          (i) => i.type === 'lecture' && i.isCompleted
        ).length;
        const logs = [...state.logs];

        // Collect all lecture indices
        const lectureIndices: number[] = [];
        for (let i = 0; i < curriculum.length; i++) {
          if (curriculum[i].type === 'lecture') {
            lectureIndices.push(i);
          }
        }

        let cursor = 0;

        // Worker function for concurrent lecture processing
        const runWorker = async () => {
          while (!stopped()) {
            const pos = cursor++;
            if (pos >= lectureIndices.length) break;

            const i = lectureIndices[pos];
            const item = curriculum[i];

            if (item.isCompleted) continue;

            try {
              const hadPreloadedResources =
                (item.supplementary_assets?.length ?? 0) > 0 ||
                ['file', 'e-book', 'ebook', 'presentation', 'sourcecode', 'audio'].includes(
                  (item.asset?.asset_type || '').toLowerCase()
                );

              let content: string | null = null;
              let resources: DownloadedResource[] = [];

              if (hadPreloadedResources) {
                [content, resources] = await Promise.all([
                  fetchLectureContent(courseId, item.id, item),
                  fetchLectureResources(courseId, item.id, item),
                ]);
              } else {
                content = await fetchLectureContent(courseId, item.id, item);
                if ((item.supplementary_assets?.length ?? 0) > 0) {
                  resources = await fetchLectureResources(courseId, item.id, item);
                }
              }

              if (stopped() || connectionLost()) break;

              if (resources.length > 0) {
                lectureResourcesMap.set(item.id, resources);
              }

              curriculum[i].isCompleted = true;
              if (content) {
                curriculum[i].markdownContent = content;
              } else if (resources.length > 0) {
                curriculum[i].markdownContent =
                  '> [No Spoken Transcript — See Attached Resources Below]';
              } else {
                curriculum[i].markdownContent =
                  '> [No Content or Transcript Available]';
              }

              // Nothing fetched may be a passing failure, so it is tried again next time
              if (content || resources.length > 0) {
                await saveLecture(courseId, item.id, {
                  content: curriculum[i].markdownContent,
                  resources,
                });
                queueBackup(courseId, item);
              }
              completedLectures++;

              if (!stopped()) {
                await save({
                  ...state,
                  status: 'running',
                  curriculum,
                  completedLectures,
                  currentTask: `Processed: ${item.title}`,
                  logs,
                  lastUpdated: Date.now(),
                });
              }
            } catch (err) {
              console.error(err);
              logs.push(`Error on ${item.title}: ${err}`);
            }
          }
        };

        // Run workers concurrently
        const workers = Array.from(
          { length: Math.min(CONCURRENCY, lectureIndices.length || 1) },
          () => runWorker()
        );
        await Promise.race([Promise.all(workers), halted]);

        if (isPaused) {
          if (!queued) {
            await save({
              ...state,
              status: 'paused',
              curriculum,
              completedLectures,
              currentTask: pausedBecause(),
              logs,
              lastUpdated: Date.now(),
            });
          }
          return;
        }

        // --- Slides: after the transcripts, several videos at once in turbo mode ---
        const videos = curriculum.filter((i) => i.type === 'lecture' && isVideo(i));
        const skipped: string[] = []; // by position, so the list follows the course
        let videosDone = 0;
        let nextVideo = 0;
        // videoShares also gives the estimate of the time left
        const toRead = videos.filter((v) => !readVideos.has(v.id)).length;
        const slidesStarted = Date.now();

        const report = async (note: string) => {
          if (stopped()) return;
          const work = [...videoShares.values()].reduce((sum, share) => sum + share, 0);
          const left = timeLeft(Date.now() - slidesStarted, work, toRead);
          timing.expectedEnd = left === undefined ? undefined : Date.now() + left;
          await save({
            ...state,
            status: 'running',
            curriculum,
            currentTask: `Slides: ${videosDone}/${videos.length} videos done. ${note}`,
            logs,
            lastUpdated: Date.now(),
          });
        };

        // Videos that failed for a reason that may pass
        const missing = new Set<any>();

        // A slot is one of the videos the computer reads at a time, whichever course
        const readVideo = async (item: (typeof videos)[number], pos: number, slot: number) => {
          let lastPercent = -10;
          const progress = (percent: number) => {
            if (stopped()) return;
            videoShares.set(item.id, percent / 100);
            if (percent - lastPercent < 10) return;
            lastPercent = percent;
            void report(`${item.title} (${percent}%)`);
          };
          try {
            const result = await navigator.locks.request(`uts-video-${slot}`, async () => {
              if (stopped()) return null;
              // A pause frees the slot even if this video never answers
              return Promise.race([
                captureLecture(
                  courseId,
                  state.courseTitle.replace(/^Course:\s*/, ''),
                  item.id,
                  progress,
                  stopped,
                  (step) => void report(`${item.title}: ${step}`)
                ),
                halted.then(() => null),
              ]);
            });
            if (!result || stopped()) return;
            await saveLecture(courseId, item.id, {
              video: { note: result.note, blank: !result.count },
            });
            queueBackup(courseId, item);
            readVideos.add(item.id);
            failedVideos.delete(item.id);
            missing.delete(item);
            if (result.note) slideNotes.set(item.id, result.note);
            skipped[pos] = result.count ? '' : `${item.title}: the picture was blank.`;
          } catch (err: any) {
            if (stopped() || connectionLost()) return;
            console.info('[Udemy Transcript Scrapper] Slides skipped:', item.title, err);
            skipped[pos] = `${item.title}: ${err.message}`;
            failedVideos.add(item.id);
            if (!String(err.message).includes('copy protected')) missing.add(item);
          }
        };

        const slideWorker = async (_: unknown, slot: number) => {
          while (!stopped()) {
            const pos = nextVideo++;
            if (pos >= videos.length) break;
            const item = videos[pos];
            // Kept from an earlier run
            if (skippedBlank.has(item.id)) skipped[pos] = `${item.title}: the picture was blank.`;
            if (!readVideos.has(item.id)) await readVideo(item, pos, slot);
            if (stopped()) break;
            if (videoShares.has(item.id)) videoShares.set(item.id, 1);
            videosDone++;
            await report(item.title);
          }
        };

        const slideWorkers = Array.from({ length: turbo ? TURBO_VIDEOS : 1 }, slideWorker);
        await Promise.race([Promise.all(slideWorkers), halted]);

        // Once more, one at a time, so they do not compete with each other
        for (const item of [...missing]) {
          if (stopped()) break;
          await report(`Trying again: ${item.title}`);
          await Promise.race([readVideo(item, videos.indexOf(item), 0), halted]);
        }
        const skippedSlides = skipped.filter(Boolean);

        if (isPaused) {
          if (!queued) {
            await save({
              ...state,
              status: 'paused',
              curriculum,
              currentTask: pausedBecause(),
              logs,
              lastUpdated: Date.now(),
            });
          }
          return;
        }

        // --- Finalization ---
        await save({
          ...state,
          status: 'running',
          curriculum,
          completedLectures,
          currentTask: 'Finishing the backup, then zipping the course...',
          logs,
          lastUpdated: Date.now(),
        });

        await Promise.race([backups, halted]);
        if (stopped()) return;

        isZipping = true;
        const zipName = `${courseFolder(state.courseTitle)}.zip`;
        const files = buildCourseFiles(
          curriculum,
          state.courseTitle,
          lectureResourcesMap,
          slideNotes,
          skippedSlides
        );
        const zip = await buildZipBlob(
          files.map((file) => ({ path: safePath(file.path), data: file.data }))
        );
        // A course is only "downloaded" once Chrome has the whole zip on disk
        const result = await saveFile(zip, zipName, ROOT_FOLDER, 30 * 60_000);
        if (result === 'failed' || result === 'blocked') {
          throw new Error('Saving the zip failed. Your progress is kept; press Continue.');
        }
        const savedAt = result === 'saved' ? `Downloads/${ROOT_FOLDER}/${zipName}` : `Downloads/${zipName}`;

        // Mark as completed
        await save({
          ...state,
          status: 'completed',
          incomplete: missing.size,
          curriculum,
          completedLectures,
          currentTask: missing.size
            ? `Saved as ${savedAt}, but ${missing.size} video(s) have no pictures. Press Continue to try only those; a new zip is made.`
            : skippedSlides.length
              ? `Saved as ${savedAt}. ${skippedSlides.length} video(s) without slides, see _skipped.md`
              : `Saved as ${savedAt}, slides included.`,
          logs,
          lastUpdated: Date.now(),
        });
        // Saved lectures are kept until the course is removed in the panel, so a
        // lost or damaged zip can be made again without downloading
      } catch (e: any) {
        if (isStopped) return; // the finally below resets
        if (!myCourseId || orphaned()) return;
        console.error(e);
        await save({
          ...(await getState(myCourseId)),
          status: 'error',
          currentTask: `Error: ${e.message}`,
        });
      } finally {
        if (isStopped) await reset();
        isZipping = false;
        isRunning = false;
      }
    };

    let run = Promise.resolve();
    let queued = false;
    const start = () => {
      if (queued || (isRunning && !isPaused)) return;
      queued = true;
      // Show at once that the click worked, while the paused run winds down
      if (isRunning && myCourseId) {
        void getState(myCourseId)
          .then((s) => {
            if (queued) return save({ ...s, status: 'running', currentTask: 'Resuming...' });
          });
      }
      run = run
        .then(() => {
          if (!queued) return; // paused or stopped again meanwhile
          queued = false;
          return processDownload();
        })
        .catch((err) => console.error(err));
    };
    // Only courses the user removed are deleted. An empty list (say, after a
    // reinstall) must never wipe what was saved.
    const cleanup = async () => {
      const listed = await courseHistory.getValue();
      const removed = await removedCourses.getValue();
      for (const id of removed) if (!listed[id]) await deleteCourse(id);
      if (removed.length) await removedCourses.setValue([]);
    };
    void cleanup();

    // Ready this tab while it is on screen, for when it is in the background
    const ready = () => void (document.hidden || unlockMedia());
    ready();
    document.addEventListener('visibilitychange', ready);

    // --- Message Listeners ---
    browser.runtime.onMessage.addListener(
      (message: MessagePayload, _sender, sendResponse) => {
        if (message.action === 'GET_COURSE_INFO') {
          try {
            const courseId = getCourseId();
            const courseTitle = document.title.split('|')[0].trim();
            sendResponse({ courseId, courseTitle });
          } catch (err: any) {
            sendResponse({ error: err.message });
          }
          return false;
        } else if (message.action === 'IS_RUNNING') {
          sendResponse({ running: isRunning, courseId: myCourseId });
          return false;
        } else if (message.action === 'HAS_PAUSED') {
          // Which course this tab could resume right now
          sendResponse({ courseId: hasRun ? myCourseId : null });
          return false;
        } else if (message.action === 'START') {
          turbo = message.turbo !== false;
          start();
          unlockMedia().then((canRead) => sendResponse({ ok: true, canRead }));
          return true;
        } else if (message.action === 'RESUME') {
          turbo = message.turbo !== false;
          start();
          unlockMedia().then((canRead) => sendResponse({ ok: true, canRead }));
          return true;
        } else if (message.action === 'SHOW_RESTORE') {
          showRestore();
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'UNLOCK') {
          unlockMedia().then((canRead) => sendResponse({ canRead }));
          return true;
        } else if (message.action === 'CLEANUP') {
          void cleanup();
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'STOP') {
          if (message.courseId !== myCourseId) return false; // another course's tab
          if (isZipping) {
            sendResponse({ ok: false });
            return false;
          }
          isStopped = true;
          queued = false;
          isPaused = true;
          if (isRunning) {
            halt();
            sendResponse({ ok: true });
            return false;
          }
          // Paused, or left over from a closed page
          reset().then(() => sendResponse({ ok: true }));
          return true;
        } else if (message.action === 'PAUSE') {
          // Only the tab downloading that course may answer for it
          if (!isRunning || !myCourseId || message.courseId !== myCourseId) return false;
          isPaused = true;
          queued = false;
          halt();
          getState(myCourseId)
            .then((s) => save({ ...s, status: 'paused', currentTask: 'Paused by user.' }))
            .then(() => sendResponse({ ok: true }));
          return true;
        }
        return false;
      }
    );
  },
});
