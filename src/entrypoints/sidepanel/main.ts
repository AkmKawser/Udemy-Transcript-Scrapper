import { browser } from 'wxt/browser';
import { allStates, getState, setState, emptyState, watchStates } from '@/utils/storage';
import { ProcessingState } from '@/utils/types';
import { elapsed, formatDuration } from '@/utils/timing';
import { courseHistory, removedCourses, CourseEntry } from '@/utils/history';
import { isListed } from '@/utils/progress';
import { protectedNotice } from '@/utils/protected';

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
  zip: getElement<HTMLElement>('zip'),
  zipFill: getElement<HTMLElement>('zip-fill'),
  zipPercent: getElement<HTMLElement>('zip-percent'),
  zipLabel: getElement<HTMLElement>('zip-label'),
  task: getElement<HTMLElement>('task'),
  protected: getElement<HTMLElement>('protected'),
  time: getElement<HTMLElement>('time'),
  start: getElement<HTMLButtonElement>('btn-start'),
  resume: getElement<HTMLButtonElement>('btn-resume'),
  pause: getElement<HTMLButtonElement>('btn-pause'),
  stop: getElement<HTMLButtonElement>('btn-stop'),
  startAll: getElement<HTMLButtonElement>('btn-start-all'),
  pauseAll: getElement<HTMLButtonElement>('btn-pause-all'),
  turbo: getElement<HTMLInputElement>('turbo'),
  saved: getElement<HTMLElement>('saved'),
  savedList: getElement<HTMLElement>('saved-list'),
  others: getElement<HTMLElement>('others'),
  othersList: getElement<HTMLElement>('others-list')
};

els.turbo.checked = localStorage.getItem('turbo') !== 'off';
els.turbo.addEventListener('change', () => localStorage.setItem('turbo', els.turbo.checked ? 'on' : 'off'));

let shown: ProcessingState | null = null; // the state whose clock is on screen
let shownId: number | null = null; // the course the top buttons act on

/** "Time passed … · about … left", for the course on top and the ones under it. */
function timeText(state: ProcessingState | null) {
  if (!state?.elapsedMs && !state?.runStartedAt) {
    // A running download without a clock comes from an older copy still loaded in the tab
    return state?.status === 'running'
      ? 'No timer: after this download, reload the extension and refresh Udemy.'
      : '';
  }
  const now = Date.now();
  const passed = formatDuration(elapsed(state, now));
  if (state.status === 'completed') return `Finished in ${passed}`;
  if (state.status !== 'running') return `Time passed ${passed}`;
  const left = !state.expectedEnd
    ? 'estimating time left…'
    : state.expectedEnd - now < 1000
      ? 'almost done'
      : `about ${formatDuration(state.expectedEnd - now)} left`;
  return `Time passed ${passed} · ${left}`;
}

// The clocks of the courses listed under "Also downloading"
let otherClocks: Array<() => void> = [];
function renderTime() {
  els.time.textContent = timeText(shown);
  otherClocks.forEach((tick) => tick());
}
setInterval(renderTime, 1000);

const isActive = (s: ProcessingState) => s.status === 'running' || s.status === 'paused';

let refreshes = 0;
/**
 * The top shows the course of the tab in front (or, elsewhere, the latest one);
 * other courses still running or paused are listed under it.
 */
async function refresh() {
  const turn = ++refreshes;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const info = tab?.id && tab.url?.includes('udemy.com/course/')
    ? await ask(tab.id, { action: 'GET_COURSE_INFO' })
    : undefined;
  const states = (await allStates()).sort((a, b) => b.lastUpdated - a.lastUpdated);
  if (turn !== refreshes) return; // a newer refresh is on its way

  const main = info?.courseId
    ? states.find((s) => s.courseId === info.courseId)
    : (states.find(isActive) ?? states[0]);
  if (main) render(main);
  else if (info?.courseId) renderNewCourse(info.courseId, info.courseTitle);
  else render({ ...emptyState(), currentTask: 'Waiting to start...' });

  const others = states
    .filter((s) => isActive(s) && s !== main)
    .sort((a, b) => a.courseId! - b.courseId!);
  els.others.classList.toggle('hidden', !others.length);
  otherClocks = [];
  els.othersList.replaceChildren(...others.map(activeRow));
  await renderSaved();
}

