# Tasks

## 1. Pure Leaf Filtering & Livestream Detection

- [ ] 1.1 Update `content/url-utils.js` (keeping zero imports): reject audio-only (`mime_type=audio`, `mime=audio`, `/audio/`, `.m4a`, `.aac`, `.mp3`, `.ogg`, `.wav`) and non-direct-MP4 livestream URLs (`.m3u8`, `.ts`, `.flv`) in `looksLikeVideoUrl()`, and export `isLiveVideo(videoEl, loc)`; verify via Node unit tests in `tests/unit_tests.js`.
- [ ] 1.2 Update `content/tracker.js` to import `isLiveVideo` from `./url-utils.js`, set `state.currentUrl = null`, and skip `resolveUrlForVideo()` in `trackVideo()` when `isLiveVideo(bestVideo)` is `true` (preserving regular VOD tracking, `WeakMap` caching, and SSR priority); verify via Node unit tests.

## 2. Recording UI Guard, Timestamps & Hardened Recorder

- [ ] 2.1 Update `content/ui.js` to import `isLiveVideo` from `./url-utils.js`, add the `if (state.isRecording)` early-return guard at the top of `updateUI()` (after `state.isDownloading`), use `isStreamOnly` (`isLiveVideo(state.currentVideo)` or `blob:` `src`/`currentSrc`) for `"Stream, Record it!"`, and update `getFormattedTimestamp(prefix = 'Douyin')` to `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}`; verify zero `innerHTML`/`outerHTML` in `content/ui.js`.
- [ ] 2.2 Update `content/recorder.js` to import `isLiveVideo` from `./url-utils.js`, support `captureStream || mozCaptureStream` via `captureFn.call(state.currentVideo)`, validate `stream.getTracks().length > 0` (`"Stream protected / no tracks"`), manage `stopTimer` (`Math.min(remaining, 60000)` for finite `remaining > 1000` else `300000`ms ceiling, cleared in `onstop`/`catch`), guard `chunks.length === 0` (`"No video data captured"`), name live recordings `${getFormattedTimestamp('DouyinLive')}.webm`, and append/click/remove `<a>` on `document.body` with `5000ms` URL revocation; verify via Node unit tests.

## 3. Bundle Build & Verification Gates

- [ ] 3.1 Rebuild `content/bundle.js` via `node scripts/build.js` and verify `node scripts/build.js --check` exits 0 with an acyclic DAG and valid `vm.Script` compilation.
- [ ] 3.2 Update `tests/unit_tests.js` (updating `testRecorderNotifyStatusChange` mocks for `isLiveVideo`, `document.body.appendChild/removeChild`, and `stream.getTracks`) and add tests for: (a) `looksLikeVideoUrl` rejecting audio-only and `.m3u8` URLs while keeping valid Douyin MP4 URLs, (b) `isLiveVideo` returning `true` for `live.douyin.com`, `/live/...`, `Infinity` duration, and `srcObject != null` and `false` for VODs, and (c) `recorder.js` working via `mozCaptureStream`, avoiding 0ms/negative timers on `duration === Infinity` or `duration < currentTime`, and naming livestreams `DouyinLive_YYYY-MM-DD_HH-MM-SS.webm`; run `node tests/unit_tests.js` and confirm all pass.
- [ ] 3.3 Run `eslint` (`no-undef`, `no-unused-vars`, `no-redeclare`) on `content/bundle.js`, `popup.js`, `background.js`, and modular `content/*.js`, run static scan confirming 0 `innerHTML`/`outerHTML`/`eval(`/ `new Function`/`import(` hits in runtime scripts, and verify `git diff -- popup.html content/panel.css` is empty.
