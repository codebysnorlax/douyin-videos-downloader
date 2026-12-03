# Changelog

<details open>
<summary><h2>[1.5.3] - 2026-12-03</h2></summary>

### Fixed & Improved

- **Livestream Detection & Audio Filtering**: Rejected audio-only (`mime_type=audio`, `mime=audio`, `/audio/`, `.m4a`, `.aac`, `.mp3`, `.ogg`, `.wav`) and playlist/segment (`.m3u8`, `.ts`, `.flv`) URLs in `looksLikeVideoUrl()`, added `isLiveVideo()`, and bypassed `resolveUrlForVideo()` on livestreams so Record mode stays active.
- **Recording UI Guard & Timestamps**: Added an early `state.isRecording` guard in `updateUI()` so live chat DOM mutations never clobber `"Recording..."` state, and updated fallback timestamps to `Douyin_YYYY-MM-DD_HH-MM-SS` / `DouyinLive_YYYY-MM-DD_HH-MM-SS`.
- **Firefox Livestream Recording**: Added `mozCaptureStream` fallback, 0-track and empty-chunk guards, a `300000`ms (5-minute) auto-stop ceiling for livestreams, and DOM-attached `<a>` WebM download triggering.

</details>

<details>
<summary><h2>[1.5.2] - 2026-11-29</h2></summary>

### Changed & Optimized

- **Single-Source Content Script Pipeline**: Reorganized `content/*.js` into a strictly acyclic 9-module DAG (`content/url-utils.js` split, `content/loader.js` removed) compiled deterministically into `content/bundle.js` via `scripts/build.js` (`--check` drift verification + `vm.Script` syntax check).
- **Recycled-Element-Safe Video ID Caching**: Added `WeakMap<HTMLVideoElement, { id, src }>` caching in `content/extractor.js` for authoritative IDs only (invalidated on `currentSrc || src` change; decoy `data-e2e-vid` attributes never cached), plus a safe `trackVideo()` short-circuit and single-pass circular-safe `safeStringify()`.
- **Event-Driven Popup Sync & Multi-Tab Isolation**: Removed 800ms polling in `popup.js`, broadcast recording transitions from `content/recorder.js`, and isolated `videoStatusChanged` and `activeVideoState` updates to the active Douyin tab.

### Fixed & Hardened

- **Popup Section Divider Visibility**: Changed `.section-heading-rule` height from `0.6px` to `1px` in `popup.html` so horizontal lines next to `controls & preferences` and `Important Information` render reliably on 1x DPI displays.
- **SSR Priority & AMO Compliance**: Prioritized ID-matched SSR extraction over blind `capturedUrls` fallback, replaced `innerHTML = ""` with `replaceChildren()` in `updateAwemeIdAnimated()`, and reset blob fallback state on video switches and viewport exits.
- **Download & Recorder Hardening**: Removed broken `fetchAwemeDetail()` / Round 2 `originalFetch` paths and Tampermonkey `GM_*` shims, added download re-entrancy guard, deferred `URL.revokeObjectURL()` by 5000ms in `recorder.js`, and escaped `</` in `openDownloadTab()`.
- **Background & Manifest Hygiene**: Removed unused download handlers from `background.js`, dropped unused `"downloads"` permission, narrowed `web_accessible_resources.resources` to `["icons/*", "assets/*"]`, and added `"*://douyin.com/*"` for local font loading.

</details>

<details>
<summary><h2>[1.5.1] - 2026-10-16</h2></summary>

### Added

- Redesigned popup dashboard with dark theme, local Poppins typography, live stats, and animated action buttons.
- Live scroll synchronization via `videoStatusChanged` and `activeVideoState` storage hydration, plus rescan arc spin feedback.
- Right-to-left backspace and typewriter ID animation in the in-page floating panel.

</details>

<details>
<summary><h2>[1.4.0] - 2026-09-29</h2></summary>

### Fixed

- **Critical Blob URL Extraction Failure**: Resolved an issue where the extension failed to detect the real video URL and continuously fell back to `blob:` URLs due to major architectural changes on Douyin's end.

### Technical Details (Douyin Anti-Scraping Mechanisms & Fixes)

Douyin introduced several sophisticated anti-scraping traps. Here is how they were systematically bypassed:

1. **The Web Worker Bypass**
    - **Problem**: Douyin moved video chunk fetching to a hidden background Web Worker. This completely blinded our `window.fetch` and `XMLHttpRequest` monkey-patch interceptors.
    - **Fix**: Replaced brittle network monkey-patching with a `Performance Timeline` wiretap that polls `performance.getEntriesByType("resource")` every 500ms to catch all background traffic.

2. **The Buffer Overflow Trap**
    - **Problem**: The browser's Performance Timeline has a hard limit of 150 items. Douyin's endless scrolling flooded this buffer with avatars, metrics, and images within seconds. Once full, the browser silently stopped recording new video URLs, causing the extension to re-download old videos.
    - **Fix**: Implemented `performance.clearResourceTimings()` after each 500ms poll to constantly empty the browser's buffer, ensuring new chunks are always captured.

3. **Decoy IDs & Obfuscation**
    - **Problem**: Douyin stripped the real `aweme_id` from standard HTML elements and replaced it with a fake decoy ID (`e2eVid`).
    - **Fix**: Built a recursive DOM traverser that climbs the DOM tree and extracts the true 19-digit IDs directly out of Douyin's hidden React memory (`__reactFiber$`).

4. **The Circular Reference Trap**
    - **Problem**: Douyin intentionally injected circular reference loops into their React Fiber nodes. Any standard script attempting to read the memory using `JSON.stringify` would instantly crash and extract 0 numbers.
    - **Fix**: Wrote a custom `safeStringifier` that tracks circular loops using a `Set`, safely cuts them, and successfully rips the numbers out of memory without crashing.

5. **The Feed State Cache Match Failure**
    - **Problem**: Douyin's React memory caches the entire infinite feed history. Old video IDs were falsely cross-referencing with old network URLs in memory, causing the extension to lock onto the previous video instead of the one currently on screen.
    - **Fix**: Flipped the mathematical cross-reference engine into reverse. It now scans the captured URL array newest-to-oldest, guaranteeing it maps the active React ID to the most recently fetched network URL.

6. **Chunked Range Downloads**
    - **Problem**: The extracted CDN URLs sometimes contained range constraints (e.g. `&range=0-500000`), causing only partial video fragments to download.
    - **Fix**: Added an automatic query-string sanitizer to strip `&range=` constraints from the final URL, forcing a full video download.

</details>
