/**
 * content/ui.js — Panel DOM creation, drag, URL-copy, mode toggling, and UI state updates.
 *
 * All visual styles live exclusively in content/panel.css.
 */

import { state } from './state.js';
import { isLiveVideo } from './url-utils.js';

// ── SVG icon builders (createElementNS — no innerHTML, AMO-safe) ──────────────

const SVG_NS = 'http://www.w3.org/2000/svg';

function _svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
}

function _baseSvg(w, h, stroke, sw) {
    return _svgEl('svg', {
        width: w,
        height: h,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke,
        'stroke-width': sw,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
    });
}

function makeIconMinimize() {
    const svg = _baseSvg('14', '14', 'currentColor', '2.2');
    svg.appendChild(_svgEl('path', { d: 'M8 4v4H4M16 4v4h4M8 20v-4H4M16 20v-4h4' }));
    return svg;
}

function makeIconExpand() {
    const svg = _baseSvg('14', '14', 'currentColor', '2.2');
    svg.appendChild(_svgEl('path', { d: 'M4 8V4h4M16 4h4v4M4 16v4h4M20 16v4h-4' }));
    return svg;
}

function makeIconClose() {
    const svg = _baseSvg('13', '13', 'currentColor', '2.2');
    svg.appendChild(_svgEl('line', { x1: '18', y1: '6', x2: '6', y2: '18' }));
    svg.appendChild(_svgEl('line', { x1: '6', y1: '6', x2: '18', y2: '18' }));
    return svg;
}

function makeIconDownload() {
    const svg = _baseSvg('28', '28', '#7B73B9', '2.5');
    svg.setAttribute('class', 'dl-compact-icon');
    svg.appendChild(_svgEl('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }));
    svg.appendChild(_svgEl('polyline', { points: '7 10 12 15 17 10' }));
    svg.appendChild(_svgEl('line', { x1: '12', y1: '15', x2: '12', y2: '3' }));
    return svg;
}

function setIcon(el, iconFn) {
    el.replaceChildren(iconFn());
}

// ── DOM element references ────────────────────────────────────────────────────

export const refs = {
    statusEl: null,
    urlDisplay: null,
    downloadBtn: null,
    compactBtn: null,
    captureBtn: null,
    closeBtn: null,
    toggleBtn: null,
    awemeIdEl: null,
    panel: null,
    ui: null,
    titleEl: null,
};

let lastAutoCopiedUrl = null;
let isCopyingFeedback = false;
let lastFlashedUrl = null;
let dragAbortController = null;

function _flashTitle() {
    if (!refs.titleEl) return;
    refs.titleEl.classList.remove('dl-title-flash');
    void refs.titleEl.offsetWidth;
    refs.titleEl.classList.add('dl-title-flash');
    refs.titleEl.addEventListener('animationend', () => {
        refs.titleEl.classList.remove('dl-title-flash');
    }, { once: true });
}

// ── Mode Toggling & Positioning ───────────────────────────────────────────────

export function toggleUiMode() {
    const nextMode = state.uiMode === 'compact' ? 'expanded' : 'compact';
    setUiMode(nextMode);
}

export function setUiMode(mode) {
    state.uiMode = mode;
    if (!refs.panel) return;

    refs.panel.classList.remove('dl-morphing');
    void refs.panel.offsetWidth;
    refs.panel.classList.add('dl-morphing');
    setTimeout(() => {
        if (refs.panel) refs.panel.classList.remove('dl-morphing');
    }, 400);

    const isCompact = mode === 'compact';
    refs.panel.classList.toggle('dl-compact', isCompact);

    if (refs.toggleBtn) {
        setIcon(refs.toggleBtn, isCompact ? makeIconExpand : makeIconMinimize);
        refs.toggleBtn.title = isCompact ? 'Expand Panel' : 'Compact Panel';
    }

    const toggleCompactBtn = document.getElementById('dl-btn-toggle-compact');
    if (toggleCompactBtn) {
        setIcon(toggleCompactBtn, makeIconExpand);
        toggleCompactBtn.title = 'Expand Panel';
    }

    if (refs.panel.classList.contains('has-been-dragged')) {
        const rect = refs.panel.getBoundingClientRect();
        requestAnimationFrame(() => {
            if (!refs.panel) return;
            const pWidth = refs.panel.offsetWidth;
            const pHeight = refs.panel.offsetHeight;
            let left = parseFloat(refs.panel.style.left) || rect.left;
            let top = parseFloat(refs.panel.style.top) || rect.top;

            left = Math.max(8, Math.min(left, window.innerWidth - pWidth - 8));
            top = Math.max(8, Math.min(top, window.innerHeight - pHeight - 8));

            refs.panel.style.left = left + 'px';
            refs.panel.style.top = top + 'px';
            refs.panel.style.right = 'auto';
        });
    }

    updateUI();

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ uiMode: mode });
    }
}

