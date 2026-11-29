/**
 * content/index.js — Content-script entry point.
 */

import { state } from './state.js';
import { refs, createPanel, updateUI, setUiMode, toggleUiMode, notifyStatusChange } from './ui.js';
import { trackVideo, setupListeners, updateAwemeIdAnimated } from './tracker.js';
import { downloadVideo } from './downloader.js';
import { captureVideo } from './recorder.js';
import { videoUrlMap, capturedUrls } from './network.js';

function bindPanelButtons() {
    if (refs.downloadBtn) refs.downloadBtn.onclick = downloadVideo;
    if (refs.compactBtn) {
        refs.compactBtn.onclick = downloadVideo;
        refs.compactBtn.ondblclick = (e) => {
            e.stopPropagation();
            toggleUiMode();
        };
    }
    if (refs.captureBtn) refs.captureBtn.onclick = captureVideo;
}

const existing = document.getElementById('douyin-dl-ui');
if (existing) {
    existing.remove();
}

createPanel();
bindPanelButtons();

chrome.storage.local.get(['uiMode'], (result) => {
    if (result.uiMode) setUiMode(result.uiMode);
});

setupListeners();

setTimeout(() => {
    trackVideo();
    updateUI();
}, 1000);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'togglePanel') {
        const panel = document.getElementById('dl-panel');
        if (message.enabled) {
            if (!panel) {
                createPanel();
                bindPanelButtons();
            } else {
                panel.style.display = '';
            }
            updateUI();
        } else if (panel) {
            panel.style.display = 'none';
        }
    }
    if (message.action === 'download') {
        downloadVideo();
    }
    if (message.action === 'capture') {
        captureVideo();
    }
    if (message.action === 'rescan') {
        trackVideo();
        updateUI();
        notifyStatusChange(true);
        sendResponse({
            hasVideo: !!state.currentVideo,
            url: state.currentUrl,
            awemeId: state.currentAwemeId,
            isRecording: state.isRecording,
        });
        return true;
    }
    if (message.action === 'getStatus') {
        sendResponse({
            hasVideo: !!state.currentVideo,
            url: state.currentUrl,
            awemeId: state.currentAwemeId,
            isRecording: state.isRecording,
        });
        return true;
    }
});

window.dld = {
    download: downloadVideo,
    capture: captureVideo,
    get url() { return state.currentUrl; },
    get video() { return state.currentVideo; },
    get map() { return Object.fromEntries(videoUrlMap); },
    get captured() { return [...capturedUrls]; },
    rescan: trackVideo,
    updateAwemeId: updateAwemeIdAnimated,
    ui: refs.ui,
};
