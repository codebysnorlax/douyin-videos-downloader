# Design

## Context

See `proposal.md` for root causes and telemetry findings. The extension runs on Firefox Manifest V3 (`gecko >= 140.0`, `gecko_android >= 142.0`) with zero external dependencies, strict Mozilla AMO static rules (no `innerHTML`/`outerHTML`/`eval`/`new Function`/dynamic `import()`/inline `<script>`), and zero edits permitted to `popup.html` or `content/panel.css`.

The isolated content script (`content/bundle.js`) is deterministically bundled from an acyclic module DAG (`scripts/build.js` starting at `content/index.js`). Any new shared state or bridge receiver must preserve that strictly acyclic DAG, while the page-context `MAIN`-world bridge (`content/main-bridge.js`) executes independently at `document_start` outside `content/bundle.js`.

## Goals / Non-Goals

**Goals:**
- Intercept plaintext Douyin feed/detail/search/mix JSON APIs (`tab/feed`, `module/feed`, `detail`, `post`, `search`, `mix`) and React Fiber `fiber.return` component trees in `MAIN` world, passing sanitized data to the isolated content script via Firefox-safe `window.postMessage`.
- Eliminate demuxed DASH segment (`/media-video-`, `/media-audio-`) and blind Strategy 5 (`capturedUrls[last]`) poisoning across both For You (`/?recommend=1`) and Topic (`/jingxuan`) feeds.
- Detect Douyin's wheel/transform slide transitions, SPA `pushState`/`replaceState`/`popstate` navigation, and media lifecycle changes without relying on `window.scroll`.
- Eliminate cross-tab and async cache races in Popup Card 2 (`Url Found`) and fix detached-stop, filename-snapshot, `onerror`, and livestream `blobTimeout` bugs in `content/recorder.js` and `content/ui.js`.

**Non-Goals:**
- Modifying `popup.html` or `content/panel.css`.
- Muxing separate DASH audio + video streams client-side (plaintext feed/detail APIs and `xgplayerConfig.definition.list` already supply progressive muxed MP4 URLs).
- Introducing third-party packages, `npm`, or extra `manifest.json` permissions.

## Decisions

### 1. Standalone MAIN-World Bridge & Firefox-Safe `window.postMessage` RPC (`manifest.json`, `content/main-bridge.js`)
- **Decision:** Register `content/main-bridge.js` as a second `content_scripts` entry in `manifest.json` using `"matches": ["*://*.douyin.com/*", "*://douyin.com/*"]`, `"world": "MAIN"`, and `"run_at": "document_start"`. Guard initialization with `Symbol.for('dld.mainBridgeInstalled')` on `window`. Use `window.postMessage(payload, window.location.origin)` with strict `event.source === window && event.origin === window.location.origin` validation for all RPC messages (`FEED_DATA`, `ROUTE_CHANGE`, `INSPECT_VIDEO` -> `VIDEO_INFO`, `FETCH_DETAIL`).
- **Alternatives considered:**
  - *Injecting inline `<script>` or `CustomEvent.detail`*: Inline scripts violate CSP/AMO rules; `CustomEvent.detail` with nested objects triggers Firefox XrayWrapper permission errors across worlds, whereas `window.postMessage` uses structured clone cleanly.
- **Key implementation invariants:**
  - `fetch` wrapper reads `response.clone().text()` only on matching API URLs with JSON/text/empty `content-type` so streaming video buffers are never cloned.
  - `XMLHttpRequest` wrapper stores `{ method, url }` in a `WeakMap` and reads `responseText` (when `!responseType || responseType === 'text'`) or `response` (when `responseType === 'json'`) inside a `load` listener, never throwing on `arraybuffer` protobuf responses.
  - Feed extractor gathers items from `aweme_list`, `preload_awemes`, `aweme_detail`, and `data` (unwrapping `aweme_info` / `aweme_mix_info`), orders `video.bit_rate` highest-first, falls back to `play_addr.url_list` / `play_addr_h264.url_list`, normalizes `https://`, and drops any URL containing `/media-video-` or `/media-audio-`.
  - React Fiber walker searches `video[data-dld-probe="<requestId>"]` (validating `/^[a-zA-Z0-9_-]+$/` before selector construction), walks `fiber = fiber.return` up to 15 hops checking both `memoizedProps` and React Hook `memoizedState` chains (with a `WeakSet` cycle guard), and prioritizes `xgplayerConfig.awemeInfo`, `xgplayerConfig.definition.list`, `item`, `slideData`, `aweme`, and `root` over `swiper.data` / `playlist_info.playlist` arrays so neighboring/prefetched slides cannot hijack the active video's `awemeId`.
  - `FETCH_DETAIL` validates numeric `awemeId` (`/^\d{15,21}$/`) and deduplicates requests via an in-memory `Set` per page lifecycle.

