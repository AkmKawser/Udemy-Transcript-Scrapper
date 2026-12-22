import { browser } from 'wxt/browser';
import { downloadState } from '@/utils/storage';
import { ProcessingState } from '@/utils/types';
import { elapsed, formatDuration } from '@/utils/timing';
import { courseHistory, CourseEntry } from '@/utils/history';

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
  percent: getElement<HTMLElement>('percent'),
  count: getElement<HTMLElement>('count'),
  task: getElement<HTMLElement>('task'),
  time: getElement<HTMLElement>('time'),
  start: getElement<HTMLButtonElement>('btn-start'),
  resume: getElement<HTMLButtonElement>('btn-resume'),
  pause: getElement<HTMLButtonElement>('btn-pause'),
  stop: getElement<HTMLButtonElement>('btn-stop'),
  turbo: getElement<HTMLInputElement>('turbo'),
  saved: getElement<HTMLElement>('saved'),
  savedList: getElement<HTMLElement>('saved-list')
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
                void renderSaved();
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
  els.percent.textContent = '0%';
  els.count.textContent = '';
  els.task.textContent = 'Ready to download this course.';
  void labelStart();

  els.start.textContent = 'Start Download';
  els.start.classList.remove('hidden');
  els.resume.classList.add('hidden');
  els.pause.classList.add('hidden');
  els.stop.classList.add('hidden');
}

const udemyTabs = () => browser.tabs.query({ url: '*://www.udemy.com/course/*' });
const ask = (tabId: number, message: object) =>
  browser.tabs.sendMessage(tabId, message).catch(() => undefined);

/** "Start Download" becomes "Continue Download" for a course partly saved. */
async function labelStart() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || els.start.classList.contains('hidden')) return;
  const info = await ask(tab.id, { action: 'GET_COURSE_INFO' });
  const entry = info?.courseId ? (await courseHistory.getValue())[info.courseId] : undefined;
  if (!entry || entry.completed || !entry.done) return;
  els.start.textContent = 'Continue Download';
  els.task.textContent = `${entry.done} of ${entry.total} lectures already saved.`;
}

/** The list of courses, except the one shown above as running or paused. */
async function renderSaved() {
  const state = await downloadState.getValue();
  const shownAbove =
    !isDifferentCourse && (state.status === 'running' || state.status === 'paused');
  const busy = shownAbove ? state.courseId : null;
  const entries = Object.values(await courseHistory.getValue())
    .filter((c) => c.courseId !== busy && c.total > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  els.saved.classList.toggle('hidden', !entries.length);
  els.savedList.replaceChildren(...entries.map(savedRow));
}

function savedRow(entry: CourseEntry) {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };
  const row = el('li', '');
  const percent = entry.total ? Math.floor((entry.done / entry.total) * 100) : 0;
  const bar = el('div', 'progress-bar');
  const fill = el('div', 'fill');
  fill.style.width = `${percent}%`;
  bar.append(fill);
  const info = entry.completed
    ? `Downloaded · ${entry.total} lectures`
    : `${entry.done} of ${entry.total} lectures saved`;
  const big = el('strong', 'percent', `${entry.completed ? 100 : percent}%`);

  const go = el('button', 'btn primary', entry.completed ? 'Download Again' : 'Continue');
  go.addEventListener('click', () => open(entry));
  const remove = el('button', 'btn remove', 'Remove');
  remove.addEventListener('click', async () => {
    if (remove.textContent === 'Remove') {
      remove.textContent = 'Delete progress?';
      return;
    }
    const all = await courseHistory.getValue();
    delete all[entry.courseId];
    await courseHistory.setValue(all);
    for (const tab of await udemyTabs()) await ask(tab.id!, { action: 'CLEANUP' });
  });
  const buttons = el('div', 'actions');
  buttons.append(go, remove);
  row.append(el('div', 'name', entry.title), big, bar, el('div', 'info', info), buttons);
  return row;
}

