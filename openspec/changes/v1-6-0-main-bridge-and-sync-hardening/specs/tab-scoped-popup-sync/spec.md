# Spec Delta

## Purpose

Eliminates cross-tab Card 2 (`Url Found`) state collisions and async cache overwrites in the extension popup by scoping cached video state per tab in `background.js` and prioritizing live tab replies and open-popup polling in `popup.js` without modifying `popup.html`.

## ADDED Requirements

### Requirement: Tab-scoped storage caching in background worker
The background worker SHALL persist `videoStatusChanged` payloads under a per-tab storage key (`tabState_${sender.tab.id}`) when received from a valid tab and SHALL delete that key when the tab closes.

#### Scenario: Content script broadcasts status update from a Douyin tab
- **WHEN** `background.js` receives `{ action: 'videoStatusChanged', ... }` with a non-null `sender.tab.id`
- **THEN** it stores `{ ...payload, tabId: sender.tab.id, timestamp: Date.now() }` under `tabState_${sender.tab.id}` in `chrome.storage.local`

#### Scenario: User closes a Douyin tab
- **WHEN** `chrome.tabs.onRemoved` fires for `tabId`
- **THEN** `background.js` removes `tabState_${tabId}` from `chrome.storage.local`

### Requirement: Removal of unscoped global state writes
The content script UI notifier SHALL emit `videoStatusChanged` via `chrome.runtime.sendMessage` without writing a global unscoped `activeVideoState` key to `chrome.storage.local`.

#### Scenario: Multiple Douyin tabs are open simultaneously
- **WHEN** a background Douyin tab updates its video state via `notifyStatusChange()`
- **THEN** it does not overwrite a shared global `activeVideoState` storage entry

### Requirement: Live-reply precedence and tab-scoped cache pre-paint in popup
The popup SHALL read `tabState_${activeTabId}` only as a pre-paint hint while `hasLiveReply` is `false`, ensuring stale cache reads never overwrite fresher `getStatus`, `rescan`, or `videoStatusChanged` responses.

#### Scenario: Async storage read resolves after live tab response arrives
- **WHEN** `tabs.sendMessage(activeTab.id, { action: 'getStatus' })` resolves first and sets `hasLiveReply = true`, and `storage.local.get` resolves afterward
- **THEN** the stale `tabState_${activeTabId}` callback is ignored and Card 2 retains the live tab state

#### Scenario: Popup opens on an active Douyin tab before live reply resolves
- **WHEN** `tabState_${activeTabId}` exists in storage with age under 120 seconds and `hasLiveReply` is still `false`
- **THEN** Card 2 pre-paints the tab-scoped cached status until the live `getStatus` response arrives

### Requirement: Active-popup live polling and lifecycle cleanup
While open on a Douyin tab, the popup SHALL poll `getStatus` every `1000ms` to keep Card 2 synchronized across rapid transitions and SHALL clear the interval on `unload` and `pagehide` without modifying `popup.html`.

#### Scenario: User scrolls videos while popup stays open
- **WHEN** the popup remains open on a Douyin tab
- **THEN** `popup.js` polls `getStatus` for `activeTabId` every `1000ms` (without spinning the rescan indicator when the URL is unchanged) and stops the timer on `unload` or `pagehide`
