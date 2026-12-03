#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { stripModuleSyntax } = require('../scripts/build.js');

const ROOT = path.resolve(__dirname, '..');

function loadModule(relPath, mocks = {}) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    const stripped = stripModuleSyntax(src);
    const context = {
        console,
        setTimeout,
        clearTimeout,
        URL,
        Blob,
        Map,
        Set,
        WeakMap,
        Element: class Element {},
        HTMLDocument: class HTMLDocument {},
        window: mocks.window || {},
        document: mocks.document || {},
        location: mocks.location || { href: 'https://www.douyin.com/', pathname: '/' },
        performance: mocks.performance,
        chrome: mocks.chrome,
        ...mocks.globals,
    };
    vm.createContext(context);
    vm.runInContext(stripped, context, { filename: relPath });
    return context;
}

// ── (a) & (b) & (c) & (d): url-utils.js + extractor.js tests ──────────────────
(function testExtractorAndUrlUtils() {
    const urlUtils = loadModule('content/url-utils.js');

    // (d) &range= stripping
    const ranged = 'https://v3-web.douyinvod.com/video/tos/cn/abc/?mime_type=video_mp4&range=0-500000&__vid=1234567890123456789';
    const cleaned = urlUtils.cleanVideoUrl(ranged);
    assert.strictEqual(
        cleaned,
        'https://v3-web.douyinvod.com/video/tos/cn/abc/?mime_type=video_mp4',
        'cleanVideoUrl must strip &range= parameter'
    );
    assert.strictEqual(urlUtils.looksLikeVideoUrl(cleaned), true);

    // Load network + extractor together in one VM context
    const netSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/network.js'), 'utf8'));
    const extSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/extractor.js'), 'utf8'));
    const urlSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/url-utils.js'), 'utf8'));

    const ctx = {
        console,
        Map,
        Set,
        WeakMap,
        Element: class Element {},
        HTMLDocument: class HTMLDocument {},
        window: {},
        document: {
            body: { nodeName: 'BODY' },
            getElementById: () => null,
            querySelectorAll: () => [],
        },
        location: { href: 'https://www.douyin.com/', pathname: '/' },
    };
    vm.createContext(ctx);
    vm.runInContext(`${urlSrc}\n${netSrc}\n${extSrc}`, ctx, { filename: 'extractor-bundle-test.js' });

    // (c) Circular Fiber props safeStringify
    const circularObj = { aweme_hint: '7687550190370696518' };
    circularObj.self = circularObj;
    const json = ctx.safeStringify(circularObj);
    assert.ok(json && json.includes('7687550190370696518'), 'safeStringify must serialize circular objects without throwing');

    // (a) WeakMap invalidation when the same <video> element changes src
    let fiberReads = 0;
    const fiberWrapper = {
        get memoizedProps() {
            fiberReads += 1;
            return {
                aweme_id: videoEl.src.includes('v1') ? '7000000000000000001' : '7000000000000000002',
            };
        },
    };
    const videoEl = {
        src: 'blob:https://www.douyin.com/v1',
        currentSrc: 'blob:https://www.douyin.com/v1',
        dataset: {},
        parentElement: ctx.document.body,
        __reactFiber$test: fiberWrapper,
    };

    const id1 = ctx.getAwemeIdFromVideoElement(videoEl);
    assert.strictEqual(id1, '7000000000000000001');
    assert.strictEqual(fiberReads, 1);

    // Same src -> should hit WeakMap cache without reading fiber again
    const id1Cached = ctx.getAwemeIdFromVideoElement(videoEl);
    assert.strictEqual(id1Cached, '7000000000000000001');
    assert.strictEqual(fiberReads, 1, 'WeakMap cache must avoid re-reading Fiber props when src is unchanged');

    // Recycled element with new src -> must invalidate cache and resolve new ID
    videoEl.src = 'blob:https://www.douyin.com/v2';
    videoEl.currentSrc = 'blob:https://www.douyin.com/v2';
    const id2 = ctx.getAwemeIdFromVideoElement(videoEl);
    assert.strictEqual(id2, '7000000000000000002', 'WeakMap cache must invalidate when src changes');
    assert.strictEqual(fiberReads, 2);

    // (b) Decoy data-e2e-vid must NOT be cached
    let decoyReads = 0;
    const decoyEl = {
        src: 'blob:https://www.douyin.com/decoy',
        currentSrc: 'blob:https://www.douyin.com/decoy',
        dataset: { e2eVid: '9999999999999999999' },
        parentElement: ctx.document.body,
        __reactFiber$test: {
            get memoizedProps() {
                decoyReads += 1;
                // First pass has no real ID yet; second pass hydrates real ID
                return decoyReads === 1 ? {} : { aweme_id: '7111111111111111111' };
            },
        },
    };
    const firstDecoy = ctx.getAwemeIdFromVideoElement(decoyEl);
    assert.strictEqual(firstDecoy, '9999999999999999999');
    const secondReal = ctx.getAwemeIdFromVideoElement(decoyEl);
    assert.strictEqual(secondReal, '7111111111111111111', 'Decoy data-e2e-vid must not be cached in WeakMap');

    console.log('PASS (a, b, c, d): WeakMap src invalidation, decoy non-caching, safeStringify, &range= stripping');
})();