### 2. Preserve Strictly Acyclic DAG Across `network.js`, `extractor.js`, and `tracker.js`
- **Decision:** Keep `content/network.js` importing ONLY `./url-utils.js` (never `./extractor.js`).
  - `content/url-utils.js`: Reject `/media-video-` and `/media-audio-` in `looksLikeVideoUrl()`, accept `zjcdn.com`, and extend `isLiveVideo(videoEl, loc, meta = null)` to return `true` when `meta && (meta.isLive === true || meta.awemeType === 101)`.
  - `content/network.js`: Export `videoMetaMap` alongside `videoUrlMap` and `capturedUrls`; implement `initBridgeListener(onUpdate)` and `requestVideoFiberInfo(videoEl)` (managing pending probe promises with a ~150ms timeout and cleaning up `data-dld-probe`, plus updating `videoUrlMap`/`videoMetaMap` directly on `FEED_DATA`/`VIDEO_INFO`) and `requestDetailFallback(awemeId)`.
  - `content/extractor.js`: Keep importing `./url-utils.js` and `./network.js`; export `clearVideoIdCache(videoEl)` and `cacheAuthoritativeVideoId(videoEl, awemeId)`; update `isFeedPage()` to include `/jingxuan` and `/channel` (and `?modal_id=` when multiple `<video>` elements exist); suppress `location.href` `?modal_id=` DOM fallback whenever `isLiveVideo(videoEl)` or `isFeedPage()` is true.
  - `content/state.js`: Add `currentIsLive: false`.
- **Rationale:** Having `network.js` import `extractor.js` would create a cycle (`extractor.js -> network.js -> extractor.js`) rejected by `scripts/build.js`. Returning `{ awemeId, awemeType, isLive, urls }` from `requestVideoFiberInfo()` to `tracker.js` preserves a clean DAG (`url-utils.js` & `state.js` -> `network.js` -> `extractor.js` -> `tracker.js` -> `index.js`).

### 3. Strategy 5 Removal, Force Rescan, Async Race Guard & Multi-Trigger Tracking (`content/tracker.js`, `content/index.js`)
- **Decision:**
  - Delete Strategy 5 (`capturedUrls[arr.length - 1]`) from `resolveUrlForVideo(awemeId)`. If Strategies 1–4 find no ID-matched URL, return `null` (and trigger deduplicated `FETCH_DETAIL` when `awemeId` is known and `!state.currentIsLive`).
  - Update `trackVideo({ force = false } = {})`: when `force === true` (wired from `rescan` in `content/index.js`), bypass `reuseCached`, reset `state.currentUrl`, `lastTrackedSrc`, `lastTrackedAwemeId`, and call `clearVideoIdCache(bestVideo)`.
  - Invoke `requestVideoFiberInfo(bestVideo)` asynchronously (skipping redundant probes for the same `(bestVideo, bestSrc)` when an authoritative Fiber result was already received unless `force === true`), guarded by a monotonic `fiberProbeSeq` counter and verifying `bestVideo === state.currentVideo` and matching `currentSrc || src` before applying `awemeId`, `state.currentIsLive`, `cacheAuthoritativeVideoId()`, `resolveUrlForVideo()`, and `updateUI()`.
  - Add passive `wheel` (120ms debounce), capture-phase `playing`/`loadedmetadata`/`emptied` listeners on `document`, bridge `FEED_DATA`/`ROUTE_CHANGE` callbacks via `initBridgeListener()`, and center-video `(bestVideo, bestSrc)` drift detection in the 500ms interval.
