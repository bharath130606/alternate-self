# Alternate Self

Capture a performance today, recreate it later, and compare the two using the original picture and sound. Alternate Self is a static, installable web app with a local media library. It has no accounts or server-side media processing.

## Capture and recreate

- Choose **New recording**, select **Video** or **Audio**, then enable the camera or microphone. Choose devices and a countdown if needed. Start, stop, and review the take. **Save recording** adds it to the library. **Download original** keeps a copy outside the browser.
- Use **Import media** for local recordings. Select multiple files to start a comparison immediately after saving. Import dates default to the files’ modification dates. Edit the dates if they differ from the performance dates.
- Use **Collections** to keep repeated attempts together. The first saved take establishes the original baseline. You can select a preferred baseline or pick any two recordings. **Play progression** plays short excerpts in date order and uses a saved baseline alignment when one exists.
- Select **Recreate** on a recording. Scrub the original to find a reference frame, then adjust its opacity, scale, position, and mirroring over the live camera. Only the camera and microphone feed go into the saved take. After saving, choose **Compare now**.

## Compare

Select two recordings. The earlier recording appears as **Past self**. Use side by side, overlay, split, instant switching, or sequential playback. Switch between **Past voice**, **Present voice**, **Alternate**, and **Mute** without changing the shared playback position. In sequential mode a selected excerpt plays from the past and then from the present. Open playback options for independent volume, frame-approximate stepping, and range looping. Export the displayed frames and dates as a PNG. On supported browsers, playback options can also render a side-by-side clip locally, from the selected range or current position, up to 30 seconds. The clip uses the chosen voice setting and the browser’s supported recording format.

Open **Align moments** to position each source independently. Mark the same word or movement on both tracks, then **Lock alignment**. For example, at a past marker of 4 s and a present marker of 1 s, two seconds of equal-speed playback lands near 6 s and 3 s. The shared timeline covers the overlapping interval. **Suggest from audio** uses the first sustained audible energy as a starting point when decoding succeeds. **Match end moments** adjusts relative pacing explicitly. **Use equal speed** restores the original timing relationship.

## Storage and ownership

Saved originals, collection metadata, and alignment settings live in IndexedDB. Lightweight preferences are stored under an app-specific localStorage key. The offline cache contains application assets. Recordings, audio processing, and still exports stay local. Other people using the same browser profile, and apps on the same web origin, may have access to this data. Hiding previews affects display only.

Use **Storage & backup** to estimate space, request browser persistence, and export a complete library. The collection’s **Manage** menu also exports a single collection. An `.asbackup` file contains a versioned JSON manifest followed by the original media bytes. Each original can also be downloaded separately. Metadata-only JSON includes dates, relationships, preferences and saved alignment, and requires the original files to recover playback.

Choose **Restore a backup** in a fresh or existing profile. The app validates manifest fields, relationships and media lengths before importing. Conflicting identifiers are remapped. Choose **Relink original file** for missing media and select the matching original. Keep complete backups and important originals independently of the browser. Clearing site data, using private browsing, switching hostnames or browser profiles, or losing a device can remove access to browser copies.

## Run or deploy

Serve this directory over HTTPS or localhost. For local testing, run `python3 -m http.server 3000` and open `http://localhost:3000/`. On GitHub Pages, publish the repository root from the chosen branch. All assets use relative paths and the service worker is scoped to the app, so `/alternate-self/` works. Once the app has loaded online and installed its service worker, reopen it offline from the same origin. Browser installation is available where the platform offers it.

WebM with VP8/Opus is preferred for Chromium video capture when supported. Other browser-supported WebM, MP4 and audio recording types are detected at runtime. Common import formats are MP4, WebM, MP3, M4A, WAV and Ogg. A file extension alone does not guarantee codec support. Use HTTPS or localhost for native capture. Mobile browsers can restrict device selection, fullscreen, simultaneous playback, and programmatic volume control. Use sequential playback if the browser interrupts parallel playback. Frame steps approximate 1/30 s and automatic audio suggestions depend on local decoding and the input signal. Video export requires canvas capture, MediaRecorder and Web Audio. Leave the tab visible while rendering. Individual originals and backups keep their existing media types.

## Tests

- `npm test` runs the Node test suite. No dependencies are required.
- `npm run test:browser` runs the Chromium workflows. Start the local server and set `APP_URL=http://localhost:3000/` when serving the repository root. Use Playwright with Chromium and FFmpeg installed. For an isolated Playwright install, run `npm install --prefix .qa playwright` and set `PLAYWRIGHT_MODULE=.qa/node_modules/playwright/index.mjs`. Set `CHROMIUM_PATH` to use system Chromium. The default `APP_URL` exercises the GitHub Pages-style `/alternate-self/` path.
- Browser testing generates original synthetic footage and tones, uses virtual camera and microphone devices, and writes screenshots and timing results under `.qa/`. Browser tests do not use physical devices or real personal media.