// ── Panel creation ────────────────────────────────────────────────────────────

function _btn(id, cls, title, iconFn) {
    const b = document.createElement('button');
    b.id = id;
    b.className = cls;
    b.title = title;
    if (iconFn) b.appendChild(iconFn());
    return b;
}

export function createPanel() {
    if (dragAbortController) {
        dragAbortController.abort();
        dragAbortController = null;
    }

    const ui = document.createElement('div');
    ui.id = 'douyin-dl-ui';

    const panel = document.createElement('div');
    panel.id = 'dl-panel';

    panel.appendChild(_btn('dl-btn-toggle', 'dl-btn-icon dl-btn-toggle', 'Compact Panel', makeIconMinimize));
    panel.appendChild(_btn('dl-btn-close', 'dl-btn-icon dl-btn-close', 'Close Panel', makeIconClose));

    // Expanded content
    const expanded = document.createElement('div');
    expanded.className = 'dl-expanded-content';

    const header = document.createElement('div');
    header.className = 'dl-header';

    const titleEl = document.createElement('div');
    titleEl.className = 'dl-title';
    titleEl.id = 'dl-title';
    titleEl.textContent = 'Douyin Downloader';
    header.appendChild(titleEl);

    const statusRow = document.createElement('div');
    statusRow.className = 'dl-status-row';

    const statusEl = document.createElement('div');
    statusEl.id = 'dl-status';
    statusEl.className = 'dl-status scanning';
    statusEl.textContent = 'Scanning for videos...';

    const awemeIdEl = document.createElement('div');
    awemeIdEl.id = 'dl-aweme-id';
    awemeIdEl.className = 'dl-aweme-id';

    const awemeLabel = document.createElement('span');
    awemeLabel.className = 'dl-aweme-label';
    awemeLabel.textContent = 'ID:\u00A0';
    awemeLabel.style.display = 'none';

    const awemeVal = document.createElement('span');
    awemeVal.className = 'dl-aweme-val';

    awemeIdEl.appendChild(awemeLabel);
    awemeIdEl.appendChild(awemeVal);
    statusRow.appendChild(statusEl);
    statusRow.appendChild(awemeIdEl);
    header.appendChild(statusRow);

    const urlDisplay = document.createElement('div');
    urlDisplay.id = 'dl-url-display';
    urlDisplay.className = 'dl-url-display dl-url-hoverable';
    urlDisplay.textContent = 'No video detected';
    header.appendChild(urlDisplay);

    expanded.appendChild(header);

    const btnRow = document.createElement('div');
    btnRow.className = 'dl-btn-row';

    const captureBtn = document.createElement('button');
    captureBtn.id = 'dl-btn-capture';
    captureBtn.className = 'dl-btn dl-btn-record';
    captureBtn.textContent = 'Record current video';

    const downloadBtn = document.createElement('button');
    downloadBtn.id = 'dl-btn-download';
    downloadBtn.className = 'dl-btn dl-btn-download';

    const btnText = document.createElement('span');
    btnText.id = 'dl-btn-text';
    btnText.textContent = 'Download this video';
    downloadBtn.appendChild(btnText);

    btnRow.appendChild(captureBtn);
    btnRow.appendChild(downloadBtn);
    expanded.appendChild(btnRow);
    panel.appendChild(expanded);

    // Compact content
    const compact = document.createElement('div');
    compact.className = 'dl-compact-content';

    const topBar = document.createElement('div');
    topBar.className = 'dl-compact-top-bar';
    topBar.appendChild(_btn('dl-btn-toggle-compact', 'dl-btn-icon dl-btn-toggle-compact', 'Expand Panel', makeIconExpand));
    topBar.appendChild(_btn('dl-btn-close-compact', 'dl-btn-icon dl-btn-close-compact', 'Close Panel', makeIconClose));
    compact.appendChild(topBar);

    const compactBtn = document.createElement('button');
    compactBtn.id = 'dl-compact-btn';
    compactBtn.className = 'dl-compact-btn';
    compactBtn.title = 'Download this video';
    compactBtn.appendChild(makeIconDownload());

    const spinner = document.createElement('div');
    spinner.className = 'dl-compact-spinner';
    spinner.id = 'dl-compact-spinner';
    compactBtn.appendChild(spinner);

    compact.appendChild(compactBtn);
    panel.appendChild(compact);

    ui.appendChild(panel);

    const targetContainer = document.body || document.documentElement;
    if (targetContainer) {
        targetContainer.appendChild(ui);
    } else {
        document.addEventListener('DOMContentLoaded', () => {
            (document.body || document.documentElement).appendChild(ui);
        });
    }

    refs.ui = ui;
    refs.panel = panel;
    refs.titleEl = titleEl;
    refs.statusEl = statusEl;
    refs.urlDisplay = urlDisplay;
    refs.downloadBtn = downloadBtn;
    refs.compactBtn = compactBtn;
    refs.captureBtn = captureBtn;
    refs.closeBtn = panel.querySelector('#dl-btn-close');
    refs.toggleBtn = panel.querySelector('#dl-btn-toggle');
    refs.awemeIdEl = awemeIdEl;

    const handleClose = () => {
        if (refs.panel) refs.panel.style.display = 'none';
    };

    refs.closeBtn.onclick = handleClose;
    const closeCompactBtn = panel.querySelector('#dl-btn-close-compact');
    if (closeCompactBtn) closeCompactBtn.onclick = handleClose;

    refs.toggleBtn.onclick = toggleUiMode;
    const toggleCompactBtn = panel.querySelector('#dl-btn-toggle-compact');
    if (toggleCompactBtn) toggleCompactBtn.onclick = toggleUiMode;

    refs.urlDisplay.onclick = () => {
        const textToCopy = state.currentUrl || refs.urlDisplay.textContent;
        if (
            textToCopy &&
            !textToCopy.startsWith('Checking') &&
            !textToCopy.startsWith('No video') &&
            !textToCopy.startsWith('Copied')
        ) {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(textToCopy).catch(() => {
                    _copyFallback(textToCopy);
                });
            } else {
                _copyFallback(textToCopy);
            }

            isCopyingFeedback = true;
            refs.urlDisplay.textContent = 'Copied link';
            refs.urlDisplay.classList.add('copied-anim');
            setTimeout(() => {
                isCopyingFeedback = false;
                refs.urlDisplay.classList.remove('copied-anim');
                updateUI();
            }, 1000);
        }
    };

    _setupDrag(refs.panel);
}

