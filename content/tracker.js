/**
 * content/tracker.js — Video detection, tracking, and URL resolution.
 */

import { state } from './state.js';
import { refs, updateUI } from './ui.js';
import { videoUrlMap, capturedUrls, collectPerformanceUrls } from './network.js';
import { isLiveVideo } from './url-utils.js';
import {
    getAwemeIdFromVideoElement,
    getVideoUrlFromPageData,
    isFeedPage,
} from './extractor.js';

let lastTrackedVideo = null;
let lastTrackedAwemeId = null;
let lastTrackedSrc = '';

let scrollTimer = null;
let mutationTimer = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let currentAwemeAnimId = 0;
let lastTargetAwemeText = null;

function resetBlobFallbackState() {
    state.blobMessageShown = false;
    if (state.blobTimeout) {
        clearTimeout(state.blobTimeout);
        state.blobTimeout = null;
    }
}

export async function updateAwemeIdAnimated(targetText) {
    if (!refs.awemeIdEl) return;
    if (targetText === lastTargetAwemeText) return;
    lastTargetAwemeText = targetText;

    const animId = ++currentAwemeAnimId;
    const SPEED = 10;
    const PAUSE = 20;

    let labelEl = refs.awemeIdEl.querySelector('.dl-aweme-label');
    let valEl = refs.awemeIdEl.querySelector('.dl-aweme-val');
    if (!labelEl || !valEl) {
        labelEl = document.createElement('span');
        labelEl.className = 'dl-aweme-label';
        labelEl.textContent = 'ID:\u00A0';
        valEl = document.createElement('span');
        valEl.className = 'dl-aweme-val';
        refs.awemeIdEl.replaceChildren(labelEl, valEl);
    }

    const isBlank = !targetText;
    let targetNum = '';
    if (!isBlank) {
        targetNum = targetText.startsWith('ID:') ? targetText.slice(3).trim() : targetText;
    }

    let currentNum = valEl.textContent || '';
    if (currentNum === targetNum && (!isBlank || labelEl.style.display === 'none')) return;

    while (currentNum.length > 0) {
        if (animId !== currentAwemeAnimId) return;
        currentNum = currentNum.slice(0, -1);
        valEl.textContent = currentNum;
        await sleep(SPEED);
    }

    if (animId !== currentAwemeAnimId) return;

    if (isBlank) {
        labelEl.style.display = 'none';
        valEl.textContent = '';
        return;
    }

    labelEl.style.display = '';
    await sleep(PAUSE);

    for (const character of targetNum) {
        if (animId !== currentAwemeAnimId) return;
        currentNum += character;
        valEl.textContent = currentNum;
        await sleep(SPEED);
    }

    if (animId === currentAwemeAnimId) {
        valEl.textContent = targetNum;
    }
}

/**
 * Resolve the best download URL for the active video using ordered strategies:
 *   1. videoUrlMap (authoritative aweme_id -> URLs)
 *   2. capturedUrls matching awemeId (newest-to-oldest)
 *   3. ID-matched SSR page data (getVideoUrlFromPageData(awemeId))
 *   4. Single-video page SSR fallback (!isFeedPage())
 *   5. Last captured CDN URL fallback
 *
 * @param {string|null} awemeId
 * @returns {string|null}
 */
export function resolveUrlForVideo(awemeId) {
    if (awemeId && videoUrlMap.has(awemeId)) {
        return videoUrlMap.get(awemeId)[0];
    }

    if (awemeId && capturedUrls.size > 0) {
        const reverseUrls = Array.from(capturedUrls).reverse();
        for (const url of reverseUrls) {
            if (url.includes(awemeId)) {
                return url;
            }
        }
    }

    if (awemeId) {
        const pageUrl = getVideoUrlFromPageData(awemeId);
        if (pageUrl) return pageUrl;
    }

    if (!isFeedPage()) {
        const pageUrl = getVideoUrlFromPageData(null);
        if (pageUrl) return pageUrl;
    }

    if (capturedUrls.size > 0) {
        const arr = Array.from(capturedUrls);
        return arr[arr.length - 1];
    }

    return null;
}

/**
 * Scan all <video> elements on the page and select the one closest to the
 * vertical centre of the viewport.
 */
export function trackVideo() {
    collectPerformanceUrls({ clear: false });

    const videos = document.querySelectorAll('video');
    let bestVideo = null;
    let bestDistance = Infinity;
    const viewportCenter = window.innerHeight / 2;

    videos.forEach((video) => {
        const rect = video.getBoundingClientRect();
        const visibleTop = Math.max(rect.top, 0);
        const visibleBottom = Math.min(rect.bottom, window.innerHeight);
        const visibleHeight = visibleBottom - visibleTop;

        if (visibleHeight > rect.height * 0.3 && rect.height > 0) {
            const videoCenter = rect.top + rect.height / 2;
            const distance = Math.abs(viewportCenter - videoCenter);
            if (distance < bestDistance) {
                bestDistance = distance;
                bestVideo = video;
            }
        }
    });

    if (bestVideo) {
        const bestSrc = bestVideo.currentSrc || bestVideo.src || '';
        const reuseCached =
            bestVideo === state.currentVideo &&
            !!state.currentUrl &&
            bestSrc === lastTrackedSrc;

        const awemeId = reuseCached
            ? state.currentAwemeId
            : getAwemeIdFromVideoElement(bestVideo);

        const isNewVideo = bestVideo !== state.currentVideo;
        const isNewAwemeId = awemeId !== lastTrackedAwemeId;
        const isNewSrc = bestSrc !== lastTrackedSrc;

        state.currentVideo = bestVideo;
        state.currentAwemeId = awemeId;

        updateAwemeIdAnimated(awemeId ? `ID: ${awemeId}` : 'ID: not found');

        if (isNewVideo || isNewAwemeId || isNewSrc) {
            lastTrackedVideo = bestVideo;
            lastTrackedAwemeId = awemeId;
            lastTrackedSrc = bestSrc;
            state.currentUrl = null;
            resetBlobFallbackState();
        }

        if (isLiveVideo(bestVideo)) {
            state.currentUrl = null;
        } else if (!state.currentUrl) {
            state.currentUrl = resolveUrlForVideo(awemeId);
        }
        updateUI();
    } else if (state.currentVideo || state.currentUrl || lastTrackedVideo || lastTrackedAwemeId) {
        state.currentVideo = null;
        state.currentAwemeId = null;
        state.currentUrl = null;
        lastTrackedVideo = null;
        lastTrackedAwemeId = null;
        lastTrackedSrc = '';
        resetBlobFallbackState();
        updateAwemeIdAnimated('');
        updateUI();
    }
}

/**
 * Attach DOM, window, and Performance Timeline listeners for video tracking.
 */
export function setupListeners() {
    window.addEventListener('scroll', () => {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(trackVideo, 50);
    }, { passive: true });

    document.addEventListener('play', (e) => {
        if (e.target && e.target.tagName === 'VIDEO') trackVideo();
    }, true);

    const ownPanel = document.getElementById('douyin-dl-ui');
    const observer = new MutationObserver((mutations) => {
        const isOwnMutation = mutations.every((m) => ownPanel && ownPanel.contains(m.target));
        if (isOwnMutation) return;

        if (mutationTimer) clearTimeout(mutationTimer);
        mutationTimer = setTimeout(trackVideo, 300);
    });
    if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
    }

    setInterval(() => {
        if (collectPerformanceUrls({ clear: true })) {
            trackVideo();
        }
    }, 500);
}
