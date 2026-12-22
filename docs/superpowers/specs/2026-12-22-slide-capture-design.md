# Slide notes in the course export

**Goal:** export a course so that an AI model can recreate the slides shown in its videos: each slide picture together with what was said while it was shown.

## Behaviour
- One button (**Start Download**) exports the whole course as one zip.
- Every lecture has its own folder and note. Video notes list slides as `Slide N (from – to)`, the picture, then the sentences.
- Pictures are embedded in the note as data URLs; there is no image folder.
- The UI is a side panel, so it stays open while the user clicks elsewhere.

## How it works
1. A hidden, muted player loads a small stream (about 360p). Nothing plays. After the changes are found, only those moments are fetched from the sharpest stream (up to 1080p). Turbo does 4 videos at once.
2. It seeks every 0.5 s. A picture counts once it holds still; small additions (labels, bullets) count, a moving cursor does not.
3. This gives a timeline of segments. A picture that returns reuses the saved image.
4. Captions are joined into sentences and each goes to the segment it overlaps most.

Pure logic: `src/utils/slide-capture.ts` (tests in `test/`). Video work: `src/utils/capture-controller.ts`.

## Limits
- DRM-protected videos are never bypassed; they are listed in `_skipped.md`.
- Timings inside one caption are estimated from text length.
- A whole course is slow and the zip is large.
- The Udemy tab must stay open. For personal study only.
