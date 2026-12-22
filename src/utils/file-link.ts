/** A Markdown link to a file inside the zip; `path` is relative to the note. */
export function fileLink(name: string, path: string = name): string {
  const href = path
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/\(/g, '%28').replace(/\)/g, '%29'))
    .join('/');
  return `[${name.replace(/[[\]]/g, '\\$&')}](${href})`;
}