function _copyFallback(text) {
    try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
    } catch (e) { /* ignore */ }
}

// ── Drag behavior with AbortController cleanup ────────────────────────────────

function _setupDrag(panelEl) {
    if (dragAbortController) {
        dragAbortController.abort();
    }
    dragAbortController = new AbortController();
    const { signal } = dragAbortController;

    let isDragging = false;
    let isMouseDown = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    function startDrag(clientX, clientY, target) {
        if (target.closest('button') || target.id === 'dl-url-display') return;

        isMouseDown = true;
        dragStartX = clientX;
        dragStartY = clientY;

        const rect = panelEl.getBoundingClientRect();
        dragOffsetX = clientX - rect.left;
        dragOffsetY = clientY - rect.top;
    }

    function moveDrag(clientX, clientY) {
        if (!isMouseDown) return;

        const dx = clientX - dragStartX;
        const dy = clientY - dragStartY;

        if (!isDragging && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
            isDragging = true;
            panelEl.classList.add('has-been-dragged');
            const rect = panelEl.getBoundingClientRect();
            panelEl.style.left = rect.left + 'px';
            panelEl.style.top = rect.top + 'px';
            panelEl.style.right = 'auto';
            panelEl.classList.add('dragging');
        }

        if (isDragging) {
            let newX = clientX - dragOffsetX;
            let newY = clientY - dragOffsetY;
            newX = Math.max(0, Math.min(newX, window.innerWidth - panelEl.offsetWidth));
            newY = Math.max(0, Math.min(newY, window.innerHeight - panelEl.offsetHeight));
            panelEl.style.left = newX + 'px';
            panelEl.style.top = newY + 'px';
            panelEl.style.right = 'auto';
        }
    }

    function endDrag() {
        if (isDragging) {
            isDragging = false;
            panelEl.classList.remove('dragging');
        }
        isMouseDown = false;
    }

    panelEl.addEventListener('mousedown', (e) => {
        startDrag(e.clientX, e.clientY, e.target);
    }, { signal });
    document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY), { signal });
    document.addEventListener('mouseup', endDrag, { signal });

    panelEl.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        startDrag(t.clientX, t.clientY, e.target);
    }, { passive: true, signal });

    document.addEventListener('touchmove', (e) => {
        if (!isMouseDown) return;
        const t = e.touches[0];
        moveDrag(t.clientX, t.clientY);
        if (isDragging) e.preventDefault();
    }, { passive: false, signal });

    document.addEventListener('touchend', endDrag, { signal });
}