// ── (e) SSR priority over blind capturedUrls ──────────────────────────────────
(function testSsrPriorityOverBlindCapturedUrls() {
    const stateSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/state.js'), 'utf8'));
    const urlSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/url-utils.js'), 'utf8'));
    const netSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/network.js'), 'utf8'));
    const uiSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/ui.js'), 'utf8'));
    const extSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/extractor.js'), 'utf8'));
    const trkSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/tracker.js'), 'utf8'));

    const ssrAwemeId = '7222222222222222222';
    const ssrCdnUrl = 'https://v3-web.douyinvod.com/video/tos/cn/ssr-match.mp4';
    const prefetchedUnrelatedUrl = 'https://v3-web.douyinvod.com/video/tos/cn/prefetched-other.mp4?__vid=7333333333333333333';

    const ctx = {
        console,
        setTimeout,
        clearTimeout,
        Map,
        Set,
        WeakMap,
        Element: class Element {},
        HTMLDocument: class HTMLDocument {},
        window: { innerHeight: 800 },
        document: {
            body: { nodeName: 'BODY' },
            getElementById: (id) => {
                if (id === 'RENDER_DATA') {
                    return {
                        textContent: encodeURIComponent(JSON.stringify({
                            aweme_list: [{
                                aweme_id: ssrAwemeId,
                                video: { play_addr: { url_list: [ssrCdnUrl] } },
                            }],
                        })),
                    };
                }
                return null;
            },
            querySelectorAll: () => [],
        },
        location: { href: 'https://www.douyin.com/', pathname: '/' },
    };
    vm.createContext(ctx);
    vm.runInContext(`${stateSrc}\n${urlSrc}\n${netSrc}\n${uiSrc}\n${extSrc}\n${trkSrc}\nthis._capturedUrls = capturedUrls;`, ctx, {
        filename: 'tracker-ssr-test.js',
    });

    ctx._capturedUrls.add(prefetchedUnrelatedUrl);
    const resolved = ctx.resolveUrlForVideo(ssrAwemeId);
    assert.strictEqual(
        resolved,
        ssrCdnUrl,
        'ID-matched SSR URL must take priority over unrelated blind capturedUrls fallback'
    );
    console.log('PASS (e): SSR priority over blind capturedUrls');
})();

