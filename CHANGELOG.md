# Changelog

## 1.14.0 - 2026-12-25
- **You are told when a course is copy protected.** A desktop notification and a notice in the side panel say that pictures cannot be taken from its videos. Transcripts and resources are still saved.
- Needs the new **notifications** permission.

## 1.13.2 - 2026-12-25
- **A second or third course no longer stops with "quota exceeded".** The extension may now use more than Chrome's 10 MB for its course lists.
- A failed course shows its error message again.

## 1.13.1 - 2026-12-24
- **No more courses stuck at 99%.** Some 1080p videos never answered a jump to their very last split second, so their slides always failed. Pictures are now taken just before the end, with earlier frames as a fallback.

## 1.13.0 - 2026-12-24
- **A second progress bar** once all lectures are in: **Zipping**, then **Saving**.

## 1.12.2 - 2026-12-24
- **Very large courses save as one working zip.** The zip can now be over 4 GB. Files are stored without compression, so it is a little larger than before.
- **Saved lectures are kept** after the download, until you press **Remove**. A lost or damaged zip can be made again without downloading.
- A course counts as downloaded only once Chrome has the whole zip on disk.
- Reinstalling the extension no longer wipes saved lectures.
- A course listed under **Saved courses** no longer also shows **Start Download**.
- While the course list loads, the panel shows your saved progress instead of 0%.

## 1.12.1 - 2026-12-24
- **Big courses start again.** Udemy answered "503" when asked for a course with hundreds of lectures at once; the list is now read in pages of 100, and a busy answer is tried again.

## 1.12.0 - 2026-12-23
- **Courses download in background tabs.** Chrome would not load videos in a tab you were not looking at, so with two courses only the front one got its pictures.
- **Start all** (neon green) and **Pause all** (neon orange) moved to the top of the panel.
- The status line shows the **step** each video is on (lecture info, downloading, opening, pictures).
- A request that sends nothing for **30 seconds** is given up and tried again, instead of waiting.

## 1.11.1 - 2026-12-23
- Videos that fail to load are **tried again**, one at a time, and get longer to load.
- If some still have no pictures, the saved progress is **kept**: **Continue Download** reads only those and makes a new zip. Before, the progress was deleted.

## 1.11.0 - 2026-12-23
- Courses under **Also downloading** show the time passed and the estimated time left.
- **Start all** resumes paused and unfinished courses and starts the ones open in Udemy tabs; **Pause all** pauses every running course.

## 1.10.1 - 2026-12-23
- Reloading or updating the extension during a download no longer fills the extension's **Errors** page with "Extension context invalidated".

## 1.10.0 - 2026-12-23
- **Several courses can download at once**, each in its own Udemy tab, with its own progress, Pause and Stop. Turbo's 4 videos are shared between them.

## 1.9.0 - 2026-12-23
- Each course is saved as **one zip**, `Downloads/Udemy Download/<course>.zip`, instead of many separate files.

## 1.8.1 - 2026-12-23
- **Resume** no longer hangs on "Resuming..." when a request from before the pause never answers.

## 1.8.0 - 2026-12-23
- Courses are saved as folders in **Downloads/Udemy Download**, one per course, filling in as lectures finish. This replaces the zip.
- Needs the new **downloads** permission.

## 1.7.0 - 2026-12-23
- **Continue later.** Each finished lecture is saved, so a stopped or interrupted download carries on from there.
- **Saved courses** list with progress, **Continue** and **Remove**.
- **Stop** now keeps progress instead of discarding it.
- A lost internet connection pauses the download instead of skipping lectures.
- **Resume** works from any tab, and right after **Pause**.
- The progress bar now measures all lectures from start to end, and the whole course's percentage is shown large.

## 1.6.1 - 2026-12-22
- Pause and Stop now reach the downloading tab even when another tab is in front, so the clock stops.
- The Paused status is shown in orange.

## 1.6.0 - 2026-12-22
- Faster slide capture: each video's small copy is downloaded once and searched locally, and slide pictures are fetched three at a time. About 1.7x faster on the three lectures compared, with the pictures still at full resolution.

## 1.5.1 - 2026-12-22
- Pausing while videos are being read no longer shows a full progress bar.
- If an older copy is still loaded in the Udemy tab, the panel says how to get the timer back.

## 1.5.0 - 2026-12-22
- A Stop button cancels the download. Nothing is saved; Pause still keeps progress.

## 1.4.0 - 2026-12-22
- The side panel shows the time passed, the estimated time left and the total time taken.

## 1.3.0 - 2026-12-22
- Faster slide capture: slide changes are found in a small version of the video, and only the slides are fetched at full quality.
- Turbo switch: reads 4 videos at once (on by default).

## 1.2.1 - 2026-12-22
- Attached files are now clickable links in the notes and in `_Full.md`.
- Expected cases, such as a copy-protected video, no longer show under Errors on the extensions page.

## 1.2.0 - 2026-12-22

### Added
- Slide notes in the course export: every video lecture becomes a note with each slide picture (up to 1920x1080, embedded in the `.md`), the time it was on screen and what was said then.
- `_skipped.md` lists videos whose slides could not be read, for example DRM-protected ones.
- Unit tests (`node --test test/*.test.ts`).

### Changed
- The popup is now a side panel that stays open while you click elsewhere.
- Every lecture has its own folder inside its chapter.

## 1.1.0 - 2026-11-09
- Lecture resource downloading and faster parallel scraping.

## 1.0.1 - 2026-11-07
- Detect a new course URL and reset the popup.

## 1.0.0 - 2026-11-03
- First WXT release.
