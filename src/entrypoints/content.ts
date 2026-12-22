import { defineContentScript, browser } from '#imports';
import { downloadState } from '@/utils/storage';
import { MessagePayload, DownloadedResource, ProcessingState } from '@/utils/types';
import {
  getCourseId,
  fetchCurriculum,
  fetchLectureContent,
  fetchLectureResources,
} from '@/utils/udemy-api';
import { buildCourseFiles } from '@/utils/file-generator';
import { saveToFolder, courseFolder, ROOT_FOLDER } from '@/utils/course-folder';
import { captureLecture } from '@/utils/capture-controller';
import { elapsed, timeLeft, Timing } from '@/utils/timing';
import { countProgress, overallProgress, isVideo } from '@/utils/progress';
import { courseHistory } from '@/utils/history';
import { loadCourse, saveLecture, deleteCourse, deleteCoursesExcept } from '@/utils/progress-db';

const CONCURRENCY = 5;
// Each video being read takes memory and bandwidth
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
    let isReplaced = false; // another download took over the panel
    let writing = Promise.resolve();

    /** Keeps the course's place in the "Saved courses" list. */
    const remember = (state: ProcessingState, elapsedMs: number) => {
      const courseId = state.courseId;
      if (!courseId || state.status === 'idle') return Promise.resolve();
      const { done, total } = countProgress(state.curriculum, readVideos);
      writing = writing.then(async () => {
        const all = await courseHistory.getValue();
        const before = all[courseId];
        const completed = state.status === 'completed';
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
      });
      return writing;
    };

    /** Saves the state with the clock, which only runs while downloading. */
    const save = async (next: ProcessingState) => {
      const now = Date.now();
      if (next.status === 'running') {
        timing.runStartedAt ??= now;
      } else {
        timing = { elapsedMs: elapsed(timing, now) };
      }
      await remember(next, elapsed(timing, now));
      if (isReplaced) return;
      // Every save shows the same measure, whichever phase made it
      let shown = {};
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
      await downloadState.setValue({
        ...next,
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
    let isZipping = false; // too late to stop: the last files are being written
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

    /** Writes one finished lecture's files, so they are there before the course is done. */
    const writeLecture = async (
      curriculum: ProcessingState['curriculum'],
      courseTitle: string,
      lectureId: number
    ) => {
      const files = buildCourseFiles(curriculum, courseTitle, lectureResourcesMap, slideNotes);
      for (const file of files.filter((f) => f.lectureId === lectureId)) {
        try {
          await saveToFolder(courseFolder(courseTitle), file.path, file.data);
        } catch (err) {
          // Everything is written again when the course completes
          console.info('[Udemy Transcript Scrapper] File not written yet:', err);
        }
      }
    };

    // --- Orchestration Logic ---

    /** Returns to the start. What was downloaded is kept for later. */
    const reset = async () => {
      lectureResourcesMap.clear();
      slideNotes.clear();
      readVideos.clear();
      timing = {};
      await save({
        ...(await downloadState.getValue()),
        status: 'idle',
        courseId: null,
        totalLectures: 0,
        completedLectures: 0,
        currentTask: 'Stopped. Progress is kept in Saved courses.',
        logs: [],
        curriculum: [],
        lastUpdated: Date.now(),
      });
    };

    const processDownload = async () => {
      if (isRunning) return;
      isRunning = true;
      isPaused = false;
      isStopped = false;
      isReplaced = false;
      isOffline = false;
      courseUrl = location.href;
      const myRun = ++runId;
      // True for this run's leftovers too, once another run has started
      const stopped = () => isPaused || myRun !== runId;
      const halted = new Promise<void>((resolve) => (halt = resolve));
      hasRun = true;

      try {
        let state = await downloadState.getValue();
        const currentCourseId = getCourseId();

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
              }
              completedLectures++;
              await writeLecture(curriculum, state.courseTitle, item.id);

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

        const slideWorker = async () => {
          while (!stopped()) {
            const pos = nextVideo++;
            if (pos >= videos.length) break;
            const item = videos[pos];
            // Kept from an earlier run
            if (skippedBlank.has(item.id)) skipped[pos] = `${item.title}: the picture was blank.`;
            if (!readVideos.has(item.id)) {
              let lastPercent = -10;
              const progress = (percent: number) => {
                if (stopped()) return;
                videoShares.set(item.id, percent / 100);
                if (percent - lastPercent < 10) return;
                lastPercent = percent;
                void report(`${item.title} (${percent}%)`);
              };
              try {
                progress(0);
                const result = await captureLecture(
                  courseId,
                  state.courseTitle.replace(/^Course:\s*/, ''),
                  item.id,
                  progress,
                  stopped
                );
                if (stopped()) break;
                await saveLecture(courseId, item.id, {
                  video: { note: result.note, blank: !result.count },
                });
                readVideos.add(item.id);
                if (result.note) {
                  slideNotes.set(item.id, result.note);
                  await writeLecture(curriculum, state.courseTitle, item.id);
                }
                if (!result.count) skipped[pos] = `${item.title}: the picture was blank.`;
              } catch (err: any) {
                if (stopped() || connectionLost()) break;
                console.info('[Udemy Transcript Scrapper] Slides skipped:', item.title, err);
                skipped[pos] = `${item.title}: ${err.message}`;
                failedVideos.add(item.id);
              }
            }
            if (videoShares.has(item.id)) videoShares.set(item.id, 1);
            videosDone++;
            await report(item.title);
          }
        };

        const slideWorkers = Array.from({ length: turbo ? TURBO_VIDEOS : 1 }, slideWorker);
        await Promise.race([Promise.all(slideWorkers), halted]);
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
          currentTask: 'Writing the course files...',
          logs,
          lastUpdated: Date.now(),
        });

        isZipping = true;
        const folder = courseFolder(state.courseTitle);
        for (const file of buildCourseFiles(
          curriculum,
          state.courseTitle,
          lectureResourcesMap,
          slideNotes,
          skippedSlides
        )) {
          await saveToFolder(folder, file.path, file.data);
        }

        // Mark as completed
        await save({
          ...state,
          status: 'completed',
          curriculum,
          completedLectures,
          currentTask: skippedSlides.length
            ? `Saved in Downloads/${ROOT_FOLDER}/${folder}. ${skippedSlides.length} video(s) without slides, see _skipped.md`
            : `Saved in Downloads/${ROOT_FOLDER}/${folder}, slides included.`,
          logs,
          lastUpdated: Date.now(),
        });
        await deleteCourse(courseId); // the zip has it now
      } catch (e: any) {
        if (isStopped) return; // the finally below resets
        console.error(e);
        const latest = await downloadState.getValue();
        await save({
          ...latest,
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
      if (isRunning) {
        void downloadState
          .getValue()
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
    // Courses removed from the list while no Udemy tab could delete their data
    const cleanup = () =>
      courseHistory
        .getValue()
        .then((all) => deleteCoursesExcept(new Set(Object.values(all).map((c) => c.courseId))));
    void cleanup();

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
          sendResponse({ running: isRunning });
          return false;
        } else if (message.action === 'HAS_PAUSED') {
          // Which course this tab could resume right now
          let courseId: number | null = null;
          try {
            courseId = getCourseId();
          } catch {
            // not a course page
          }
          sendResponse({ courseId: hasRun ? courseId : null });
          return false;
        } else if (message.action === 'START') {
          turbo = message.turbo !== false;
          start();
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'RESUME') {
          turbo = message.turbo !== false;
          start();
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'CLEANUP') {
          void cleanup();
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'STOP') {
          if (isZipping) {
            sendResponse({ ok: false });
            return false;
          }
          isStopped = true;
          isReplaced = false;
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
          // The panel asks every Udemy tab; only the one downloading may answer for it
          if (!isRunning) {
            sendResponse({ ok: false });
            return false;
          }
          isPaused = true;
          queued = false;
          halt();
          if (message.replaced) {
            isReplaced = true;
            sendResponse({ ok: true });
            return false;
          }
          downloadState
            .getValue()
            .then((s) =>
              save({
                ...s,
                status: 'paused',
                currentTask: 'Paused by user.',
              })
            )
            .then(() => sendResponse({ ok: true }));
          return true;
        }
        return false;
      }
    );
  },
});