- **Alternatives considered:**
  - *Keeping Strategy 5 behind a delay*: Rejected because Topic feeds stream demuxed DASH chunks (`__vid: null`) 100% of the time and For You prefetches future `__vid`s ahead, guaranteeing wrong-video downloads whenever Strategy 5 is allowed.

### 4. Tab-Scoped Storage & Live-Precedence Popup Sync (`background.js`, `content/ui.js`, `popup.js`)
- **Decision:**
  - `background.js`: Persist `tabState_${sender.tab.id}` (containing `{ hasVideo, url, awemeId, isRecording, tabId, timestamp }`) in `chrome.storage.local` whenever `videoStatusChanged` arrives with `sender.tab?.id != null`; remove `tabState_${tabId}` on `chrome.tabs.onRemoved`; remove legacy `activeVideoState` alongside `showPanel` in `onInstalled`.
  - `content/ui.js`: Remove `chrome.storage.local.set({ activeVideoState: ... })` from `notifyStatusChange()` and rely solely on `chrome.runtime.sendMessage({ action: 'videoStatusChanged', ...payload })`.
  - `popup.js`: Introduce `let hasLiveReply = false;` reset inside `syncStatus()`. Pre-paint from `tabState_${activeTab.id}` (age < 120s) only while `!hasLiveReply`. Mark `hasLiveReply = true` on valid `getStatus`, `rescan`, or `videoStatusChanged` (`sender.tab?.id === activeTabId`) replies. Remove `changes.activeVideoState` from `storage.onChanged`. Add a `1000ms` `setInterval` polling `getStatus` while open (cleared on `window` `unload` and `pagehide`); `applyStatus()` already guards `triggerRescanAnimation()` on `status.url !== lastRenderedUrl`, preventing spurious spins.

### 5. Recorder & Livestream UI Hardening (`content/recorder.js`, `content/ui.js`)
- **Decision:**
  - `content/recorder.js`: Move `if (state.isRecording) { ... stop(); return; }` above `if (!state.currentVideo)`. Snapshot `recordedIsLive = isLiveVideo(state.currentVideo, location, { isLive: state.currentIsLive })` and `recordedAwemeId = state.currentAwemeId` before `mediaRecorder.start(1000)`, use those snapshots in `onstop`, and attach `mediaRecorder.onerror` calling `resetCaptureState()`, setting `'Recording failed'` (`#ff6b6b`), and invoking `notifyStatusChange()`.
  - `content/ui.js`: Inside the `isStreamOnly` branch of `updateUI()`, compute `const isLive = isLiveVideo(state.currentVideo, location, { isLive: state.currentIsLive });`. When `isLive` is true, clear any existing `state.blobTimeout`, keep `refs.urlDisplay.textContent = 'Live stream'`, and do not start the 2-second CDN-change fallback timer.

## Risks / Trade-offs

- **Unresolved VODs remain in `"Scanning..."` / `"Checking network requests..."` until API/Fiber URL arrives** -> Eliminates silent/wrong-video downloads (Strategy 5); mitigated by intercepting `tab/feed`, `module/feed`, `detail`, `post`, `search`, `mix`, React Fiber `xgplayerConfig`, and deduplicated `FETCH_DETAIL` fallback.
- **Douyin DOM/player updates changing `xgplayerConfig` property paths** -> `INSPECT_VIDEO` checks multiple candidate prop names (`xgplayerConfig.awemeInfo`, `xgplayerConfig.definition.list`, `item`, `slideData`, `aweme`) and falls back gracefully to `FEED_DATA` API cache + Performance Timeline `__vid=` matching.
- **VM unit-test isolation (`tests/unit_tests.js`)** -> Tests load stripped ES modules inside Node `vm` contexts where `window.postMessage` / `chrome.tabs` may be absent; `network.js`, `tracker.js`, and `popup.js` must guard optional browser globals cleanly so existing and new Node tests run deterministically without a browser.