function renderNewCourse(courseId: number, title: string) {
  shown = null;
  shownId = courseId;
  renderTime();
  els.title.textContent = title || 'Current Course';
  els.badge.textContent = 'READY';
  els.badge.classList.remove('paused');
  els.fill.style.width = '0%';
  els.percent.textContent = '0%';
  els.count.textContent = '';
  els.task.textContent = 'Ready to download this course.';
  els.protected.classList.add('hidden');
  els.zip.classList.add('hidden');
  els.start.textContent = 'Start Download';
  els.start.classList.remove('hidden');
  els.resume.classList.add('hidden');
  els.pause.classList.add('hidden');
  els.stop.classList.add('hidden');
  void hideStartIfListed(courseId);
}

const udemyTabs = () => browser.tabs.query({ url: '*://www.udemy.com/course/*' });
const ask = (tabId: number, message: object) =>
  browser.tabs.sendMessage(tabId, message).catch(() => undefined);

/** A course already in "Saved courses" is continued from there: no Start button on top. */
async function hideStartIfListed(courseId: number | null) {
  const entry = courseId ? (await courseHistory.getValue())[courseId] : undefined;
  // The top may show another course by now
  if (courseId !== shownId || !entry || !isListed(entry)) return;
  els.start.classList.add('hidden');
  // An error, or pictures missing after a finished run, keeps its own message
  if (!entry.completed && !shown?.incomplete && shown?.status !== 'error') {
    els.task.textContent = `${entry.done} of ${entry.total} lectures saved. Press Continue under Saved courses.`;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

/** A course downloading (or paused) besides the one shown on top. */
function activeRow(state: ProcessingState) {
  const id = state.courseId!;
  const percent = state.percent ?? 0;
  const row = el('li', '');
  const bar = el('div', 'progress-bar');
  const fill = el('div', 'fill');
  fill.style.width = `${percent}%`;
  bar.append(fill);
  const paused = state.status === 'paused';
  const toggle = el('button', paused ? 'btn secondary' : 'btn warning', paused ? 'Resume' : 'Pause');
  toggle.addEventListener('click', () => (paused ? resume(id) : halt('PAUSE', id)));
  const stop = el('button', 'btn danger', 'Stop');
  stop.addEventListener('click', () => halt('STOP', id));
  const buttons = el('div', 'actions');
  buttons.append(toggle, stop);
  const clock = el('div', 'time-text', timeText(state));
  otherClocks.push(() => (clock.textContent = timeText(state)));
  row.append(
    el('div', 'name', state.courseTitle.replace(/^Course:\s*/, '')),
    el('strong', 'percent', `${percent}%`),
    bar,
    clock,
    el('div', 'info', state.currentTask),
    buttons
  );
  return row;
}

/** The list of saved courses, except those running or paused. */
async function renderSaved() {
  const busy = new Set((await allStates()).filter(isActive).map((s) => s.courseId));
  const entries = Object.values(await courseHistory.getValue())
    .filter((c) => !busy.has(c.courseId) && c.total > 0)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  els.saved.classList.toggle('hidden', !entries.length);
  els.savedList.replaceChildren(...entries.map(savedRow));
}

function savedRow(entry: CourseEntry) {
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
    await removedCourses.setValue([...(await removedCourses.getValue()), entry.courseId]);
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
    tabId = (await browser.tabs.create({ url: entry.url, active: show })).id!;
    // The page needs a moment before it can answer
    for (let i = 0; i < 60 && !(await onCourse(tabId)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } else if (show) {
    await browser.tabs.update(tabId, { active: true });
  }
  if (!(await onCourse(tabId))) {
    els.task.textContent = 'Could not open the course. Open it, then press Continue under Saved courses.';
    return;
  }
  await startIn(tabId, 'START');
}

/** Courses in other tabs carry on: each tab downloads its own. */
async function startIn(tabId: number, action: 'START' | 'RESUME') {
  const reply = await browser.tabs.sendMessage(tabId, { action, turbo: els.turbo.checked });
  if (reply?.canRead !== false) return;
  // A tab never yet on screen cannot load videos: show it for a moment
  const [before] = await browser.tabs.query({ active: true, currentWindow: true });
  await browser.tabs.update(tabId, { active: true });
  await ask(tabId, { action: 'UNLOCK' });
  if (before?.id && before.id !== tabId) await browser.tabs.update(before.id, { active: true });
}

/**
 * Every course not finished yet: paused ones, unfinished saved ones, and ones
 * open in a Udemy tab that were never started.
 */
async function startAll() {
  els.startAll.disabled = true;
  try {
    const taken = new Set(
      (await allStates()).filter((s) => s.status === 'running').map((s) => s.courseId!)
    );
    const history = await courseHistory.getValue();
    for (const entry of Object.values(history)) {
      if (entry.completed || taken.has(entry.courseId)) continue;
      taken.add(entry.courseId);
      // One course that will not open must not hold back the others
      await open(entry, false).catch((err) => console.info('Could not start', entry.title, err));
    }
    for (const tab of await udemyTabs()) {
      const id = (await ask(tab.id!, { action: 'GET_COURSE_INFO' }))?.courseId;
      if (!id || taken.has(id) || history[id]?.completed) continue;
      taken.add(id);
      await startIn(tab.id!, 'START').catch((err) => console.info('Could not start a tab', err));
    }
  } finally {
    els.startAll.disabled = false;
  }
}

async function pauseAll() {
  const running = (await allStates()).filter((s) => s.status === 'running');
  await Promise.all(running.map((s) => halt('PAUSE', s.courseId)));
}

/**
 * A course whose tab was closed or refreshed can no longer be running or
 * paused here: it goes to the list, from which it can be continued.
 */
async function checkInterrupted() {
  for (const state of (await allStates()).filter(isActive)) {
    let alive = false;
    for (const tab of await udemyTabs()) {
      const reply = await ask(tab.id!, { action: state.status === 'running' ? 'IS_RUNNING' : 'HAS_PAUSED' });
      if (reply?.courseId !== state.courseId) continue;
      if (state.status === 'paused' || reply.running) alive = true;
    }
    if (alive) continue;
    const latest = await getState(state.courseId!);
    if (latest.status !== state.status) continue;
    await setState({
      ...latest,
      status: 'idle',
      currentTask: 'Interrupted. Your progress is in Saved courses.',
      runStartedAt: undefined,
      elapsedMs: (await courseHistory.getValue())[latest.courseId!]?.elapsedMs,
    });
  }
}

// Button Actions, ready before the slower checks below
els.start.addEventListener('click', () => send('START'));
els.resume.addEventListener('click', () => resume(shownId));
els.pause.addEventListener('click', () => halt('PAUSE', shownId));
els.stop.addEventListener('click', () => halt('STOP', shownId));
els.startAll.addEventListener('click', () => void startAll());
els.pauseAll.addEventListener('click', () => void pauseAll());

// 1. Initial Sync & Render
await refresh();
await checkInterrupted();
courseHistory.watch(() => void renderSaved());
browser.tabs.onRemoved.addListener(() => void checkInterrupted());

// 2. Watch for changes (Reactive)
watchStates(() => void refresh());

// The panel stays open, so follow the user between tabs and pages
browser.tabs.onActivated.addListener(() => void refresh());
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status !== 'complete') return;
  void checkInterrupted();
  if (tab.active) void refresh();
});

