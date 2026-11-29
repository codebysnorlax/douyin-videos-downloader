/**
 * content/extractor.js — URL parsing, React Fiber ID extraction, and SSR data scanning.
 */

import { cleanVideoUrl, looksLikeVideoUrl } from './url-utils.js';
import { videoUrlMap, capturedUrls } from './network.js';

const videoIdCache = new WeakMap();

/**
 * Safely serialize an object to JSON while breaking circular references.
 *
 * @param {*} obj
 * @returns {string|null}
 */
export function safeStringify(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const seen = new Set();
    try {
        return JSON.stringify(obj, (key, value) => {
            if (typeof value === 'object' && value !== null) {
                if (seen.has(value)) return undefined;
                seen.add(value);
            }
            return value;
        });
    } catch (e) {
        return null;
    } finally {
        seen.clear();
    }
}

/**
 * Recursively walk an arbitrary Douyin data object to find a play_addr /
 * playAddr node and return all its url_list entries that look like video URLs.
 *
 * @param {*}      obj
 * @param {number} depth
 * @param {Set}    visited
 * @returns {string[]}
 */
export function extractPlayAddrUrls(obj, depth = 12, visited = new Set()) {
    if (!obj || depth <= 0) return [];
    if (typeof obj !== 'object') return [];

    if (
        (typeof Element !== 'undefined' && obj instanceof Element) ||
        (typeof HTMLDocument !== 'undefined' && obj instanceof HTMLDocument) ||
        (typeof window !== 'undefined' && obj === window)
    ) {
        return [];
    }
    if (visited.has(obj)) return [];
    visited.add(obj);

    const urls = [];

    if (obj.url_list && Array.isArray(obj.url_list)) {
        for (const u of obj.url_list) {
            const cleaned = cleanVideoUrl(u);
            if (cleaned && looksLikeVideoUrl(cleaned)) urls.push(cleaned);
        }
        if (urls.length > 0) return urls;
    }

    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = extractPlayAddrUrls(item, depth - 1, visited);
            if (found.length > 0) urls.push(...found);
        }
    } else {
        const priorityKeys = [
            'play_addr',
            'playAddr',
            'play_addr_h264',
            'video',
            'download_addr',
            'downloadAddr',
        ];
        for (const key of priorityKeys) {
            if (obj[key]) {
                const found = extractPlayAddrUrls(obj[key], depth - 1, visited);
                if (found.length > 0) return found;
            }
        }
        for (const key in obj) {
            if (priorityKeys.includes(key)) continue;
            try {
                const val = obj[key];
                if (val && typeof val === 'object') {
                    const found = extractPlayAddrUrls(val, depth - 1, visited);
                    if (found.length > 0) urls.push(...found);
                }
            } catch (e) { /* skip inaccessible properties */ }
        }
    }
    return urls;
}

/**
 * Walk an object tree looking for an aweme node whose aweme_id / awemeId matches `id`.
 *
 * @param {*}      obj
 * @param {string} id
 * @param {number} depth
 * @param {Set}    visited
 * @returns {object|null}
 */
export function findAwemeById(obj, id, depth = 10, visited = new Set()) {
    if (!obj || depth <= 0 || typeof obj !== 'object') return null;
    if (
        (typeof Element !== 'undefined' && obj instanceof Element) ||
        (typeof window !== 'undefined' && obj === window)
    ) {
        return null;
    }
    if (visited.has(obj)) return null;
    visited.add(obj);

    if ((obj.aweme_id === id || obj.awemeId === id) && (obj.video || obj.play_addr)) {
        return obj;
    }

    if (Array.isArray(obj)) {
        for (const item of obj) {
            const found = findAwemeById(item, id, depth - 1, visited);
            if (found) return found;
        }
    } else {
        for (const key in obj) {
            try {
                const val = obj[key];
                if (val && typeof val === 'object') {
                    const found = findAwemeById(val, id, depth - 1, visited);
                    if (found) return found;
                }
            } catch (e) { /* skip inaccessible */ }
        }
    }
    return null;
}

/**
 * Parse aweme_id from the current page URL.
 *
 * @returns {string|null}
 */
export function getAwemeIdFromPageUrl() {
    const m =
        location.href.match(/\/video\/(\d+)/) ||
        location.href.match(/modal_id=(\d+)/);
    return m ? m[1] : null;
}

/**
 * Return true when the current page shows a scrollable multi-video feed.
 *
 * @returns {boolean}
 */
export function isFeedPage() {
    if (document.querySelectorAll('video').length > 1) return true;
    const path = location.pathname;
    return (
        path === '/' ||
        path.startsWith('/discover') ||
        path.startsWith('/follow') ||
        path.startsWith('/recommend')
    );
}

/**
 * Walk up the DOM ancestry and React Fiber props of a <video> element to find
 * its authoritative aweme_id. Caches only authoritative IDs keyed by
 * (videoEl -> { id, src }) and invalidates whenever currentSrc || src changes.
 *
 * @param {HTMLVideoElement} videoEl
 * @returns {string|null}
 */
