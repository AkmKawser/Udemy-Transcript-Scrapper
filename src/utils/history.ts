import { storage } from '#imports';

/** One course in the panel's "Saved courses" list. */
export interface CourseEntry {
  courseId: number;
  title: string;
  url: string; // a lecture page, to open the course again
  done: number;
  total: number;
  completed: boolean;
  elapsedMs?: number;
  updatedAt: number;
}

export const courseHistory = storage.defineItem<Record<string, CourseEntry>>('local:course_history', {
  fallback: {},
});

/** Courses removed in the panel whose saved lectures are still to be deleted. */
export const removedCourses = storage.defineItem<number[]>('local:removed_courses', { fallback: [] });
