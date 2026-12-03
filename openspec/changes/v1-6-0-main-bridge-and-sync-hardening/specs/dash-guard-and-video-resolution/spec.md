# Spec Delta

## Purpose

Eliminates DASH segment poisoning and blind fallback mismatches across Douyin's For You and Topic feeds by rejecting demuxed media chunks, storing authoritative bridge-derived metadata, removing Strategy 5, and tracking wheel, SPA, and playback transitions.

## ADDED Requirements

### Requirement: DASH demuxed segment rejection and Topic CDN acceptance
The URL filter SHALL reject demuxed DASH video and audio segment paths even when they carry `mime_type=video_mp4`, and SHALL accept valid muxed MP4 URLs hosted on `zjcdn.com` alongside existing Douyin VOD CDN hosts.

#### Scenario: Audio-only or video-only DASH chunk carries mime_type=video_mp4
- **WHEN** a candidate URL path contains `/media-video-` or `/media-audio-` along with `mime_type=video_mp4`
- **THEN** `looksLikeVideoUrl()` returns `false` so demuxed chunks never enter download candidates

#### Scenario: Muxed MP4 URL hosted on zjcdn.com is evaluated
- **WHEN** a candidate URL is a non-DASH MP4 URL on `v3-dy-o.zjcdn.com`
- **THEN** `looksLikeVideoUrl()` returns `true`

### Requirement: Metadata-aware livestream classification
Livestream detection SHALL classify a video as live when authoritative feed or React Fiber metadata reports `isLive === true` or `awemeType === 101`, in addition to page hostname, `/live` path, `srcObject`, and infinite duration checks.

#### Scenario: In-feed or Topic modal livestream card has finite or missing duration metadata
- **WHEN** a `<video>` element is associated with metadata where `isLive === true` or `awemeType === 101`
- **THEN** `isLiveVideo()` returns `true`, direct URL resolution is skipped, `currentUrl` stays `null`, and the floating panel enters `"Stream, Record it!"` mode

### Requirement: Removal of blind Strategy 5 fallback
URL resolution SHALL require an authoritative ID match (`videoUrlMap`, ID-matched `capturedUrls`, or ID/single-video SSR page data) and SHALL NOT fall back to the most recent unrelated entry in `capturedUrls`.

#### Scenario: Active video ID has no ID-matched URL in maps, captured CDN entries, or SSR data
- **WHEN** `resolveUrlForVideo(awemeId)` exhausts ID-matched strategies while `capturedUrls` contains unrelated prefetched URLs
- **THEN** it returns `null` rather than returning the last entry of `capturedUrls`, and triggers a deduplicated `FETCH_DETAIL` lookup when `awemeId` is known and not live

### Requirement: Stale modal URL suppression and async React Fiber synchronization
Video ID extraction SHALL avoid reading stale `?modal_id=` query parameters on feed pages or livestreams, and asynchronous React Fiber probes SHALL discard stale replies via a monotonic sequence guard.

#### Scenario: User scrolls onto a livestream card without data-e2e-vid while URL retains previous modal_id
- **WHEN** the active `<video>` is a livestream or resides on a multi-video feed page while `location.href` still contains `?modal_id=<previous_id>`
- **THEN** DOM fallback does not assign the stale `modal_id` to the active video

#### Scenario: User scrolls rapidly while an earlier React Fiber probe is in flight
- **WHEN** an older `INSPECT_VIDEO` reply arrives after a newer tracking cycle has started or after the active video or its source changed
- **THEN** the tracker discards the stale Fiber reply without overwriting current video state

### Requirement: Forced rescan cache invalidation
A manual rescan command SHALL bypass cached element-to-URL shortcuts and invalidate the active video element's cached ID before re-evaluating DOM, bridge, and network sources.

#### Scenario: User triggers manual rescan after a video state change or unresolved stream
- **WHEN** the content script handles a `rescan` action
- **THEN** `trackVideo({ force: true })` clears `currentUrl`, resets tracked source/ID state, invalidates the element entry in `videoIdCache`, and runs fresh ID and URL resolution

### Requirement: Wheel, playback, SPA, and fallback polling triggers
The video tracker SHALL re-evaluate the active viewport video on passive `wheel` events, `play`/`playing`/`loadedmetadata`/`emptied` media events, bridge `FEED_DATA`/`ROUTE_CHANGE` events, and center-video changes detected during the 500ms interval.

#### Scenario: User navigates For You or Topic via wheel or SPA route change without window.scroll firing
- **WHEN** Douyin transitions slides via `wheel` transforms or switches tabs via `history.pushState`/`replaceState` with zero `window.scroll` events
- **THEN** the tracker detects the route, wheel, media, or center-video change and updates tracked video ID, livestream flag, and download URL automatically
