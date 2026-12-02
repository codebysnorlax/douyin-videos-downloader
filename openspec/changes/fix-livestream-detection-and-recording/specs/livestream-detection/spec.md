# Spec Delta

## Purpose

Ensures Douyin livestreams and audio-only/playlist URLs are never misclassified as downloadable MP4 videos, and protects active recording UI state from live chat DOM updates without modifying popup or panel stylesheets.

## ADDED Requirements

### Requirement: Audio-only and non-direct-MP4 URL rejection
The URL filter SHALL reject audio-only streams and non-direct-MP4 livestream segment or playlist URLs while continuing to accept direct Douyin MP4 video CDN URLs.

#### Scenario: Audio-only or playlist URL encountered
- **WHEN** a candidate URL contains `mime_type=audio`, `mime=audio`, `/audio/`, or ends with `.m4a`, `.aac`, `.mp3`, `.ogg`, `.wav`, `.m3u8`, `.ts`, or `.flv`
- **THEN** the URL filter returns `false` so it is excluded from captured download URLs

#### Scenario: Direct Douyin MP4 URL encountered
- **WHEN** a candidate URL is a direct Douyin video CDN URL with `mime_type=video_mp4` or `.mp4`
- **THEN** the URL filter returns `true`

### Requirement: Livestream detection and URL-resolution bypass
The tracker SHALL identify livestreams by page host/path (`live.douyin.com` or `/live*`) or video element stream properties (`srcObject != null` or `duration === Infinity`), and SHALL clear the resolved download URL without running URL resolution when a livestream is active.

#### Scenario: User views a livestream on live.douyin.com or /live path
- **WHEN** the active video is on `live.douyin.com` or a `/live` pathname, or has `srcObject != null` or `duration === Infinity`
- **THEN** the tracker sets `currentUrl` to `null` and skips URL resolution so unrelated captured URLs never enable the Download button

#### Scenario: User views a regular non-live VOD
- **WHEN** the active video is not a livestream
- **THEN** standard `WeakMap` ID caching and SSR-prioritized URL resolution proceed unchanged

### Requirement: Stream-only UI mode and active recording UI guard
The floating panel SHALL display `"Stream, Record it!"` with Record enabled and Download disabled for livestreams and `blob:`-backed videos, and SHALL preserve active recording controls and border animation across UI refreshes while `isRecording` is `true`.

#### Scenario: Live chat DOM mutations arrive during active recording
- **WHEN** `updateUI()` runs while a recording session is active (`isRecording === true`)
- **THEN** the panel keeps the capture button enabled as `"Stop Recording"`, keeps download buttons disabled, keeps the animating border active in expanded mode, and returns without overwriting `"Recording..."`

#### Scenario: Livestream or blob stream detected while idle
- **WHEN** `updateUI()` runs for a livestream or `blob:`-sourced video while not downloading or recording
- **THEN** the panel enters `"Stream, Record it!"`, enables recording, and disables direct download buttons
