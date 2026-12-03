/**
 * content/recorder.js — MediaRecorder-based stream-capture fallback.
 */

import { state } from './state.js';
import { refs, notifyStatusChange, getFormattedTimestamp } from './ui.js';
import { recordDownloadCount } from './downloader.js';
import { isLiveVideo } from './url-utils.js';

/**
 * Toggle video capture for the currently-tracked video element.
 */
export async function captureVideo() {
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
