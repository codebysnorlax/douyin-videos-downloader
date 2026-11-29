/**
 * content/url-utils.js — Pure URL normalization and CDN stream heuristics.
 *
 * Leaf module with zero imports so both network.js and extractor.js can share
 * URL sanitization without creating circular dependencies.
 */

/**
 * Normalize a raw URL string from Douyin's JSON or Performance Timeline data
 * into a plain http/https URL, stripping `&range=` chunk constraints.
 *
 * @param {*} raw
 * @returns {string|null}
 */
export function cleanVideoUrl(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let url = raw;

    if (url.startsWith('https%3A') || url.startsWith('http%3A')) {
        try {
            url = decodeURIComponent(url);
        } catch (e) { /* leave as-is */ }
    }

    url = url.replace(/\\/g, '');
    url = url.split('&range=')[0];

    if (url.startsWith('//')) url = 'https:' + url;
    if (!url.startsWith('http')) return null;

    return url;
}

/**
 * Return true only for URLs that look like a Douyin video stream CDN link.
 *
 * @param {string} url
 * @returns {boolean}
 */
export function looksLikeVideoUrl(url) {
    if (!url) return false;
    const lc = url.toLowerCase();

    if (/\.(png|jpe?g|webp|gif|svg|ico|css|js)(\?|$)/i.test(url)) return false;
    if (lc.includes('/avatar/') || lc.includes('/cover/') || lc.includes('/img/')) return false;

    return (
        lc.includes('douyinvod.com')   ||
        lc.includes('amemv.com')       ||
        lc.includes('ixigua.com')      ||
        lc.includes('toutiao50.com')   ||
        lc.includes('pstatp.com')      ||
        lc.includes('.mp4')            ||
        lc.includes('.m3u8')           ||
        lc.includes('mime_type=video') ||
        lc.includes('mime=video')
    );
}
