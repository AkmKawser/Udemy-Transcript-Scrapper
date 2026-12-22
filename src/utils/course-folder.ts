/** Where a course's zip goes: Downloads/Udemy Download/<course>.zip */
import { sanitizeFileName } from './helpers';

export const ROOT_FOLDER = 'Udemy Download';
export const courseFolder = (courseTitle: string) =>
  sanitizeFileName(courseTitle.replace(/^Course:\s*/, '')).substring(0, 50).trim();

/** Chrome refuses names that start with a dot or ~, or end with a dot or space. */
export const safePath = (path: string) =>
  path
    .split('/')
    .map((part) => part.replace(/[\u0000-\u001f]/g, '').replace(/^[.~ ]+|[. ]+$/g, '') || 'untitled')
    .join('/');