// ── (f) recorder.js invokes notifyStatusChange() on start / stop / error ──────
(function testRecorderNotifyStatusChange() {
    const recSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/recorder.js'), 'utf8'));
    let notifyCalls = [];
    let activeRecInstance = null;

    class MockMediaRecorder {
        constructor() {
            this.state = 'inactive';
            this.ondataavailable = null;
            this.onstop = null;
            activeRecInstance = this;
        }
        start() { this.state = 'recording'; }
        stop() {
            this.state = 'inactive';
            if (this.onstop) this.onstop();
        }
    }

    const createCtx = (shouldThrow = false) => {
        notifyCalls = [];
        const ctx = {
            console: { error: () => {} },
            setTimeout: () => 1,
            clearTimeout: () => {},
            Blob: class Blob { constructor(c, o) { this.c = c; this.o = o; } },
            URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
            MediaRecorder: MockMediaRecorder,
            isLiveVideo: () => false,
            document: {
                body: { appendChild: () => {}, removeChild: () => {} },
                createElement: () => ({ href: '', download: '', click: () => {} }),
            },
            state: {
                currentVideo: {
                    captureStream: shouldThrow
                        ? () => { throw new Error('stream blocked'); }
                        : () => ({ getTracks: () => [{ kind: 'video' }] }),
                    duration: 10,
                    currentTime: 0,
                    paused: false,
                },
                currentAwemeId: '7444444444444444444',
                isRecording: false,
                activeMediaRecorder: null,
            },
            refs: {
                statusEl: { textContent: '', style: {} },
                captureBtn: { textContent: '', style: {} },
                panel: { classList: { add: () => {}, remove: () => {} } },
            },
            notifyStatusChange: () => {
                notifyCalls.push(ctx.state.isRecording);
            },
            getFormattedTimestamp: (prefix = 'Douyin') => `${prefix}_2026-12-03_12-00-00`,
            recordDownloadCount: () => {},
        };
        vm.createContext(ctx);
        vm.runInContext(recSrc, ctx, { filename: 'recorder-test.js' });
        return ctx;
    };

    // Start + Stop path
    const ctxOk = createCtx(false);
    ctxOk.captureVideo();
    assert.deepStrictEqual(notifyCalls, [true], 'notifyStatusChange() must be called on recording start');
    activeRecInstance.ondataavailable({ data: { size: 128 } });
    activeRecInstance.stop();
    assert.deepStrictEqual(notifyCalls, [true, false], 'notifyStatusChange() must be called on recording stop');

    // Error recovery path
    const ctxErr = createCtx(true);
    ctxErr.captureVideo();
    assert.deepStrictEqual(notifyCalls, [true, false], 'notifyStatusChange() must be called on recording error recovery');

    console.log('PASS (f): recorder.js invokes notifyStatusChange() on start/stop/error');
})();

// ── (g) & (h) looksLikeVideoUrl audio/playlist rejection & isLiveVideo ─────────
(function testLivestreamUrlFilterAndDetection() {
    const urlUtils = loadModule('content/url-utils.js');

    // Reject audio-only & non-direct-MP4 livestream URLs
    const rejectedUrls = [
        'https://v3-web.douyinvod.com/video/tos/cn/abc/?mime_type=audio_mp4',
        'https://v3-web.douyinvod.com/video/tos/cn/abc/?mime=audio',
        'https://v3-web.douyinvod.com/audio/stream.mp4',
        'https://v3-web.douyinvod.com/stream/track.m4a?foo=1',
        'https://v3-web.douyinvod.com/stream/track.aac',
        'https://v3-web.douyinvod.com/stream/track.mp3',
        'https://v3-web.douyinvod.com/stream/track.ogg',
        'https://v3-web.douyinvod.com/stream/track.wav',
        'https://pull-flv-l1.douyinvod.com/stage/stream.m3u8?expire=123',
        'https://pull-flv-l1.douyinvod.com/stage/seg01.ts',
        'https://pull-flv-l1.douyinvod.com/stage/stream.flv',
    ];
    for (const u of rejectedUrls) {
        assert.strictEqual(urlUtils.looksLikeVideoUrl(u), false, `Expected looksLikeVideoUrl to reject: ${u}`);
    }

    // Accept valid Douyin MP4 video URLs
    const validMp4 = 'https://v3-web.douyinvod.com/video/tos/cn/tos-cn-ve-15/abc/?mime_type=video_mp4&__vid=7687550190370696518';
    assert.strictEqual(urlUtils.looksLikeVideoUrl(validMp4), true, 'Valid Douyin MP4 URL must pass');

    // isLiveVideo checks
    assert.strictEqual(
        urlUtils.isLiveVideo({ duration: 30, srcObject: null }, { hostname: 'live.douyin.com', pathname: '/' }),
        true,
        'live.douyin.com must be detected as live'
    );
    assert.strictEqual(
        urlUtils.isLiveVideo({ duration: 30, srcObject: null }, { hostname: 'www.douyin.com', pathname: '/live/12345' }),
        true,
        '/live/... path must be detected as live'
    );
    assert.strictEqual(
        urlUtils.isLiveVideo({ duration: Infinity, srcObject: null }, { hostname: 'www.douyin.com', pathname: '/' }),
        true,
        'duration === Infinity must be detected as live'
    );
    assert.strictEqual(
        urlUtils.isLiveVideo({ duration: 30, srcObject: {} }, { hostname: 'www.douyin.com', pathname: '/' }),
        true,
        'srcObject != null must be detected as live'
    );
    assert.strictEqual(
        urlUtils.isLiveVideo({ duration: 45, srcObject: null }, { hostname: 'www.douyin.com', pathname: '/' }),
        false,
        'Normal VOD must not be detected as live'
    );

    console.log('PASS (g, h): looksLikeVideoUrl rejects audio/m3u8 and isLiveVideo detects livestreams');
})();

