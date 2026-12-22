import { defineContentScript, browser } from '#imports';
import { downloadState } from '@/utils/storage';
import { MessagePayload, DownloadedResource, ProcessingState } from '@/utils/types';
import {
  getCourseId,
  fetchCurriculum,
  fetchLectureContent,
  fetchLectureResources,
} from '@/utils/udemy-api';
import { generateZip } from '@/utils/file-generator';
import { captureLecture } from '@/utils/capture-controller';
import { elapsed, timeLeft, Timing } from '@/utils/timing';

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

    /** Saves the state with the clock, which only runs while downloading. */
    const save = (next: ProcessingState) => {
      const now = Date.now();
      if (next.status === 'running') {
        timing.runStartedAt ??= now;
      } else {
        timing = { elapsedMs: elapsed(timing, now) };
      }
      return downloadState.setValue({
        ...next,
        elapsedMs: timing.elapsedMs,
        runStartedAt: timing.runStartedAt,
        expectedEnd: timing.expectedEnd,
      });
    };
    // Videos already read, so a resume does not read them again
    const readVideos = new Set<number>();
    let isPaused = false;
    let isRunning = false;
    let isStopped = false; // stopping also sets isPaused, which ends the loops
    let isZipping = false; // too late to stop: the file is being written

    // --- Orchestration Logic ---

    /** Throws the download away and returns to the start. */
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
        currentTask: 'Stopped. Nothing was saved.',
        logs: [],
        curriculum: [],
        lastUpdated: Date.now(),
      });
    };

    const processDownload = async (resume = false) => {
      if (isRunning) return;
      isRunning = true;
      isPaused = false;
      isStopped = false;

      try {
        let state = await downloadState.getValue();
        const currentCourseId = getCourseId();

        // --- Initialization Phase ---
        if (
          !resume ||
          state.courseId !== currentCourseId ||
          state.status === 'completed' ||
          state.status === 'error'
        ) {
          lectureResourcesMap.clear();
          slideNotes.clear();
          readVideos.clear();
          timing = {};
          const courseId = currentCourseId;
          const courseTitle = document.title.split('|')[0].trim();

          await save({
            ...state,
            status: 'running',
            courseId,
            courseTitle,
            currentTask: 'Fetching Curriculum...',
            logs: [],
          });

          const curriculum = await fetchCurriculum(courseId);
          const totalLectures = curriculum.filter((i) => i.type === 'lecture').length;

          state = {
            status: 'running',
            courseId,
            courseTitle,
            totalLectures,
            completedLectures: 0,
            currentTask: 'Starting download...',
            logs: ['Curriculum loaded'],
            curriculum,
            lastUpdated: Date.now(),
          };
          await save(state);
        } else {
          timing = { elapsedMs: state.elapsedMs };
          state = {
            ...state,
            totalLectures: state.curriculum.filter((i) => i.type === 'lecture').length,
            status: 'running',
            currentTask: 'Resuming...',
          };
          await save(state);
        }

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
          while (!isPaused) {
            const pos = cursor++;
            if (pos >= lectureIndices.length) break;

            const i = lectureIndices[pos];
            const item = curriculum[i];

            // If lecture was already completed (e.g. before pause/resume), recover resources if needed
            if (item.isCompleted) {
              if (
                (item.supplementary_assets?.length ?? 0) > 0 &&
                !lectureResourcesMap.has(item.id)
              ) {
                try {
                  const recovered = await fetchLectureResources(courseId, item.id, item);
                  if (recovered.length > 0) {
                    lectureResourcesMap.set(item.id, recovered);
                  }
                } catch (err) {
                  console.warn('[Udemy Transcript Scrapper] Resource recovery warning:', err);
                }
              }
              continue;
            }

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

              completedLectures++;

              if (!isPaused) {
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
        await Promise.all(workers);

        if (isPaused) {
          await save({
            ...state,
            status: 'paused',
            curriculum,
            completedLectures,
            currentTask: 'Paused by user.',
            logs,
            lastUpdated: Date.now(),
          });
          return;
        }

        // --- Slides: after the transcripts, several videos at once in turbo mode ---
        const videos = curriculum.filter(
          (i) => i.type === 'lecture' && i.asset?.asset_type?.toLowerCase() === 'video'
        );
        const skipped: string[] = []; // by position, so the list follows the course
        let videosDone = 0;
        let nextVideo = 0;
        // Share of each video read in this run, to estimate the time left
        const toRead = videos.filter((v) => !readVideos.has(v.id)).length;
        const read = new Map<number, number>();
        const slidesStarted = Date.now();

        const report = async (note: string) => {
          if (isPaused) return;
          const work = [...read.values()].reduce((sum, share) => sum + share, 0);
          const left = timeLeft(Date.now() - slidesStarted, work, toRead);
          timing.expectedEnd = left === undefined ? undefined : Date.now() + left;
          await save({
            ...state,
            status: 'running',
            curriculum,
            totalLectures: videos.length,
            completedLectures: videosDone,
            currentTask: `Slides: ${videosDone}/${videos.length} videos done. ${note}`,
            logs,
            lastUpdated: Date.now(),
          });
        };

        const slideWorker = async () => {
          while (!isPaused) {
            const pos = nextVideo++;
            if (pos >= videos.length) break;
            const item = videos[pos];
            // Kept from before a pause
            if (!readVideos.has(item.id)) {
              let lastPercent = -10;
              const progress = (percent: number) => {
                read.set(item.id, percent / 100);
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
                  () => isPaused
                );
                if (isPaused) break;
                readVideos.add(item.id);
                if (result.note) slideNotes.set(item.id, result.note);
                if (!result.count) skipped[pos] = `${item.title}: the picture was blank.`;
              } catch (err: any) {
                console.info('[Udemy Transcript Scrapper] Slides skipped:', item.title, err);
                skipped[pos] = `${item.title}: ${err.message}`;
              }
            }
            if (read.has(item.id)) read.set(item.id, 1);
            videosDone++;
            await report(item.title);
          }
        };

        await Promise.all(Array.from({ length: turbo ? TURBO_VIDEOS : 1 }, slideWorker));
        const skippedSlides = skipped.filter(Boolean);

        if (isPaused) {
          await save({
            ...state,
            status: 'paused',
            curriculum,
            // still counting videos, as while running
            totalLectures: videos.length,
            completedLectures: videosDone,
            currentTask: 'Paused by user.',
            logs,
            lastUpdated: Date.now(),
          });
          return;
        }

        // --- Finalization ---
        await save({
          ...state,
          status: 'running',
          curriculum,
          completedLectures,
          currentTask: 'Zipping transcripts and resources...',
          logs,
          lastUpdated: Date.now(),
        });

        isZipping = true;
        await generateZip(
          curriculum,
          state.courseTitle,
          lectureResourcesMap,
          slideNotes,
          skippedSlides
        );

        // Mark as completed
        await save({
          ...state,
          status: 'completed',
          curriculum,
          completedLectures,
          currentTask: skippedSlides.length
            ? `Download finished. ${skippedSlides.length} video(s) without slides, see _skipped.md`
            : 'Download finished, slides included.',
          logs,
          lastUpdated: Date.now(),
        });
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
        } else if (message.action === 'START') {
          turbo = message.turbo !== false;
          processDownload(false);
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'RESUME') {
          turbo = message.turbo !== false;
          processDownload(true);
          sendResponse({ ok: true });
          return false;
        } else if (message.action === 'STOP') {
          if (isZipping) {
            sendResponse({ ok: false });
            return false;
          }
          isStopped = true;
          isPaused = true;
          if (isRunning) {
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
