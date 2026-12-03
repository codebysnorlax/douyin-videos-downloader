# Proposal

## Why

Live telemetry from Douyin (`www.douyin.com`) shows that **79/100** CDN requests omit `__vid=`, and both video-only (`/media-video-avc1/`) and audio-only (`/media-audio-und-mp4a/`) DASH MSE segments carry `mime_type=video_mp4`, causing `looksLikeVideoUrl()` to accept demuxed chunks and `resolveUrlForVideo()` Strategy 5 (`capturedUrls[last]`) to return wrong prefetched or audio-only URLs (**4/4** in Topic `/jingxuan` and **2/5** in For You). Meanwhile, Douyin's plaintext feed JSON APIs (`tab/feed`, `module/feed`) and non-DOM React Fiber `fiber.return` components (**8/8** hits vs **0/8** on `el.parentElement`) already contain authoritative IDs, livestream flags, and muxed progressive MP4 URLs, while `window.scroll` fires **0** times (`wheelEvents: 8`, `pushState: 1`, `replaceState: 3`) and Card 2 (`Url Found`) in `popup.html` suffers from a stale `reuseCached` lock, an unscoped global `activeVideoState` storage race, and three `recorder.js`/`ui.js` state bugs.

## What Changes

- **Bump extension version (`manifest.json`, `CHANGELOG.md`)**: Update version from `1.5.3` to `1.6.0` (maintaining Firefox MV3 `gecko.strict_min_version: "140.0"` and `gecko_android.strict_min_version: "142.0"`, with no new permissions).
- **Add MAIN-world bridge (`content/main-bridge.js`, `manifest.json`)**:
  - Register standalone `content/main-bridge.js` under `content_scripts` with `"world": "MAIN"` and `"run_at": "document_start"`.
  - Intercept plaintext JSON responses from Douyin feed/detail/search/mix endpoints via read-only `fetch`/`XHR` wrappers and emit origin-verified `window.postMessage` `FEED_DATA` payloads with `awemeId`, `isLive`, and muxed MP4 URLs.
  - Hook `history.pushState`, `history.replaceState`, and `popstate` to emit `ROUTE_CHANGE` events.
  - Handle `INSPECT_VIDEO` requests by walking React Fiber `fiber.return` (up to 15 hops across DOM and non-DOM component fibers) and returning `VIDEO_INFO` (`awemeId`, `awemeType`, `isLive`, muxed URLs).
  - Handle deduplicated same-origin `FETCH_DETAIL` requests for `/aweme/v1/web/aweme/detail/`.
- **DASH filtering & authoritative video resolution (`content/url-utils.js`, `content/network.js`, `content/state.js`, `content/extractor.js`, `content/tracker.js`, `content/index.js`)**:
  - Reject `/media-video-` and `/media-audio-` DASH segments and accept `zjcdn.com` in `looksLikeVideoUrl()`; extend `isLiveVideo(videoEl, loc, meta)` with `meta.isLive === true || meta.awemeType === 101`.
  - Export `videoMetaMap`, `initBridgeListener()`, and `requestVideoFiberInfo()` in `content/network.js`, and `state.currentIsLive` in `content/state.js`.
  - **BREAKING**: Remove `resolveUrlForVideo()` Strategy 5 (`capturedUrls[last]` blind fallback), returning `null` and triggering deduplicated `FETCH_DETAIL` when no ID-matched URL exists.
  - Add `trackVideo({ force })` with `clearVideoIdCache()`, stale `?modal_id=` livestream/feed suppression, async React Fiber race guarding, passive `wheel`, video `playing`/`loadedmetadata`/`emptied`, SPA route/feed bridge triggers, and 500ms center-video change detection.
- **Tab-scoped Popup Card 2 sync (`background.js`, `content/ui.js`, `popup.js`)**:
  - Store `tabState_${tabId}` in `chrome.storage.local` via `background.js` on `videoStatusChanged` and remove it on `tabs.onRemoved`; stop writing unscoped `activeVideoState` in `content/ui.js`.
  - Guard `popup.js` `syncStatus()` with `hasLiveReply` so `tabState_${activeTabId}` cache only pre-populates before live `getStatus`/`videoStatusChanged` replies, add a `1000ms` open-popup `getStatus` poll cleaned up on `unload`/`pagehide`, and wire `rescan` directly to `trackVideo({ force: true })`.
- **Recorder & livestream UI hardening (`content/recorder.js`, `content/ui.js`)**:
  - Reorder `if (state.isRecording)` before `if (!state.currentVideo)` in `captureVideo()`, snapshot `recordedIsLive` and `recordedAwemeId` at capture start for `onstop`, and add `mediaRecorder.onerror` recovery.
  - Suppress `state.blobTimeout` for livestreams in `updateUI()` (`'Live stream'` stays visible without the 2s CDN-change fallback message).
- **Bundle, tests & documentation (`content/bundle.js`, `tests/unit_tests.js`, `CHANGELOG.md`)**:
  - Rebuild `content/bundle.js` via `scripts/build.js` and add automated tests in `tests/unit_tests.js` without modifying `popup.html` or `content/panel.css`.

## Capabilities

### New Capabilities
- `main-world-feed-bridge`: Standalone `MAIN`-world Douyin bridge (`content/main-bridge.js`) providing read-only plaintext feed/detail API interception, SPA route notifications, React Fiber `fiber.return` video inspection, deduplicated detail-API fallback, and origin-checked `window.postMessage` RPC.
- `dash-guard-and-video-resolution`: DASH demuxed stream filtering, `zjcdn.com` support, metadata-aware livestream classification, bridge-backed authoritative `awemeId`/URL maps, removal of Strategy 5 blind fallback, force-rescan cache invalidation, and wheel/SPA/playback tracking triggers.
- `tab-scoped-popup-sync`: Per-tab `tabState_${tabId}` storage lifecycle in `background.js`, removal of unscoped `activeVideoState` writes, and `hasLiveReply`-guarded live/poll Card 2 synchronization in `popup.js` with `popup.html` untouched.
- `livestream-recorder-and-ui-hardening`: Detached-video stop safety, start-time livestream/`awemeId` filename snapshotting, `MediaRecorder.onerror` recovery in `content/recorder.js`, and livestream `blobTimeout` suppression in `content/ui.js` with `content/panel.css` untouched.

### Modified Capabilities
<!-- None; openspec/specs/ is currently empty. -->

## Impact

- **Modified runtime files**: `manifest.json`, `background.js`, `popup.js`, `content/url-utils.js`, `content/state.js`, `content/network.js`, `content/extractor.js`, `content/tracker.js`, `content/ui.js`, `content/recorder.js`, `content/index.js`, `content/bundle.js`.
- **Added runtime file**: `content/main-bridge.js`.
- **Tests & docs**: `tests/unit_tests.js`, `CHANGELOG.md`.
- **Explicitly untouched**: `popup.html`, `content/panel.css` (zero UI edits), no third-party packages, no new manifest permissions.
