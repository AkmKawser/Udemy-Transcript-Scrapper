import { fileLink } from './file-link';
import { AsyncZippable } from 'fflate';
import { buildZipBlob, saveBlob, ZipEntry } from './zip-stream';
import { UdemyCurriculumItem, DownloadedResource } from './types';
import { sanitizeFileName, stringToBuffer } from './helpers';

function deduplicateZipPath(zipData: AsyncZippable, dir: string, fileName: string): string {
  let candidate = fileName;
  let counter = 1;

  const dotIdx = fileName.lastIndexOf('.');
  const hasExt = dotIdx > 0;
  const base = hasExt ? fileName.slice(0, dotIdx) : fileName;
  const ext = hasExt ? fileName.slice(dotIdx) : '';

  while (zipData[`${dir}/${candidate}`]) {
    candidate = `${base}_${counter}${ext}`;
    counter++;
  }
  return candidate;
}

/**
 * Generates a ZIP file containing individual transcript files and lecture resources
 * organized by chapter, plus a merged full transcript file.
 * @param curriculum - Array of curriculum items with markdown content
 * @param courseTitle - The course title for file naming
 * @param resourcesByLecture - Map of lectureId -> downloaded resources (files & external links)
 * @returns Promise that resolves when ZIP is generated and download triggered
 */
export const generateZip = async (
  curriculum: UdemyCurriculumItem[],
  courseTitle: string,
  resourcesByLecture?: Map<number, DownloadedResource[]>,
  slideNotes?: Map<number, Blob>,
  skippedSlides: string[] = []
): Promise<void> => {
  const zipData: AsyncZippable = {};
  const noteEntries: ZipEntry[] = [];
  const cleanTitle = sanitizeFileName(courseTitle);

  let mergedContent = `# ${courseTitle}\n\n`;
  let currentChapterDir = '00_Intro';
  let chapterCount = 0;
  let lectureCount = 0;

  for (const item of curriculum) {
    if (item.type === 'chapter') {
      chapterCount++;
      lectureCount = 0; // Reset lecture count per chapter
      const safeTitle = sanitizeFileName(item.title);
      currentChapterDir = `${String(chapterCount).padStart(2, '0')}_${safeTitle}`;
      mergedContent += `\n\n## ${chapterCount}. ${item.title}\n\n`;
    } else if (item.type === 'lecture' && item.markdownContent) {
      lectureCount++;
      const lecturePrefix = String(lectureCount).padStart(2, '0');
      const safeTitle = sanitizeFileName(item.title);
      // One folder per lecture; the name is kept short for Windows path limits
      const lectureName = `${lecturePrefix}_${safeTitle.substring(0, 60).trim()}`;
      const lectureDir = `${currentChapterDir}/${lectureName}`;

      let lectureMarkdown = item.markdownContent;
      let attachedResources = '';
      // _Full.md sits at the root, so its links need the folder
      let fullResources = '';
      const resources = resourcesByLecture?.get(item.id) || [];

      if (resources.length > 0) {
        const resourceLines: string[] = [];
        const fullLines: string[] = [];

        for (const res of resources) {
          if (res.data && res.filename) {
            const rawPrefixed =
              res.filename.startsWith(`${lecturePrefix}_`) || res.filename.startsWith(`${lecturePrefix} `)
                ? res.filename
                : `${lecturePrefix}_${res.filename}`;

            const finalResFileName = deduplicateZipPath(zipData, lectureDir, rawPrefixed);
            // Store binary resources with level: 0 (pass-through) to avoid slow re-compression of PDFs/ZIPs
            zipData[`${lectureDir}/${finalResFileName}`] = [res.data, { level: 0 }];

            const titleNote =
              res.title && res.title.trim() !== res.filename.trim() ? ` (${res.title.trim()})` : '';
            resourceLines.push(`- **File:** ${fileLink(finalResFileName)}${titleNote}`);
            fullLines.push(
              `- **File:** ${fileLink(finalResFileName, `${lectureDir}/${finalResFileName}`)}${titleNote}`
            );
          } else if (res.externalUrl) {
            const linkLabel = (res.title || res.externalUrl).trim();
            const link = `- **External Link:** [${linkLabel}](${res.externalUrl})`;
            resourceLines.push(link);
            fullLines.push(link);
          }
        }

        if (resourceLines.length > 0) {
          const section = (lines: string[]) => `\n\n---\n\n#### Attached Resources\n\n${lines.join('\n')}`;
          attachedResources = section(resourceLines);
          fullResources = section(fullLines);
        }
      }

      // With slides, the lecture note is each picture followed by what was said
      const transcript = lectureMarkdown;
      lectureMarkdown += attachedResources;
      const notePath = `${lectureDir}/${lectureName}.md`;
      const slideNote = slideNotes?.get(item.id);
      if (slideNote) {
        noteEntries.push({ path: notePath, data: new Blob([slideNote, attachedResources]) });
      } else {
        zipData[notePath] = stringToBuffer(lectureMarkdown);
      }

      // Append to merged file
      mergedContent += `### ${lectureCount}. ${item.title}\n\n${transcript}${fullResources}\n\n---\n\n`;
    }
  }

  // Add merged file
  zipData[`${cleanTitle}_Full.md`] = stringToBuffer(mergedContent);

  if (skippedSlides.length) {
    zipData['_skipped.md'] = stringToBuffer(
      `# Videos without slides\n\n${skippedSlides.map((line) => `- ${line}`).join('\n')}\n`
    );
  }

  const entries: ZipEntry[] = Object.entries(zipData).map(([path, value]) =>
    Array.isArray(value)
      ? { path, data: value[0] as Uint8Array, store: true }
      : { path, data: value as Uint8Array }
  );
  saveBlob(await buildZipBlob([...entries, ...noteEntries]), `${cleanTitle}_Transcripts.zip`);
};
