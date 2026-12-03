# Spec Delta

## Purpose

Hardens stream recording lifecycle state and floating-panel livestream status messaging so users can always stop active recordings, preserve accurate output filenames across DOM detachments, recover from recorder errors, and keep livestream status intact without editing `content/panel.css`.

## ADDED Requirements

### Requirement: Stop active recording when video element detaches
The stream recorder SHALL evaluate `state.isRecording` and stop `state.activeMediaRecorder` before validating `state.currentVideo`, ensuring an active recording can always be stopped even if the `<video>` element detaches or leaves the viewport mid-capture.

#### Scenario: Active video element becomes null while recording is in progress
- **WHEN** `captureVideo()` is invoked while `state.isRecording` is `true` and `state.currentVideo` is `null`
- **THEN** `state.activeMediaRecorder.stop()` is called instead of returning early with `"No video to record"`

### Requirement: Start-time capture metadata snapshotting
The stream recorder SHALL snapshot livestream classification (`recordedIsLive`) and video ID (`recordedAwemeId`) when recording starts and use those snapshots in `onstop` to format the output `.webm` filename.

#### Scenario: Video element switches or detaches before recording finishes
- **WHEN** a recording stops after `state.currentVideo` or `state.currentAwemeId` has changed or cleared
- **THEN** `onstop` names the downloaded `.webm` file using the start-time `recordedIsLive` (`DouyinLive_YYYY-MM-DD_HH-MM-SS.webm`) and `recordedAwemeId` (`Douyin_<id>.webm` or `Douyin_YYYY-MM-DD_HH-MM-SS.webm`) snapshots

### Requirement: MediaRecorder asynchronous error recovery
The stream recorder SHALL attach a `mediaRecorder.onerror` handler that resets capture state, updates panel status to `"Recording failed"`, and notifies status listeners so `isRecording` cannot remain stuck.

#### Scenario: Browser emits asynchronous MediaRecorder error mid-stream
- **WHEN** `mediaRecorder.onerror` fires during an active recording session
- **THEN** capture timers and `isRecording` state are reset, `"Recording failed"` is shown in `#ff6b6b`, and `notifyStatusChange()` broadcasts `isRecording: false`

### Requirement: Livestream blob fallback timer suppression
When `updateUI()` handles a stream-only video whose livestream classification is `true`, the floating panel SHALL display `'Live stream'` without scheduling the 2-second CDN-change fallback message timer, while keeping `content/panel.css` unchanged.

#### Scenario: Livestream remains in stream-only mode past 2 seconds
- **WHEN** `updateUI()` runs for a livestream (`isLiveVideo(state.currentVideo, location, { isLive: state.currentIsLive }) === true`)
- **THEN** `refs.urlDisplay` shows `'Live stream'` (or stream source text) and `state.blobTimeout` is NOT started, reserving the 2-second CDN-change fallback message for non-live `blob:` VODs
