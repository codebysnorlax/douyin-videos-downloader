# Spec Delta

## Purpose

Provides reliable Firefox-compatible livestream and stream-only WebM recording with track validation, non-zero auto-stop timers, empty-chunk protection, and standardized timestamped filenames.

## ADDED Requirements

### Requirement: Cross-browser stream capture and track validation
The recorder SHALL support both `captureStream` and `mozCaptureStream` bound to the active video element, and SHALL abort cleanly if the resulting stream has zero media tracks.

#### Scenario: Firefox provides mozCaptureStream instead of captureStream
- **WHEN** the active video element exposes `mozCaptureStream` and not `captureStream`
- **THEN** the recorder invokes `mozCaptureStream` with the video element as `this` and starts recording

#### Scenario: Captured stream contains zero tracks
- **WHEN** the captured stream lacks `getTracks()` or returns an empty track list
- **THEN** the recorder resets recording state, displays `"Stream protected / no tracks"`, and notifies status listeners without starting `MediaRecorder`

### Requirement: Livestream-safe auto-stop timer ceiling
The recorder SHALL clear any pending auto-stop timer on stop or error, cap finite remaining durations (`> 1000`ms) at `60000`ms, and apply a `300000`ms ceiling when duration is non-finite or remaining time is `<= 1000`ms.

#### Scenario: Recording a livestream with Infinity or MSE buffered duration
- **WHEN** recording starts on a video whose `duration` is `Infinity`, `NaN`, or `<= currentTime + 1`
- **THEN** the auto-stop timer schedules at `300000`ms instead of `0`ms or a negative delay

#### Scenario: Recording a finite VOD clip
- **WHEN** recording starts on a video with finite remaining duration greater than `1000`ms
- **THEN** the auto-stop timer schedules at `Math.min((duration - currentTime) * 1000, 60000)`

### Requirement: Empty-chunk guard, DOM-attached download, and standardized filenames
The recorder SHALL suppress 0-byte downloads when no chunks were captured, format timestamps as `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}` (using `DouyinLive` for livestreams), and trigger WebM saves via a DOM-attached anchor with deferred URL revocation.

#### Scenario: MediaRecorder stops with zero captured chunks
- **WHEN** `MediaRecorder` stops and zero data chunks were recorded
- **THEN** the recorder resets state, displays `"No video data captured"`, notifies status listeners, and does not trigger a file download or increment counters

#### Scenario: Livestream recording saves successfully
- **WHEN** `MediaRecorder` stops with captured chunks while recording a livestream
- **THEN** the recorder saves `DouyinLive_YYYY-MM-DD_HH-MM-SS.webm` via an anchor appended to `document.body`, revokes the object URL after `5000`ms, increments download counters, resets UI, and notifies status listeners