// ── UI state helpers ──────────────────────────────────────────────────────────

export function resetDownloadBtn() {
    const spinner = document.getElementById('dl-active-spinner');
    if (spinner) spinner.remove();
    const btnText = document.getElementById('dl-btn-text');
    if (btnText) btnText.textContent = 'Download this video';

    if (refs.compactBtn) {
        refs.compactBtn.classList.remove('downloading');
    }
}

let lastBroadcastUrl;
let lastBroadcastVideo;
let lastBroadcastAwemeId;
let lastBroadcastRecording;

export function notifyStatusChange(force = false) {
    const hasVideo = !!state.currentVideo;
    const url = state.currentUrl || null;
    const awemeId = state.currentAwemeId || null;
    const isRecording = !!state.isRecording;

    if (
        !force &&
        url === lastBroadcastUrl &&
        hasVideo === lastBroadcastVideo &&
        awemeId === lastBroadcastAwemeId &&
        isRecording === lastBroadcastRecording
    ) {
        return;
    }

    lastBroadcastUrl = url;
    lastBroadcastVideo = hasVideo;
    lastBroadcastAwemeId = awemeId;
    lastBroadcastRecording = isRecording;

    const payload = { hasVideo, url, awemeId, isRecording };

    try {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({ action: 'videoStatusChanged', ...payload }).catch(() => {});
        }
    } catch (e) { /* ignore */ }

    try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
            chrome.storage.local.set({ activeVideoState: { ...payload, timestamp: Date.now() } });
        }
    } catch (e) { /* ignore */ }
}