export function getAwemeIdFromVideoElement(videoEl) {
    if (!videoEl) return null;

    const currentSrc = videoEl.currentSrc || videoEl.src || '';
    const cached = videoIdCache.get(videoEl);
    if (cached && cached.src === currentSrc) {
        return cached.id;
    }

    let el = videoEl;
    let fallbackId = null;

    function searchReactProps(obj, depth, visited) {
        if (!obj || typeof obj !== 'object' || depth > 6) return null;
        if (visited.has(obj)) return null;
        visited.add(obj);

        let foundId = null;
        if (typeof obj.aweme_id === 'string' && obj.aweme_id.length > 15) foundId = obj.aweme_id;
        else if (typeof obj.awemeId === 'string' && obj.awemeId.length > 15) foundId = obj.awemeId;

        if (foundId) {
            const urls = extractPlayAddrUrls(obj, 5, new Set());
            if (urls && urls.length > 0) {
                videoUrlMap.set(foundId, urls);
            }
            return foundId;
        }

        for (const k in obj) {
            if (k === 'children' || k.startsWith('_')) continue;
            try {
                const res = searchReactProps(obj[k], depth + 1, visited);
                if (res) return res;
            } catch (e) { /* skip inaccessible */ }
        }
        return null;
    }

    const bodyEl = typeof document !== 'undefined' ? document.body : null;

    for (let i = 0; i < 20 && el && el !== bodyEl; i++) {
        if (el.dataset && el.dataset.e2eVid && !fallbackId) fallbackId = el.dataset.e2eVid;
        if (el.className && typeof el.className === 'string' && !fallbackId) {
            const m = el.className.match(/video_(\d{15,})/);
            if (m) fallbackId = m[1];
        }

        try {
            const reactKey = Object.keys(el).find(
                (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')
            );
            if (reactKey && el[reactKey]) {
                const fiber = el[reactKey];
                const realId = searchReactProps(fiber.memoizedProps, 0, new Set());
                if (realId) {
                    videoIdCache.set(videoEl, { id: realId, src: currentSrc });
                    return realId;
                }

                // Single-pass circular-safe serialization shared by digit & fallback URL scans
                const propStr = safeStringify(fiber.memoizedProps);
                if (propStr) {
                    const numbers = propStr.match(/\b\d{18,20}\b/g);
                    if (numbers && capturedUrls.size > 0) {
                        const reverseUrls = Array.from(capturedUrls).reverse();
                        for (const url of reverseUrls) {
                            for (const num of numbers) {
                                if (url.includes(num)) {
                                    videoIdCache.set(videoEl, { id: num, src: currentSrc });
                                    return num;
                                }
                            }
                        }
                    }

                    if (fallbackId) {
                        const urlRegex = /https?(?:%3A|:)(?:\/|%2F|\\\/){2}[^\s"'\\]+(?:douyinvod|ixigua|byteimg|volces)[^\s"'\\]+/gi;
                        const matches = propStr.match(urlRegex);
                        if (matches) {
                            const validUrls = [];
                            for (const u of matches) {
                                const cleaned = cleanVideoUrl(u);
                                if (cleaned && looksLikeVideoUrl(cleaned) && !validUrls.includes(cleaned)) {
                                    validUrls.push(cleaned);
                                }
                            }
                            if (validUrls.length > 0) {
                                videoUrlMap.set(fallbackId, validUrls);
                                return fallbackId;
                            }
                        }
                    }
                }
            }
        } catch (e) { /* skip inaccessible fiber */ }

        el = el.parentElement;
    }

    // Never cache null or unverified data-e2e-vid fallbackId
    return fallbackId;
}

/**
 * Scan SSR data sources baked into the page to find the CDN download URL
 * for the given aweme_id (or for the only video on a single-video page).
 *
 * @param {string|null} targetAwemeId
 * @returns {string|null}
 */
export function getVideoUrlFromPageData(targetAwemeId) {
    const awemeId = targetAwemeId || getAwemeIdFromPageUrl();
    const allPlayUrls = [];

    function searchDataSource(data) {
        if (!data) return null;
        if (awemeId) {
            const matching = findAwemeById(data, awemeId);
            if (matching) {
                const urls = extractPlayAddrUrls(matching);
                if (urls.length > 0) return urls[0];
            }
            return null;
        }
        const urls = extractPlayAddrUrls(data);
        return urls.length > 0 ? urls[0] : null;
    }

    try {
        const el = document.getElementById('RENDER_DATA');
        if (el) {
            const raw = el.textContent || el.innerText || '';
            const data = JSON.parse(decodeURIComponent(raw));
            const result = searchDataSource(data);
            if (result) return result;
            if (!awemeId) allPlayUrls.push(...extractPlayAddrUrls(data));
        }
    } catch (e) { /* skip malformed JSON */ }

    try {
        if (window._ROUTER_DATA) {
            const result = searchDataSource(window._ROUTER_DATA);
            if (result) return result;
            if (!awemeId) allPlayUrls.push(...extractPlayAddrUrls(window._ROUTER_DATA));
        }
    } catch (e) { /* skip */ }

    const ssrGlobals = [
        window._SSR_HYDRATED_DATA,
        window.__INITIAL_STATE__,
        window.__DATA__,
        window.render_data,
    ];
    for (const data of ssrGlobals) {
        if (!data) continue;
        try {
            const result = searchDataSource(data);
            if (result) return result;
            if (!awemeId) allPlayUrls.push(...extractPlayAddrUrls(data));
        } catch (e) { /* skip */ }
    }

    try {
        const scripts = document.querySelectorAll('script[type="application/json"], script:not([src])');
        for (const script of scripts) {
            if (script.id === 'RENDER_DATA') continue;
            const text = script.textContent || '';
            if (!text.includes('play_addr') && !text.includes('playAddr') && !text.includes('url_list')) continue;
            try {
                const data = JSON.parse(text.startsWith('%') ? decodeURIComponent(text) : text);
                const result = searchDataSource(data);
                if (result) return result;
                if (!awemeId) allPlayUrls.push(...extractPlayAddrUrls(data));
            } catch (e) { /* skip */ }
        }
    } catch (e) { /* skip */ }

    return allPlayUrls.length > 0 ? allPlayUrls[0] : null;
}
