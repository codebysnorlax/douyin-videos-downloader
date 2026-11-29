/**
 * content/downloader.js — Browser-native download orchestration and fallback chain.
 */

import { state } from './state.js';
import { refs, updateUI, getFormattedTimestamp } from './ui.js';
import { videoUrlMap } from './network.js';

/**
 * Start the download flow for the currently-tracked video.
 */
export async function downloadVideo() {
    if (state.isDownloading) return;

    if (!state.currentUrl || state.currentUrl.startsWith('blob:')) {
        refs.statusEl.textContent = 'No direct URL available';
        return;
    }

    state.isDownloading = true;
    updateUI();

    const filename = state.currentAwemeId
        ? `Douyin_${state.currentAwemeId}.mp4`
        : `${getFormattedTimestamp()}.mp4`;
    const urlToDownload = state.currentUrl;

    try {
        await fetchDownload(urlToDownload, filename);
    } finally {
        state.isDownloading = false;
        updateUI();
        setTimeout(updateUI, 2000);
    }
}

/**
 * Try to download the video using standard fetch(), falling back to opening
 * the video page or an inline helper tab if all candidate URLs fail.
 *
 * @param {string} url
 * @param {string} filename
 */
async function fetchDownload(url, filename) {
    const awemeId = state.currentAwemeId;

    async function tryUrls(urls) {
        for (let i = 0; i < urls.length; i++) {
            const tryUrl = urls[i];
            const isSameOrigin = tryUrl.includes('www.douyin.com');
            try {
                refs.statusEl.textContent = `Trying ${isSameOrigin ? 'Douyin' : 'CDN'} ${i + 1}/${urls.length}...`;
                const fetchOpts = isSameOrigin
                    ? { credentials: 'include' }
                    : { mode: 'cors', credentials: 'omit' };
                const response = await fetch(tryUrl, fetchOpts);
                if (response.ok) {
                    const blob = await response.blob();
                    if (isValidVideoBlob(blob)) {
                        triggerBlobDownload(blob, filename);
                        refs.statusEl.textContent = 'Download complete!';
                        setTimeout(updateUI, 2000);
                        return true;
                    }
                }
            } catch (e) { /* try next URL */ }
        }
        return false;
    }

    let urlsToTry = [url];
    if (awemeId && videoUrlMap.has(awemeId)) {
        urlsToTry = [...videoUrlMap.get(awemeId)];
        if (!urlsToTry.includes(url)) urlsToTry.unshift(url);
    }

    if (await tryUrls(urlsToTry)) return;

    if (awemeId) {
        refs.statusEl.textContent = 'Opening video page...';
        window.open(`https://www.douyin.com/video/${awemeId}`, '_blank');
        setTimeout(updateUI, 3000);
    } else {
        refs.statusEl.textContent = 'Opening download page...';
        openDownloadTab(url, filename);
        setTimeout(updateUI, 3000);
    }
}

/**
 * Validate that a fetched Blob is a video file rather than an error page or image.
 *
 * @param {Blob} blob
 * @returns {boolean}
 */
export function isValidVideoBlob(blob) {
    if (!blob || blob.size < 10000) return false;
    if (blob.type && blob.type.includes('text/html')) return false;
    if (blob.type && blob.type.startsWith('image/')) return false;
    return true;
}

export function recordDownloadCount() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const todayKey = new Date().toISOString().slice(0, 10);
        chrome.storage.local.get(['downloadCount', 'todayDownloads', 'todayDate'], (res) => {
            const count = (res.downloadCount || 0) + 1;
            const todayCount = (res.todayDate === todayKey ? (res.todayDownloads || 0) : 0) + 1;
            chrome.storage.local.set({
                downloadCount: count,
                todayDownloads: todayCount,
                todayDate: todayKey,
            });
        });
    }
}

/**
 * Trigger a browser file-save for a Blob and revoke the object URL after 5s.
 *
 * @param {Blob}   blob
 * @param {string} filename
 */
export function triggerBlobDownload(blob, filename) {
    recordDownloadCount();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

/**
 * Open a helper tab with an inline HTML page that fetches the video in a clean
 * origin context. Escapes `</` as `<\/` when interpolating JSON literals.
 *
 * @param {string} url
 * @param {string} filename
 */
export function openDownloadTab(url, filename) {
    const safeJson = (val) => JSON.stringify(val).replace(/<\//g, '<\\/');
    const escapedUrl = safeJson(url);
    const escapedFilename = safeJson(filename);

    const html = `<!DOCTYPE html>
<html><head><title>Downloading...</title></head>
<body style="background:#111;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
<div style="text-align:center">
<h2>Downloading video...</h2>
<p id="st">Fetching from CDN...</p>
</div>
<script>
(async()=>{
    const st=document.getElementById('st');
    try{
        const r=await fetch(${escapedUrl},{credentials:'omit'});
        const b=await r.blob();
        if(b.size<1000){st.textContent='Empty response. Right-click the link below and Save As:';
            const a2=document.createElement('a');a2.href=${escapedUrl};a2.textContent='Direct video link';
            a2.style.cssText='color:#6af;display:block;margin-top:20px';document.body.querySelector('div').appendChild(a2);return;}
        const u=URL.createObjectURL(b);
        const a=document.createElement('a');a.href=u;a.download=${escapedFilename};
        document.body.appendChild(a);a.click();
        st.textContent='Download started! You can close this tab.';
        setTimeout(()=>URL.revokeObjectURL(u),5000);
    }catch(e){
        st.textContent='Fetch failed. Right-click the link below and Save As:';
        const a=document.createElement('a');a.href=${escapedUrl};a.textContent='Direct video link';
        a.style.cssText='color:#6af;display:block;margin-top:20px';document.body.querySelector('div').appendChild(a);
    }
})();
<\/script>
</body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    const tabUrl = URL.createObjectURL(blob);
    window.open(tabUrl, '_blank');
    setTimeout(() => URL.revokeObjectURL(tabUrl), 60000);
}