# Design

## Context

See `proposal.md` for root causes. The content script uses a strictly acyclic 9-module DAG compiled into `content/bundle.js` via `scripts/build.js`, where `content/url-utils.js` is a pure leaf module with zero imports. Adding `isLiveVideo()` to `content/url-utils.js` allows `tracker.js`, `ui.js`, and `recorder.js` to share identical livestream classification without introducing any circular imports.

## Goals / Non-Goals

**Goals:**
- Prevent livestreams and audio-only/playlist URLs from triggering Download mode.
- Protect active recording UI state from live chat DOM mutation refreshes.
- Support Firefox `mozCaptureStream`, track/chunk validation, safe live auto-stop timers, DOM-attached WebM saving, and `DouyinLive_YYYY-MM-DD_HH-MM-SS.webm` filenames.

**Non-Goals:**
- Modifying `popup.html`, `content/panel.css`, `popup.js`, `background.js`, or `manifest.json`.
- Adding any third-party `npm` packages or modifying `scripts/build.js` behavior beyond rebuilding `content/bundle.js`.

## Decisions

### 1. Pure Leaf Filtering & Livestream Classification (`content/url-utils.js`)
- **Decision:**
  - In `looksLikeVideoUrl(url)`, add an early rejection check before CDN hostname matching: return `false` if `lc.includes('mime_type=audio')`, `lc.includes('mime=audio')`, `lc.includes('/audio/')`, or `/\.(m4a|aac|mp3|ogg|wav|m3u8|ts|flv)(\?|$)/i.test(url)`.
  - Export `isLiveVideo(videoEl, loc = typeof location !== 'undefined' ? location : null)` returning `true` when `loc && (loc.hostname === 'live.douyin.com' || loc.pathname.startsWith('/live'))` OR `Boolean(videoEl && (videoEl.srcObject != null || videoEl.duration === Infinity))`.
- **Rationale:** Keeping `isLiveVideo` in leaf `url-utils.js` with an injectable `loc` parameter preserves the acyclic DAG and makes unit testing trivial without mutating `global.location`.

### 2. Tracker Bypass & Recording UI Guard (`content/tracker.js`, `content/ui.js`)
- **Decision:**
  - In `trackVideo()`, if `isLiveVideo(bestVideo)` is `true`, set `state.currentUrl = null` and skip `resolveUrlForVideo()`.
  - In `updateUI()`, right after `if (state.isDownloading) { ... return; }`, add `if (state.isRecording)` which keeps `refs.captureBtn` enabled (`"Stop Recording"`, `#8c2d2d` / `#ffffff`), keeps `refs.downloadBtn` and `refs.compactBtn` disabled, keeps `.dl-panel-animating` active when `state.uiMode !== 'compact'`, and returns early.
  - Compute `const isStreamOnly = isLiveVideo(state.currentVideo) || Boolean(state.currentVideo.src?.startsWith('blob:')) || Boolean(state.currentVideo.currentSrc?.startsWith('blob:'));` for the `"Stream, Record it!"` branch.
  - Update `getFormattedTimestamp(prefix = 'Douyin')` to `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}` (zero-padded).
- **Rationale:** Stops `MutationObserver` ticks from live chat from resetting `"Recording..."` UI, and ensures livestreams without `blob:` `src` (e.g., `srcObject` or `Infinity` duration) still enter `"Stream, Record it!"`.

### 3. Hardened Recorder Lifecycle (`content/recorder.js`)
- **Decision:**
  - Resolve `const captureFn = state.currentVideo.captureStream || state.currentVideo.mozCaptureStream;` and invoke `captureFn.call(state.currentVideo)`.
  - Verify `stream && typeof stream.getTracks === 'function' && stream.getTracks().length > 0`; otherwise reset recording state/UI, set status `"Stream protected / no tracks"`, and call `notifyStatusChange()`.
  - Manage `let stopTimer = null;` (cleared in both `onstop` and `catch`). Compute `remaining = (state.currentVideo.duration - state.currentVideo.currentTime) * 1000`. If `Number.isFinite(state.currentVideo.duration) && remaining > 1000`, set `maxTime = Math.min(remaining, 60000)`; otherwise set `maxTime = 300000` (5-minute livestream ceiling).
  - In `onstop`: if `chunks.length === 0`, reset recording state/UI, set status `"No video data captured"`, and call `notifyStatusChange()` without saving. Otherwise format filename via `isLiveVideo(state.currentVideo) ? `${getFormattedTimestamp('DouyinLive')}.webm` : (state.currentAwemeId ? `Douyin_${state.currentAwemeId}.webm` : `${getFormattedTimestamp()}.webm`)`, append `<a>` to `document.body`, click, remove, revoke URL after `5000ms`, call `recordDownloadCount()`, reset UI/state, and call `notifyStatusChange()`.
- **Rationale:** Fixes Firefox `mozCaptureStream` compatibility, prevents instant 0ms stops on MSE live streams where `duration <= currentTime`, avoids Firefox ignoring clicks on detached `<a>` elements, and avoids saving empty 0-byte WebM files.

## Risks / Trade-offs

- **5-minute livestream auto-stop ceiling (`300000`ms)** -> Long livestreams auto-stop at 5 minutes to bound in-memory `chunks` size; users can click Record again to capture subsequent segments.
- **Rejecting `.m3u8` / `.ts` / `.flv` in `looksLikeVideoUrl`** -> Disables direct-URL download for HLS/FLV streams (which browser `fetch()` cannot save as a single playable `.mp4` anyway), routing them cleanly to `"Stream, Record it!"`.
