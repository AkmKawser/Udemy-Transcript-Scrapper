# Udemy Transcript Scrapper (Browser Extension)

A lightweight Manifest V3 browser extension built with [WXT](https://wxt.dev/) and TypeScript that extracts course transcripts, article lectures, and coding exercises directly from Udemy as clean Markdown (`.md`) files packed into one zip per course in your Downloads folder.

---

## 📌 Features

- **Direct API & DOM Extraction**: Captures accurate transcripts and lecture text directly within your authenticated browser session without external bots or credentials.
- **Lecture Resource Downloading**: Automatically downloads attached lecture resources (PDFs, ZIPs, source code files, slides, and external links) and organizes them inside each chapter folder of the zip.
- **Fast Concurrent Scraping**: Uses parallel worker pools and bulk preloaded metadata for rapid course extraction.
- **Slide notes**: every video lecture becomes a note with each slide picture (up to 1920x1080), the time it was on screen and what was said then. Built for handing to an AI model that recreates the slides.
- **Pause, Resume and Stop**: nothing downloaded is lost. Stopping, closing the tab or losing the connection keeps each finished lecture.
- **Saved courses**: your past downloads are listed with their progress; ready to **Continue** later, even after a restart or after downloading other courses. **Remove** deletes a course's saved progress.
- **Turbo**: reads 4 videos at once. Turn it off if your computer or connection struggles.
- **Timer**: time passed and estimated time left while downloading, then the total.
- **Side panel**: stays open while you click elsewhere or switch tabs.
- **Markdown Formatting**: Converts HTML articles, transcripts, and code blocks into clean, structured Markdown.
- **One-click course export**: **Start Download** saves the whole course as `Downloads/Udemy Download/<course>.zip`: one folder per lecture, plus a merged text-only `_Full.md`.
- **Zero Configuration**: No `.env` or API tokens required—runs directly in your browser.
- **Cross-Browser Support**: Built for Chromium browsers (Chrome, Edge, Brave) and Firefox.

---

## 📸 Screenshots

All screenshots use a made-up demo course.

### The side panel

| Ready | Downloading |
|:---:|:---:|
| <img src="docs/screenshots/panel-ready.png" width="360" alt="Side panel ready to start, with the Turbo switch and Start Download button"> | <img src="docs/screenshots/panel-running.png" width="360" alt="Side panel while downloading, with time passed, time left, Pause and Stop"> |
| One click on **Start Download**. **Turbo** reads 4 videos at once. | Time passed, estimated time left, **Pause** and **Stop**. |

| Paused | Finished |
|:---:|:---:|
| <img src="docs/screenshots/panel-paused.png" width="360" alt="Side panel paused, with Resume and Stop"> | <img src="docs/screenshots/panel-done.png" width="360" alt="Side panel after finishing, with the total time and Download Again"> |
| **Resume** where you left off, or **Stop** and continue another time. | Total time taken, and a note about videos without slides. |

### Saved courses

<p align="center"><img src="docs/screenshots/panel-saved.png" width="360" alt="Saved courses list under a running download, with Continue and Remove buttons"></p>

Progress is kept in the browser's storage for udemy.com, so clearing that site's data removes it. A video that was only partly read starts again from its beginning.

### A video lecture's note

Each slide with the time it was on screen and what was said, followed by the lecture's attached files as links. This is how the `.md` file looks in a Markdown viewer.

<p align="center"><img src="docs/screenshots/lecture-note.png" width="640" alt="A lecture note with three slides, their times and transcript, and two attached files"></p>

### Inside the zip

One folder per chapter and lecture, with attached files beside the note.

<p align="center"><img src="docs/screenshots/folder-layout.png" width="640" alt="Folders and files inside a course zip"></p>

---

## 📁 Project Structure

```text
├── dist/                                 # Compiled extension builds & release zip files
│   ├── chrome-mv3/                       # Unpacked Chrome MV3 extension (load in chrome://extensions)
│   └── udemy-transcript-scrapper-1.12.2-chrome.zip # Packaged release zip
├── src/                                  # Extension source code
│   ├── assets/                           # Extension icons and graphics
│   ├── entrypoints/                      # Side panel UI, background worker, and content script
│   │   ├── background.ts                 # Background service worker for CORS-free resource fetching
│   │   ├── content.ts                    # Content script for page DOM / API interactions
│   │   └── sidepanel/                    # Extension side panel interface (HTML, TS, CSS)
│   └── utils/                            # Core utilities
│       ├── capture-controller.ts         # Reads slides from a lecture video
│       ├── slide-capture.ts              # Slide detection and transcript matching
│       ├── course-folder.ts              # Names the zip under Downloads/Udemy Download
│       ├── zip-stream.ts                 # Builds the course zip
│       ├── file-generator.ts             # Course notes and folder layout
│       ├── helpers.ts                    # DOM and text formatting helpers
│       ├── html-to-markdown.ts           # HTML to Markdown converter
│       ├── storage.ts                    # Extension state management
│       ├── types.ts                      # TypeScript type definitions
│       └── udemy-api.ts                  # Udemy internal API client
├── test/                                 # Unit tests
├── docs/                                 # Design notes
├── CHANGELOG.md
├── LICENSE
├── .gitattributes
├── .gitignore
├── package.json
├── tsconfig.json
└── wxt.config.ts                         # WXT framework configuration
```

---

## 🚀 Development & Building

### 1. Prerequisites

- **Node.js 18+** or **Bun** installed on your system.

---

### 2. Install Dependencies

```bash
npm install
```

---

### 3. Local Development

Start the live-reloading extension development server:

```bash
# Chrome / Chromium
npm run dev

# Firefox
npm run dev:firefox
```

---

### 4. Build for Production

Generate production-ready extension builds:

```bash
# Type check and tests (tests need Node 22.18+)
npm run compile
npm test

# Build Chrome MV3 (dist/chrome-mv3)
npm run build

# Build Firefox MV3 (dist/firefox-mv3)
npm run build:firefox
```

---

### 5. Create Release Zip Archives

Package the extension into ready-to-publish `.zip` files for Web Store distribution or GitHub Releases:

```bash
# Chrome zip (dist/udemy-transcript-scrapper-1.12.2-chrome.zip)
npm run zip

# Firefox zip (dist/udemy-transcript-scrapper-1.12.2-firefox.zip)
npm run zip:firefox
```

---

## 📦 How to Install the Extension (Step-by-Step)

You can install this extension directly into any Chromium-based browser (**Google Chrome**, **Brave**, **Microsoft Edge**, **Opera**, or **Vivaldi**) in just a few minutes using **Developer Mode**.

---

### Method A: Install from a Release ZIP (Recommended for Users)

1. **Download the Release ZIP**:
   - Go to the [Releases](https://github.com/AkmKawser/Udemy-Transcript-Scrapper/releases) page.
   - Download the latest `udemy-transcript-scrapper-1.12.2-chrome.zip`.
2. **Extract the ZIP file**:
   - Right-click the downloaded `.zip` file and select **Extract All...** (or unpack it using 7-Zip / WinRAR).
   - Extract it to a permanent folder on your computer (e.g. `Documents/Extensions/udemy-transcript-scrapper`).
   > ⚠️ **Important**: Do not delete or move this folder after installing, as the browser loads the extension files directly from here.
3. **Open Browser Extensions Page**:
   - In your browser's address bar, type the following and press Enter:
     - **Google Chrome**: `chrome://extensions`
     - **Brave Browser**: `brave://extensions`
     - **Microsoft Edge**: `edge://extensions`
4. **Enable Developer Mode**:
   - Look in the **top-right corner** of the Extensions page.
   - Toggle the switch labeled **Developer mode** to **ON**.
5. **Load the Extension**:
   - Three new buttons will appear in the top-left corner: **Load unpacked**, **Pack extension**, and **Update**.
   - Click **Load unpacked**.
   - In the file selection dialog, browse to and select the extracted folder (make sure to select the folder containing `manifest.json`).
6. **Pin the Extension**:
   - Click the puzzle-piece icon (🧩) in the top-right toolbar of your browser.
   - Find **Udemy Transcript Scrapper** and click the **Pin** icon (📌) to keep it visible in your toolbar.

---

### Method B: Install by Building from Source Code (For Developers)

If you have cloned this repository locally, you can build and load the unpacked extension in seconds:

1. **Open your terminal** in the repository root directory:
   ```bash
   cd Udemy-Transcript-Scrapper
   ```
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Build the extension**:
   ```bash
   npm run build
   ```
   This generates the production-ready extension inside the `dist/chrome-mv3/` directory.
4. **Load into Browser**:
   - Navigate to `chrome://extensions/`.
   - Enable **Developer mode** (top-right toggle).
   - Click **Load unpacked**.
   - Select the `dist/chrome-mv3` folder inside this project.
5. **Pin and Use**:
   - Click the extension icon in your browser toolbar while viewing any Udemy course!

---

### 💡 How to Use the Extension on Udemy:

1. Log in at [Udemy.com](https://www.udemy.com) and open any enrolled course's lecture player (`https://www.udemy.com/course/.../learn/lecture/...`).
2. Click the **Udemy Transcript Scrapper** icon. A side panel opens.
3. Click **Start Download**. Keep the Udemy tab open until it finishes; you can use other tabs meanwhile. To download another course at the same time, open it in a second tab and press **Start Download** there. **Start all** and **Pause all** do this for every course at once. **Pause** and **Resume** are available while it runs; **Stop** ends it and keeps the finished lectures, so you can continue later from **Saved courses**.

Slides are the slowest part, so a long course still takes a while and takes a lot of disk space. The zip is written when the whole course is done. Each finished lecture is also written to `Downloads/Udemy Download/_Backup/<course>/` (Chrome may ask once to allow multiple downloads). To bring them back, open any lecture, press **Restore from backup** and pick every file in that folder. Delete the folder yourself when you no longer need it. Saved lectures stay in the browser after the download (a large course can take tens of GB). **Remove** in the panel frees that space; it does not delete the zips in your Downloads folder.

### What is inside a course zip

```text
Downloads/Udemy Download/Course.zip
├── 01_Chapter/
│   ├── 01_Lecture/
│   │   └── 01_Lecture.md      # slides with times, pictures and words
│   └── 02_Article/
│       └── 02_Article.md
├── Course_Full.md             # all text, no pictures
└── _skipped.md                # only if some videos had no slides
```

A video note looks like this (pictures are embedded at the bottom of the same file):

```markdown
## Slide 3 (0:07 – 0:16)

![Slide 3][image-3]

The sentences spoken while this slide was on screen.
```

### Limits and responsible use

- DRM-protected videos are not bypassed. Their transcripts are still saved and they are listed in `_skipped.md`.
- Embedded pictures show in most Markdown viewers; some AI tools ignore them.
- Use it for your own study of courses you are enrolled in. Do not share or publish course content.

---

### 🔄 How to Update the Extension:

When a new version is released:
1. Re-run `npm run build` (or replace the files in your unpacked folder with the new release files).
2. Go back to `chrome://extensions/`.
3. Locate **Udemy Transcript Scrapper** and click the circular **Reload** icon (🔄).

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).
