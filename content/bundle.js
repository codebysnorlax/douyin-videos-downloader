(() => {
  "use strict";

  // content/state.js
  /**
   * content/state.js — Shared mutable state for the Douyin Video Downloader.
   */
  const state = {
      /**
       * The <video> element that is currently centred / most-visible in the
       * viewport. null when no video is detected on the page.
       */
      currentVideo: null,

      /**
       * The resolved Douyin video ID (aweme_id) for the active video.
       */
      currentAwemeId: null,

      /**
       * The resolved CDN download URL for the active video (always https://).
       * Never a blob: URL — those cannot be downloaded directly.
       */
      currentUrl: null,

      /**
       * True while a MediaRecorder session is actively capturing video.
       */
      isRecording: false,

      /**
       * Reference to the running MediaRecorder instance.
       */
      activeMediaRecorder: null,

      /**
       * True while a video download is in progress.
       */
      isDownloading: false,

      /**
       * Current panel layout mode: 'expanded' or 'compact'.
       */
      uiMode: 'expanded',

      /**
       * True after the delayed blob-fallback message has been shown for the active video.
       */
      blobMessageShown: false,

      /**
       * Timer handle for the delayed blob-fallback message.
       */
      blobTimeout: null,
  };

  // content/url-utils.js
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
  function cleanVideoUrl(raw) {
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
  function looksLikeVideoUrl(url) {
      if (!url) return false;
      const lc = url.toLowerCase();

      if (/\.(png|jpe?g|webp|gif|svg|ico|css|js)(\?|$)/i.test(url)) return false;
      if (lc.includes('/avatar/') || lc.includes('/cover/') || lc.includes('/img/')) return false;
      if (
          lc.includes('mime_type=audio') ||
          lc.includes('mime=audio') ||
          lc.includes('/audio/') ||
          /\.(m4a|aac|mp3|ogg|wav|m3u8|ts|flv)(\?|$)/i.test(url)
      ) {
          return false;
      }

      return (
          lc.includes('douyinvod.com')   ||
          lc.includes('amemv.com')       ||
          lc.includes('ixigua.com')      ||
          lc.includes('toutiao50.com')   ||
          lc.includes('pstatp.com')      ||
          lc.includes('.mp4')            ||
          lc.includes('mime_type=video') ||
          lc.includes('mime=video')
      );
  }

  /**
   * Return true when the current page or video element represents a livestream.
   *
   * @param {HTMLVideoElement|null} videoEl
   * @param {Location|null}         [loc]
   * @returns {boolean}
   */
  function isLiveVideo(videoEl, loc = typeof location !== 'undefined' ? location : null) {
      if (loc && (loc.hostname === 'live.douyin.com' || (loc.pathname && loc.pathname.startsWith('/live')))) {
          return true;
      }
      if (videoEl && (videoEl.srcObject != null || videoEl.duration === Infinity)) {
          return true;
      }
      return false;
  }

  // content/ui.js
  /**
   * content/ui.js — Panel DOM creation, drag, URL-copy, mode toggling, and UI state updates.
   *
   * All visual styles live exclusively in content/panel.css.
   */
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
  const refs = {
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
  function toggleUiMode() {
      const nextMode = state.uiMode === 'compact' ? 'expanded' : 'compact';
      setUiMode(nextMode);
  }
  function setUiMode(mode) {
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
  function createPanel() {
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
  function resetDownloadBtn() {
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
  function notifyStatusChange(force = false) {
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
  function updateUI() {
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
  function getFormattedTimestamp(prefix = 'Douyin') {
      const now = new Date();
      const yyyy = String(now.getFullYear());
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const dd = String(now.getDate()).padStart(2, '0');
      const hh = String(now.getHours()).padStart(2, '0');
      const min = String(now.getMinutes()).padStart(2, '0');
      const sec = String(now.getSeconds()).padStart(2, '0');
      return `${prefix}_${yyyy}-${mm}-${dd}_${hh}-${min}-${sec}`;
  }

  // content/network.js
  /**
   * content/network.js — Performance Timeline video URL capture and shared URL stores.
   *
   * Captures background Web Worker and page CDN media requests via the browser's
   * Performance Timeline API instead of fragile fetch/XHR monkey-patches.
   */
  /**
   * Maps aweme_id (string) -> array of CDN video URLs, best-first.
   */
  const videoUrlMap = new Map();

  /**
   * Flat insertion-ordered set of observed CDN video URLs.
   */
  const capturedUrls = new Set();

  /**
   * Scan Performance Timeline resource entries for Douyin video CDN URLs and add
   * any new matches to `capturedUrls`. Optionally clears the resource timing
   * buffer to prevent the 150-entry overflow trap on infinite feeds.
   *
   * @param {{ clear?: boolean }} [options]
   * @returns {boolean} True when at least one new CDN URL was added.
   */
  function collectPerformanceUrls({ clear = false } = {}) {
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

  // content/extractor.js
  /**
   * content/extractor.js — URL parsing, React Fiber ID extraction, and SSR data scanning.
   */
  const videoIdCache = new WeakMap();

  /**
   * Safely serialize an object to JSON while breaking circular references.
   *
   * @param {*} obj
   * @returns {string|null}
   */
  function safeStringify(obj) {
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
  function extractPlayAddrUrls(obj, depth = 12, visited = new Set()) {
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
  function findAwemeById(obj, id, depth = 10, visited = new Set()) {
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
  function getAwemeIdFromPageUrl() {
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
  function isFeedPage() {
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
  function getAwemeIdFromVideoElement(videoEl) {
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
  function getVideoUrlFromPageData(targetAwemeId) {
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

  // content/tracker.js
  /**
   * content/tracker.js — Video detection, tracking, and URL resolution.
   */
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
  async function updateAwemeIdAnimated(targetText) {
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
  function resolveUrlForVideo(awemeId) {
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
  function trackVideo() {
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
  function setupListeners() {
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

  // content/downloader.js
  /**
   * content/downloader.js — Browser-native download orchestration and fallback chain.
   */
  /**
   * Start the download flow for the currently-tracked video.
   */
  async function downloadVideo() {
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
  function isValidVideoBlob(blob) {
      if (!blob || blob.size < 10000) return false;
      if (blob.type && blob.type.includes('text/html')) return false;
      if (blob.type && blob.type.startsWith('image/')) return false;
      return true;
  }
  function recordDownloadCount() {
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
  function triggerBlobDownload(blob, filename) {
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
  function openDownloadTab(url, filename) {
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

  // content/recorder.js
  /**
   * content/recorder.js — MediaRecorder-based stream-capture fallback.
   */
  /**
   * Toggle video capture for the currently-tracked video element.
   */
  async function captureVideo() {
      if (!state.currentVideo) {
          refs.statusEl.textContent = 'No video to record';
          return;
      }

      const captureFn = state.currentVideo.captureStream || state.currentVideo.mozCaptureStream;
      if (typeof captureFn !== 'function') {
          refs.statusEl.textContent = 'Record not supported on Android';
          refs.statusEl.style.color = '#ff6b6b';
          return;
      }

      if (state.isRecording) {
          if (state.activeMediaRecorder && state.activeMediaRecorder.state !== 'inactive') {
              state.activeMediaRecorder.stop();
          }
          return;
      }

      let stopTimer = null;

      const resetCaptureState = () => {
          if (stopTimer) {
              clearTimeout(stopTimer);
              stopTimer = null;
          }
          state.isRecording = false;
          state.activeMediaRecorder = null;
          refs.panel.classList.remove('dl-panel-animating');
          refs.captureBtn.textContent = 'Record current video';
          refs.captureBtn.style.backgroundColor = '#313135';
          refs.captureBtn.style.color = '#CACACA';
      };

      state.isRecording = true;
      notifyStatusChange();
      refs.statusEl.textContent = 'Recording...';
      refs.statusEl.style.color = '#ff6b6b';
      refs.captureBtn.textContent = 'Stop Recording';
      refs.captureBtn.style.backgroundColor = '#8c2d2d';
      refs.captureBtn.style.color = '#ffffff';
      if (state.uiMode !== 'compact') {
          refs.panel.classList.add('dl-panel-animating');
      }

      try {
          const stream = captureFn.call(state.currentVideo);
          if (!stream || typeof stream.getTracks !== 'function' || stream.getTracks().length === 0) {
              resetCaptureState();
              refs.statusEl.textContent = 'Stream protected / no tracks';
              refs.statusEl.style.color = '#ff6b6b';
              notifyStatusChange();
              return;
          }

          const mediaRecorder = new MediaRecorder(stream);
          state.activeMediaRecorder = mediaRecorder;
          const chunks = [];

          mediaRecorder.ondataavailable = (e) => {
              if (e.data.size > 0) chunks.push(e.data);
          };

          mediaRecorder.onstop = () => {
              if (chunks.length === 0) {
                  resetCaptureState();
                  refs.statusEl.textContent = 'No video data captured';
                  refs.statusEl.style.color = '#ff6b6b';
                  notifyStatusChange();
                  return;
              }

              const blob = new Blob(chunks, { type: 'video/webm' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = isLiveVideo(state.currentVideo)
                  ? `${getFormattedTimestamp('DouyinLive')}.webm`
                  : (state.currentAwemeId
                      ? `Douyin_${state.currentAwemeId}.webm`
                      : `${getFormattedTimestamp()}.webm`);
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => URL.revokeObjectURL(url), 5000);
              recordDownloadCount();

              resetCaptureState();
              refs.statusEl.textContent = 'Recording saved!';
              refs.statusEl.style.color = '#675FA5';
              notifyStatusChange();
          };

          mediaRecorder.start(1000);

          const duration = state.currentVideo.duration;
          const remaining = (duration - state.currentVideo.currentTime) * 1000;
          const maxTime = (Number.isFinite(duration) && remaining > 1000)
              ? Math.min(remaining, 60000)
              : 300000;
          stopTimer = setTimeout(() => {
              if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
          }, maxTime);

          if (state.currentVideo.paused) state.currentVideo.play();
      } catch (err) {
          resetCaptureState();
          refs.statusEl.textContent = 'Recording failed';
          refs.statusEl.style.color = '#ff6b6b';
          notifyStatusChange();
          console.error('Capture error:', err);
      }
  }

  // content/index.js
  /**
   * content/index.js — Content-script entry point.
   */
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
})();
