/**
 * background.js — Douyin Video Downloader service worker.
 *
 * Cleans up deprecated local storage state on extension install/update.
 */

chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.remove('showPanel');
});
