/**
 * content/network.js — Performance Timeline video URL capture and shared URL stores.
 *
 * Captures background Web Worker and page CDN media requests via the browser's
 * Performance Timeline API instead of fragile fetch/XHR monkey-patches.
 */

import { cleanVideoUrl, looksLikeVideoUrl } from './url-utils.js';

/**
 * Maps aweme_id (string) -> array of CDN video URLs, best-first.
 */
export const videoUrlMap = new Map();

/**
 * Flat insertion-ordered set of observed CDN video URLs.
 */
export const capturedUrls = new Set();

/**
 * Scan Performance Timeline resource entries for Douyin video CDN URLs and add
 * any new matches to `capturedUrls`. Optionally clears the resource timing
 * buffer to prevent the 150-entry overflow trap on infinite feeds.
 *
 * @param {{ clear?: boolean }} [options]
 * @returns {boolean} True when at least one new CDN URL was added.
 */
export function collectPerformanceUrls({ clear = false } = {}) {
    if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
        return false;
    }

    let foundNew = false;
    try {
        const resources = performance.getEntriesByType('resource');
        for (const r of resources) {
            if (r.name && (r.name.includes('douyinvod') || r.name.includes('video_mp4') || r.name.includes('__vid='))) {
                const cleaned = cleanVideoUrl(r.name);
                if (cleaned && looksLikeVideoUrl(cleaned) && !capturedUrls.has(cleaned)) {
                    capturedUrls.add(cleaned);
                    foundNew = true;
                }
            }
        }
        if (clear && resources.length > 0 && typeof performance.clearResourceTimings === 'function') {
            performance.clearResourceTimings();
        }
    } catch (e) { /* ignore performance API errors */ }

    return foundNew;
}
