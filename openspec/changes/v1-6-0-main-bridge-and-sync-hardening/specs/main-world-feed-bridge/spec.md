# Spec Delta

## Purpose

Provides an isolated-boundary-safe MAIN-world page bridge on Douyin that intercepts plaintext feed and detail APIs, observes SPA navigation, inspects React Fiber video components, and exchanges origin-checked structured messages with the extension content script.

## ADDED Requirements

### Requirement: MAIN-world script registration and idempotent initialization
The extension manifest SHALL register a standalone MAIN-world script at `document_start` for Douyin hosts without adding permissions, and the script SHALL guard against duplicate execution when injected more than once.

#### Scenario: Extension loads on a Douyin page
- **WHEN** the browser opens `douyin.com` or any subdomain matching the manifest content script rules
- **THEN** `content/main-bridge.js` executes in the page `MAIN` world at `document_start` with zero additional manifest permissions

#### Scenario: Bridge script is evaluated a second time on the same document
- **WHEN** the MAIN-world bridge script executes while its installation marker is already present on `window`
- **THEN** the second invocation exits immediately without wrapping APIs or registering duplicate listeners

### Requirement: Origin-verified structured-clone messaging channel
All messages exchanged between the MAIN-world bridge and the isolated content script SHALL use `window.postMessage` restricted to `window.location.origin` with strict `event.source === window` and `event.origin === window.location.origin` validation.

#### Scenario: Cross-origin or foreign-source window message received
- **WHEN** a `message` event arrives whose `source` is not `window` or whose `origin` differs from `window.location.origin`
- **THEN** both the MAIN-world bridge and the content-script bridge listener discard the message without processing

#### Scenario: Firefox XrayWrapper compatibility preserved
- **WHEN** structured data payloads pass from the MAIN world to the isolated content script in Firefox MV3
- **THEN** payloads are transmitted via structured-clone `window.postMessage` rather than `CustomEvent.detail` objects

### Requirement: Plaintext feed and detail API interception
The MAIN-world bridge SHALL passively read plaintext JSON responses from Douyin feed, search, mix, and detail HTTP endpoints across both `fetch` and `XMLHttpRequest` without blocking or altering page requests.

#### Scenario: For You or Topic feed JSON arrives via XHR or fetch
- **WHEN** Douyin receives a JSON response from `/aweme/v1/web/tab/feed/`, `/aweme/v2/web/module/feed/`, `/aweme/v1/web/aweme/detail/`, `/aweme/v1/web/aweme/post/`, `/aweme/v1/web/general/search/`, `/aweme/v1/web/search/item/`, or `/aweme/v1/web/mix/aweme/`
- **THEN** the bridge parses `aweme_list`, `preload_awemes`, `aweme_detail`, and `data` entries and posts a `FEED_DATA` message containing each item's `awemeId`, `isLive` flag, and non-DASH muxed MP4 URLs ordered from highest bitrate

#### Scenario: Response contains demuxed DASH or non-JSON content
- **WHEN** an intercepted payload is non-JSON/binary or contains segment URLs matching `/media-video-` or `/media-audio-`
- **THEN** non-JSON payloads are safely ignored and demuxed DASH segment URLs are excluded from extracted `FEED_DATA` URLs

### Requirement: SPA route change notification
The MAIN-world bridge SHALL detect client-side route transitions across `history.pushState`, `history.replaceState`, and `popstate` and notify the content script immediately.

#### Scenario: User switches between For You and Topic or opens a modal video
- **WHEN** Douyin updates the browser location via `history.pushState`, `history.replaceState`, or browser `popstate`
- **THEN** the bridge posts a `ROUTE_CHANGE` message with the updated `href` to the content script

### Requirement: React Fiber ancestor video inspection
Upon receiving an `INSPECT_VIDEO` request, the MAIN-world bridge SHALL locate the tagged `<video>` element and traverse React Fiber `fiber.return` ancestors up to 15 hops across both DOM and non-DOM component fibers to extract authoritative video metadata.

#### Scenario: Active video metadata resides on non-DOM React component fibers
- **WHEN** the content script tags a `<video>` element with a probe token and sends `INSPECT_VIDEO`
- **THEN** the bridge walks `fiber.return` up to 15 hops prioritizing `xgplayerConfig.awemeInfo`, `xgplayerConfig.definition.list`, `item`, `slideData`, and `aweme` props/state and replies with `VIDEO_INFO` containing `awemeId`, `awemeType`, `isLive`, and muxed MP4 URLs

#### Scenario: Probe token does not match any element or has invalid characters
- **WHEN** an `INSPECT_VIDEO` message has a non-alphanumeric `requestId` or no matching element exists
- **THEN** the bridge safely replies with empty/null `VIDEO_INFO` fields without throwing

### Requirement: Deduplicated detail-API fallback lookup
When asked to resolve a missing VOD URL via `FETCH_DETAIL`, the MAIN-world bridge SHALL perform at most one same-origin detail-API request per `awemeId`.

#### Scenario: Unresolved VOD ID requests detail metadata once
- **WHEN** the content script sends `FETCH_DETAIL` for a valid numeric `awemeId` not previously fetched
- **THEN** the bridge fetches `/aweme/v1/web/aweme/detail/` once with `credentials: 'include'` and posts extracted `FEED_DATA` back to the content script, ignoring duplicate `FETCH_DETAIL` requests for the same `awemeId`