/** Goes to the course's page, opening it if needed, and starts the download. */
async function open(entry: CourseEntry, show = true) {
  els.task.textContent = `Opening ${entry.title}...`;
  const onCourse = async (tabId: number) =>
    (await ask(tabId, { action: 'GET_COURSE_INFO' }))?.courseId === entry.courseId;

  let tabId: number | undefined;
  for (const tab of await udemyTabs()) {
    // The tab that was downloading it comes first
    if ((await ask(tab.id!, { action: 'HAS_PAUSED' }))?.courseId === entry.courseId) {
      tabId = tab.id;
      break;
    }
    if (await onCourse(tab.id!)) tabId = tab.id;
  }
  if (tabId === undefined) {
    tabId = (await browser.tabs.create({ url: entry.url })).id!;
    // The page needs a moment before it can answer
    for (let i = 0; i < 60 && !(await onCourse(tabId)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } else if (show) {
    await browser.tabs.update(tabId, { active: true });
  }
  if (!(await onCourse(tabId))) {
    els.task.textContent = 'Could not open the course. Open it, then press Continue Download.';
    return;
  }
  await startIn(tabId, 'START');
}

/** Only one course downloads at a time; the others stay in the list. */
async function startIn(tabId: number, action: 'START' | 'RESUME') {
  for (const tab of await udemyTabs()) {
    if (tab.id !== tabId) await ask(tab.id!, { action: 'PAUSE', replaced: true });
  }
  await browser.tabs.sendMessage(tabId, { action, turbo: els.turbo.checked });
  isDifferentCourse = false;
}

/**
 * A course whose tab was closed or refreshed can no longer be running or
 * paused here: it goes to the list, from which it can be continued.
 */
async function checkInterrupted() {
  const state = await downloadState.getValue();
  if (state.status !== 'running' && state.status !== 'paused') return;
  for (const tab of await udemyTabs()) {
    if (state.status === 'running') {
      if ((await ask(tab.id!, { action: 'IS_RUNNING' }))?.running) return;
    } else if ((await ask(tab.id!, { action: 'HAS_PAUSED' }))?.courseId === state.courseId) {
      return;
    }
  }
  const latest = await downloadState.getValue();
  if (latest.status !== state.status || latest.courseId !== state.courseId) return;
  await downloadState.setValue({
    ...latest,
    status: 'idle',
    currentTask: 'Interrupted. Your progress is in Saved courses.',
    runStartedAt: undefined,
    elapsedMs: (await courseHistory.getValue())[latest.courseId!]?.elapsedMs,
  });
}

// Button Actions, ready before the slower checks below
els.start.addEventListener('click', () => send('START'));
els.resume.addEventListener('click', () => resume());
els.pause.addEventListener('click', () => halt('PAUSE'));
els.stop.addEventListener('click', () => halt('STOP'));

// 1. Initial Sync & Render
await syncWithActiveTab();
await checkInterrupted();
await renderSaved();
courseHistory.watch(() => void renderSaved());
browser.tabs.onRemoved.addListener(() => void checkInterrupted());

// 2. Watch for changes (Reactive)
downloadState.watch((newState) => {
  void renderSaved();
  if (!isDifferentCourse || newState.status === 'running') {
    render(newState);
  }
});

// The panel stays open, so follow the user between tabs and pages
browser.tabs.onActivated.addListener(() => syncWithActiveTab());
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status !== 'complete') return;
  void checkInterrupted();
  if (tab.active) syncWithActiveTab();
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
  const percent = state.percent ?? (state.totalLectures > 0
    ? Math.floor((state.completedLectures / state.totalLectures) * 100)
    : 0);
  els.fill.style.width = `${percent}%`;
  els.percent.textContent = `${percent}%`;
  els.count.textContent = state.totalLectures
    ? `${state.completedLectures} of ${state.totalLectures} lectures`
    : '';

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
    void labelStart();
  }
}

// Button Actions
/**
 * Pause and Stop go to every Udemy course tab, as the one downloading is often
 * not the one in front.
 */
async function halt(action: 'PAUSE' | 'STOP') {
  const tabs = await udemyTabs();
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
    currentTask: action === 'PAUSE' ? 'Paused by user.' : 'Stopped. Progress is kept in Saved courses.',
    runStartedAt: undefined,
  });
}

/** Resumes the paused course in its own tab, whichever tab is in front. */
async function resume() {
  const { courseId } = await downloadState.getValue();
  const entry = courseId ? (await courseHistory.getValue())[courseId] : undefined;
  if (entry) await open(entry, false);
  else await send('RESUME');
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
      await startIn(tab.id, action);
    } catch (e) {
      els.task.textContent = 'Error: Refresh the Udemy page first.';
    }
  } else {
    els.task.textContent = 'No active tab found.';
  }
}
