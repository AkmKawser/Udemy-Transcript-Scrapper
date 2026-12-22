import { browser } from 'wxt/browser';
import { downloadState } from '@/utils/storage';
import { ProcessingState } from '@/utils/types';
import { elapsed, formatDuration } from '@/utils/timing';

// Helper for safe element retrieval
function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Required element #${id} not found`);
  return el as T;
}

// Elements
const els = {
  title: getElement<HTMLElement>('course-title'),
  badge: getElement<HTMLElement>('status-badge'),
  fill: getElement<HTMLElement>('fill'),
  count: getElement<HTMLElement>('count'),
  task: getElement<HTMLElement>('task'),
  time: getElement<HTMLElement>('time'),
  start: getElement<HTMLButtonElement>('btn-start'),
  resume: getElement<HTMLButtonElement>('btn-resume'),
  pause: getElement<HTMLButtonElement>('btn-pause'),
  stop: getElement<HTMLButtonElement>('btn-stop'),
  turbo: getElement<HTMLInputElement>('turbo')
};

els.turbo.checked = localStorage.getItem('turbo') !== 'off';
els.turbo.addEventListener('change', () => localStorage.setItem('turbo', els.turbo.checked ? 'on' : 'off'));

let activeTabCourseTitle = '';
let isDifferentCourse = false;
let shown: ProcessingState | null = null; // the state whose clock is on screen

function renderTime() {
  if (!shown?.elapsedMs && !shown?.runStartedAt) {
    // A running download without a clock comes from an older copy still loaded in the tab
    els.time.textContent =
      shown?.status === 'running'
        ? 'No timer: after this download, reload the extension and refresh Udemy.'
        : '';
    return;
  }
  const now = Date.now();
  const passed = formatDuration(elapsed(shown, now));
  if (shown.status === 'running') {
    const left = !shown.expectedEnd
      ? 'estimating time left…'
      : shown.expectedEnd - now < 1000
        ? 'almost done'
        : `about ${formatDuration(shown.expectedEnd - now)} left`;
    els.time.textContent = `Time passed ${passed} · ${left}`;
  } else if (shown.status === 'completed') {
    els.time.textContent = `Finished in ${passed}`;
  } else {
    els.time.textContent = `Time passed ${passed}`;
  }
}
setInterval(renderTime, 1000);

async function syncWithActiveTab() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.url?.includes('udemy.com/course/')) {
      if (tab.title) {
        activeTabCourseTitle = tab.title.split('|')[0].trim();
      }

      // Query content script to check if the current active tab is a new course
      if (tab.id) {
        try {
          const courseInfo = await browser.tabs.sendMessage(tab.id, { action: 'GET_COURSE_INFO' });
          if (courseInfo?.courseId) {
            const savedState = await downloadState.getValue();
            // If the active tab is on a different course than the stored state
            if (savedState.courseId && savedState.courseId !== courseInfo.courseId) {
              isDifferentCourse = true;
              if (savedState.status !== 'running') {
                renderNewCourse(courseInfo.courseTitle || activeTabCourseTitle);
                return;
              }
            } else if (savedState.courseId === courseInfo.courseId) {
              isDifferentCourse = false;
            }
          }
        } catch {
          // Content script may not have responded; fallback to storage
        }
      }
    }
  } catch (err) {
    console.error('Error syncing with active tab:', err);
  }

  const state = await downloadState.getValue();
  render(state);
}

function renderNewCourse(title: string) {
  shown = null;
  renderTime();
  els.title.textContent = title || 'Current Course';
  els.badge.textContent = 'READY';
  els.badge.classList.remove('paused');
  els.fill.style.width = '0%';
  els.count.textContent = '0 / 0';
  els.task.textContent = 'Ready to download this course.';

  els.start.textContent = 'Start Download';
  els.start.classList.remove('hidden');
  els.resume.classList.add('hidden');
  els.pause.classList.add('hidden');
  els.stop.classList.add('hidden');
}

// 1. Initial Sync & Render
await syncWithActiveTab();

// 2. Watch for changes (Reactive)
downloadState.watch((newState) => {
  if (!isDifferentCourse || newState.status === 'running') {
    render(newState);
  }
});

// The panel stays open, so follow the user between tabs and pages
browser.tabs.onActivated.addListener(() => syncWithActiveTab());
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && change.status === 'complete') syncWithActiveTab();
});

// Render Function
function render(state: ProcessingState) {
  if (!state) return;
  shown = state;
  renderTime();

  // Text
  if (state.courseTitle) els.title.textContent = state.courseTitle;
  els.task.textContent = state.currentTask;
  els.badge.textContent = state.status.toUpperCase();
  els.badge.classList.toggle('paused', state.status === 'paused');
  
  // Progress
  const percent = state.totalLectures > 0 
    ? Math.round((state.completedLectures / state.totalLectures) * 100) 
    : 0;
  els.fill.style.width = `${percent}%`;
  els.count.textContent = `${state.completedLectures} / ${state.totalLectures}`;

  // Buttons visibility
  els.start.classList.add('hidden');
  els.resume.classList.add('hidden');
  els.pause.classList.add('hidden');
  els.stop.classList.toggle('hidden', state.status !== 'running' && state.status !== 'paused');

  if (state.status === 'running') {
    els.pause.classList.remove('hidden');
  } else if (state.status === 'paused') {
    els.resume.classList.remove('hidden');
  } else {
    // idle, completed, error
    els.start.textContent = state.status === 'completed' ? 'Download Again' : 'Start Download';
    els.start.classList.remove('hidden');
  }
}

// Button Actions
/**
 * Pause and Stop go to every Udemy course tab, as the one downloading is often
 * not the one in front.
 */
async function halt(action: 'PAUSE' | 'STOP') {
  const tabs = await browser.tabs.query({ url: '*://www.udemy.com/course/*' });
  const replies = await Promise.all(
    tabs.map((tab) => browser.tabs.sendMessage(tab.id!, { action }).catch(() => undefined))
  );
  isDifferentCourse = false;
  // Nothing is downloading (its tab was closed or refreshed): correct what is shown
  const unhandled =
    action === 'PAUSE' ? !replies.some((r) => r?.ok) : !replies.some((r) => r !== undefined);
  if (!unhandled) return;
  const state = await downloadState.getValue();
  if (state.status !== 'running' && state.status !== 'paused') return;
  await downloadState.setValue({
    ...state,
    status: action === 'PAUSE' ? 'paused' : 'idle',
    currentTask: action === 'PAUSE' ? 'Paused by user.' : 'Stopped. Nothing was saved.',
    runStartedAt: undefined,
  });
}

async function send(action: 'START' | 'RESUME') {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  
  // Verify we're on a Udemy course page
  if (!tab?.url?.includes('udemy.com/course/')) {
    els.task.textContent = 'Please open a Udemy course page first.';
    return;
  }
  
  if (tab?.id) {
    try {
      await browser.tabs.sendMessage(tab.id, { action, turbo: els.turbo.checked });
      isDifferentCourse = false;
    } catch (e) {
      els.task.textContent = 'Error: Refresh the Udemy page first.';
    }
  } else {
    els.task.textContent = 'No active tab found.';
  }
}

els.start.addEventListener('click', () => send('START'));
els.resume.addEventListener('click', () => send('RESUME'));
els.pause.addEventListener('click', () => halt('PAUSE'));
els.stop.addEventListener('click', () => halt('STOP'));
