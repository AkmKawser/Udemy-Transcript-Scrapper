import { browser } from 'wxt/browser';
import { ProcessingState } from './types';

// One key per course, so courses downloading side by side never overwrite each other
const PREFIX = 'udemy_dl_state_';

export const emptyState = (courseId: number | null = null): ProcessingState => ({
  status: 'idle',
  courseId,
  courseTitle: 'Ready',
  totalLectures: 0,
  completedLectures: 0,
  currentTask: 'Idle',
  logs: [],
  curriculum: [],
  lastUpdated: 0,
});

export const getState = async (courseId: number): Promise<ProcessingState> =>
  ((await browser.storage.local.get(PREFIX + courseId))[PREFIX + courseId] as ProcessingState) ??
  emptyState(courseId);

export const setState = (state: ProcessingState) =>
  browser.storage.local.set({ [PREFIX + state.courseId]: state });

export const allStates = async (): Promise<ProcessingState[]> =>
  Object.entries(await browser.storage.local.get(null))
    .filter(([key]) => key.startsWith(PREFIX))
    .map(([, value]) => value as ProcessingState);

export const watchStates = (onChange: () => void) =>
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && Object.keys(changes).some((key) => key.startsWith(PREFIX))) onChange();
  });