export function updateUI() {
    if (state.isDownloading) {
        refs.downloadBtn.disabled = true;
        refs.downloadBtn.style.opacity = '0.8';
        refs.downloadBtn.style.cursor = 'not-allowed';
        const btnText = document.getElementById('dl-btn-text');
        if (btnText) btnText.textContent = 'Downloading...';

        if (refs.downloadBtn && btnText && !document.getElementById('dl-active-spinner')) {
            const spinner = document.createElement('span');
            spinner.className = 'dl-spinner';
            spinner.id = 'dl-active-spinner';
            refs.downloadBtn.insertBefore(spinner, btnText);
        }

        if (refs.compactBtn) {
            refs.compactBtn.disabled = true;
            refs.compactBtn.style.opacity = '0.9';
            refs.compactBtn.style.cursor = 'not-allowed';
            refs.compactBtn.classList.add('downloading');
        }

        if (state.uiMode !== 'compact') {
            refs.panel.classList.add('dl-panel-animating');
        } else {
            refs.panel.classList.remove('dl-panel-animating');
        }

        refs.statusEl.textContent = 'Downloading...';
        return;
    }

    if (state.isRecording) {
        refs.downloadBtn.disabled = true;
        refs.downloadBtn.style.opacity = '0.5';
        refs.downloadBtn.style.cursor = 'not-allowed';

        if (refs.compactBtn) {
            refs.compactBtn.disabled = true;
            refs.compactBtn.style.opacity = '0.5';
            refs.compactBtn.style.cursor = 'not-allowed';
        }

        if (refs.captureBtn) {
            refs.captureBtn.disabled = false;
            refs.captureBtn.style.opacity = '1';
            refs.captureBtn.style.cursor = 'pointer';
            refs.captureBtn.textContent = 'Stop Recording';
            refs.captureBtn.style.backgroundColor = '#8c2d2d';
            refs.captureBtn.style.color = '#ffffff';
        }

        if (state.uiMode !== 'compact') {
            refs.panel.classList.add('dl-panel-animating');
        } else {
            refs.panel.classList.remove('dl-panel-animating');
        }

        refs.statusEl.textContent = 'Recording...';
        refs.statusEl.style.color = '#ff6b6b';
        return;
    }

    resetDownloadBtn();
    refs.panel.classList.remove('dl-panel-animating');

    if (!state.currentVideo) {
        refs.statusEl.textContent = 'Scanning...';
        refs.statusEl.style.color = '#675FA5';
        refs.urlDisplay.classList.remove('dl-text-animate');
        refs.urlDisplay.textContent = 'No video detected';

        refs.downloadBtn.style.opacity = '0.5';
        refs.downloadBtn.style.cursor = 'not-allowed';
        refs.downloadBtn.disabled = true;

        if (refs.compactBtn) {
            refs.compactBtn.style.opacity = '0.5';
            refs.compactBtn.style.cursor = 'not-allowed';
            refs.compactBtn.disabled = true;
        }

        refs.captureBtn.style.opacity = '0.5';
        refs.captureBtn.style.cursor = 'not-allowed';
        refs.captureBtn.disabled = true;
        notifyStatusChange();
        return;
    }

    const isStreamOnly =
        isLiveVideo(state.currentVideo) ||
        Boolean(state.currentVideo.src?.startsWith('blob:')) ||
        Boolean(state.currentVideo.currentSrc?.startsWith('blob:'));
    if (!isStreamOnly && state.blobTimeout) {
        clearTimeout(state.blobTimeout);
        state.blobTimeout = null;
    }

    if (state.currentUrl && !state.currentUrl.startsWith('blob:')) {
        refs.statusEl.classList.remove('scanning');
        refs.statusEl.textContent = 'URL found!';
        refs.statusEl.style.color = '#675FA5';
        if (!isCopyingFeedback) {
            refs.urlDisplay.classList.remove('dl-text-animate');
            refs.urlDisplay.textContent = state.currentUrl;
        }

        refs.downloadBtn.style.opacity = '1';
        refs.downloadBtn.style.cursor = 'pointer';
        refs.downloadBtn.disabled = false;

        if (refs.compactBtn) {
            refs.compactBtn.style.opacity = '1';
            refs.compactBtn.style.cursor = 'pointer';
            refs.compactBtn.disabled = false;
            refs.compactBtn.classList.remove('downloading');
        }

        refs.captureBtn.style.opacity = '0.5';
        refs.captureBtn.style.cursor = 'not-allowed';
        refs.captureBtn.disabled = true;

        if (state.currentUrl !== lastAutoCopiedUrl) {
            chrome.storage.local.get(['autoCopy'], (res) => {
                if (res.autoCopy) {
                    lastAutoCopiedUrl = state.currentUrl;
                    navigator.clipboard.writeText(state.currentUrl).catch(() => {});
                }
            });
        }

        if (state.currentUrl !== lastFlashedUrl) {
            lastFlashedUrl = state.currentUrl;
            _flashTitle();
        }
    } else if (isStreamOnly) {
        refs.statusEl.classList.remove('scanning');
        refs.statusEl.textContent = 'Stream, Record it!';
        refs.statusEl.style.color = '#675FA5';
        if (!isCopyingFeedback) {
            if (state.blobMessageShown) {
                refs.urlDisplay.textContent = 'Douyin have chnage the CDN url Wait for devloper updates';
            } else {
                refs.urlDisplay.classList.remove('dl-text-animate');
                refs.urlDisplay.textContent = state.currentVideo.src || state.currentVideo.currentSrc || 'Live stream';
                if (!state.blobTimeout) {
                    state.blobTimeout = setTimeout(() => {
                        if (refs.urlDisplay) {
                            refs.urlDisplay.classList.add('dl-text-animate');
                            refs.urlDisplay.textContent = 'Douyin have chnage the CDN url Wait for devloper updates';
                        }
                        state.blobTimeout = null;
                        state.blobMessageShown = true;
                    }, 2000);
                }
            }
        }

        refs.downloadBtn.style.opacity = '0.5';
        refs.downloadBtn.style.cursor = 'not-allowed';
        refs.downloadBtn.disabled = true;

        if (refs.compactBtn) {
            refs.compactBtn.style.opacity = '0.5';
            refs.compactBtn.style.cursor = 'not-allowed';
            refs.compactBtn.disabled = true;
        }

        refs.captureBtn.style.opacity = '1';
        refs.captureBtn.style.cursor = 'pointer';
        refs.captureBtn.disabled = false;
    } else {
        refs.statusEl.textContent = 'Scanning...';
        refs.statusEl.style.color = '#675FA5';
        refs.urlDisplay.classList.remove('dl-text-animate');
        refs.urlDisplay.textContent = 'Checking network requests...';

        refs.downloadBtn.style.opacity = '0.5';
        refs.downloadBtn.style.cursor = 'not-allowed';
        refs.downloadBtn.disabled = true;

        if (refs.compactBtn) {
            refs.compactBtn.style.opacity = '0.5';
            refs.compactBtn.style.cursor = 'not-allowed';
            refs.compactBtn.disabled = true;
        }

        refs.captureBtn.style.opacity = '0.5';
        refs.captureBtn.style.cursor = 'not-allowed';
        refs.captureBtn.disabled = true;
    }

    notifyStatusChange();
}

// ── Utility ───────────────────────────────────────────────────────────────────

export function getFormattedTimestamp(prefix = 'Douyin') {
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const sec = String(now.getSeconds()).padStart(2, '0');
    return `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}`;
}
