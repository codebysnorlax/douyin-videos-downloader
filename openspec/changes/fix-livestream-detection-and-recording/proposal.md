# Proposal

## Why

On Douyin livestreams (`live.douyin.com` or in-feed live cards on `www.douyin.com`), `resolveUrlForVideo()` falls through to the blind `capturedUrls` fallback (picking up audio-only tracks, gift clips, `.m3u8` playlists, or prior feed videos), which falsely enables Download and disables Record. Additionally, `updateUI()` lacks a recording guard so live chat DOM mutations clobber `"Recording..."` state, and `content/recorder.js` lacks `mozCaptureStream` support for Firefox, computes a 0ms/negative auto-stop timer when MSE live `duration <= currentTime`, clicks a detached `<a>`, does not guard 0-track streams or empty chunks, and uses the legacy `DV-dd-mm-min-sec` filename format.

## What Changes

- **Audio/non-MP4 filtering & livestream detection (`content/url-utils.js`, `content/tracker.js`)**:
  - Update `looksLikeVideoUrl()` in pure leaf `content/url-utils.js` to reject audio-only and non-direct-MP4 livestream URLs (`mime_type=audio`, `mime=audio`, `/audio/`, and `.m4a`, `.aac`, `.mp3`, `.ogg`, `.wav`, `.m3u8`, `.ts`, `.flv`).
  - Export `isLiveVideo(videoEl, loc)` in `content/url-utils.js` returning `true` for `live.douyin.com`, `/live*` paths, `videoEl.srcObject != null`, or `videoEl.duration === Infinity`.
  - Update `trackVideo()` in `content/tracker.js` to set `state.currentUrl = null` and skip `resolveUrlForVideo()` when `isLiveVideo(bestVideo)` is `true`, leaving regular VOD tracking, `WeakMap` caching, and SSR priority unchanged.
- **Recording UI guard, stream-only detection & timestamp format (`content/ui.js`)**:
  - Add an `if (state.isRecording)` guard at the top of `updateUI()` (right after `if (state.isDownloading)`) so live chat mutations never overwrite `"Stop Recording"`, remove `.dl-panel-animating`, or disable `captureBtn`.
  - Compute `isStreamOnly` using `isLiveVideo(state.currentVideo)` or `blob:` `src`/`currentSrc` for the `"Stream, Record it!"` branch.
  - Update `getFormattedTimestamp(prefix = 'Douyin')` to `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}`.
- **Firefox-compatible livestream recording (`content/recorder.js`)**:
  - Support both `captureStream` and `mozCaptureStream` via `captureFn.call(state.currentVideo)`.
  - Validate `stream.getTracks().length > 0` (showing `"Stream protected / no tracks"` otherwise) and `chunks.length > 0` in `onstop` (showing `"No video data captured"` without triggering a 0-byte download).
  - Fix the auto-stop timer (`stopTimer`, cleared in `onstop`/`catch`): cap finite remaining duration (`> 1000`ms) at `60000`ms and use a `300000`ms (5-minute) ceiling for livestreams (`!Number.isFinite(duration)` or `remaining <= 1000`).
  - Name live recordings `${getFormattedTimestamp('DouyinLive')}.webm` and attach/click/remove the `<a>` element on `document.body`.
- **Bundle & verification (`content/bundle.js`, `tests/unit_tests.js`)**:
  - Rebuild `content/bundle.js` via `node scripts/build.js` and verify `node scripts/build.js --check` passes with an acyclic DAG.
  - Expand `tests/unit_tests.js` and run lint/AMO static scans without modifying `popup.html` or `content/panel.css`.

## Capabilities

### New Capabilities
- `livestream-detection`: Audio-only/non-MP4 URL rejection, livestream detection (`live.douyin.com`, `/live*`, `srcObject`, `Infinity` duration), tracker URL-resolution bypass on livestreams, and `isRecording` / `isStreamOnly` floating panel UI state protection.
- `livestream-recording`: Cross-browser `captureStream`/`mozCaptureStream` recording, 0-track and empty-chunk guards, finite-vs-live auto-stop timer ceilings, `DouyinLive_YYYY-MM-DD_HH-MM-SS.webm` naming, and DOM-attached download triggering.

### Modified Capabilities
<!-- None; openspec/specs/ is currently empty. -->

## Impact

- **Content scripts**: `content/url-utils.js`, `content/tracker.js`, `content/ui.js`, `content/recorder.js`, `content/bundle.js`.
- **Tests**: `tests/unit_tests.js`.
- **Unchanged**: `popup.html`, `content/panel.css`, `popup.js`, `background.js`, `manifest.json` (zero UI edits, zero third-party dependencies).