// ── (i) recorder.js mozCaptureStream, live timer ceiling & DouyinLive name ────
(function testMozCaptureStreamAndLiveRecording() {
    const urlSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/url-utils.js'), 'utf8'));
    const uiSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/ui.js'), 'utf8'));
    const recSrc = stripModuleSyntax(fs.readFileSync(path.join(ROOT, 'content/recorder.js'), 'utf8'));

    function runLiveCapture(videoProps) {
        let scheduledDelays = [];
        let downloadedName = null;
        let activeRec = null;

        class MockMediaRecorder {
            constructor() {
                this.state = 'inactive';
                this.ondataavailable = null;
                this.onstop = null;
                activeRec = this;
            }
            start() { this.state = 'recording'; }
            stop() {
                this.state = 'inactive';
                if (this.onstop) this.onstop();
            }
        }

        const anchor = {
            href: '',
            download: '',
            click: () => { downloadedName = anchor.download; },
        };

        const ctx = {
            console: { error: () => {} },
            setTimeout: (fn, ms) => {
                scheduledDelays.push(ms);
                return scheduledDelays.length;
            },
            clearTimeout: () => {},
            Blob: class Blob { constructor(c, o) { this.c = c; this.o = o; } },
            URL: { createObjectURL: () => 'blob:mock-live', revokeObjectURL: () => {} },
            MediaRecorder: MockMediaRecorder,
            document: {
                body: { appendChild: () => {}, removeChild: () => {} },
                createElement: () => anchor,
            },
            location: { hostname: 'live.douyin.com', pathname: '/123456' },
            window: { innerWidth: 1280, innerHeight: 720 },
            Element: class Element {},
            HTMLDocument: class HTMLDocument {},
            chrome: undefined,
            recordDownloadCount: () => {},
            state: { currentVideo: null, currentAwemeId: null, isRecording: false, activeMediaRecorder: null, uiMode: 'expanded' },
        };
        vm.createContext(ctx);
        vm.runInContext(`${urlSrc}\n${uiSrc}\n${recSrc}\nthis._refs = refs;`, ctx, {
            filename: 'recorder-live-test.js',
        });

        ctx.state.currentVideo = {
            mozCaptureStream: function () {
                assert.strictEqual(this, ctx.state.currentVideo, 'mozCaptureStream must be bound to currentVideo');
                return { getTracks: () => [{ kind: 'video' }] };
            },
            paused: false,
            ...videoProps,
        };
        ctx._refs.statusEl = { textContent: '', style: {} };
        ctx._refs.captureBtn = { textContent: '', style: {} };
        ctx._refs.panel = { classList: { add: () => {}, remove: () => {} } };

        ctx.captureVideo();
        activeRec.ondataavailable({ data: { size: 512 } });
        activeRec.stop();

        return { scheduledDelays, downloadedName };
    }

    const resInf = runLiveCapture({ duration: Infinity, currentTime: 0 });
    assert.strictEqual(resInf.scheduledDelays[0], 300000, 'Infinity duration must schedule 300000ms auto-stop');
    assert.match(
        resInf.downloadedName,
        /^DouyinLive_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.webm$/,
        'Live recording filename must match DouyinLive_YYYY-MM-DD_HH-MM-SS.webm'
    );

    const resMse = runLiveCapture({ duration: 10, currentTime: 25 });
    assert.strictEqual(resMse.scheduledDelays[0], 300000, 'duration < currentTime must schedule 300000ms instead of negative/0ms');

    console.log('PASS (i): recorder.js supports mozCaptureStream, 300000ms live ceiling, and DouyinLive_YYYY-MM-DD_HH-MM-SS.webm');
})();