// Render Function
function render(state: ProcessingState) {
  shown = state;
  shownId = state.courseId;
  renderTime();

  // Text
  if (state.courseTitle) els.title.textContent = state.courseTitle;
  els.task.textContent = state.currentTask;
  const notice = protectedNotice(state.protectedVideos);
  els.protected.textContent = notice;
  els.protected.classList.toggle('hidden', !notice);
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

  const zip = state.status === 'running' ? state.zip : undefined;
  els.zip.classList.toggle('hidden', !zip);
  if (zip) {
    els.zipFill.style.width = `${zip.percent}%`;
    els.zipPercent.textContent = `${zip.percent}%`;
    els.zipLabel.textContent = zip.label;
  }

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
    void hideStartIfListed(state.courseId);
  }
}

// Button Actions
/**
 * Pause and Stop go to every Udemy course tab, naming the course, as the tab
 * downloading it is often not the one in front.
 */
async function halt(action: 'PAUSE' | 'STOP', courseId: number | null) {
  if (!courseId) return;
  const tabs = await udemyTabs();
  const replies = await Promise.all(
    tabs.map((tab) => ask(tab.id!, { action, courseId }))
  );
  // Nothing is downloading it (its tab was closed or refreshed): correct what is shown
  if (replies.some((r) => r !== undefined)) return;
  const state = await getState(courseId);
  if (!isActive(state)) return;
  await setState({
    ...state,
    status: action === 'PAUSE' ? 'paused' : 'idle',
    currentTask: action === 'PAUSE' ? 'Paused by user.' : 'Stopped. Progress is kept in Saved courses.',
    runStartedAt: undefined,
  });
}

/** Resumes a paused course in its own tab, whichever tab is in front. */
async function resume(courseId: number | null) {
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
