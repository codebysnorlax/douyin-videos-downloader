/**
 * content/recorder.js — MediaRecorder-based stream-capture fallback.
 */

import { state } from './state.js';
import { refs, notifyStatusChange, getFormattedTimestamp } from './ui.js';
import { recordDownloadCount } from './downloader.js';

/**
 * Toggle video capture for the currently-tracked video element.
 */
export async function captureVideo() {
    if (!state.currentVideo) {
        refs.statusEl.textContent = 'No video to record';
        return;
    }

    if (typeof state.currentVideo.captureStream !== 'function') {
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

    state.isRecording = true;
    notifyStatusChange();
    refs.statusEl.textContent = 'Recording...';
    refs.statusEl.style.color = '#ff6b6b';
    refs.captureBtn.textContent = 'Stop Recording';
    refs.captureBtn.style.backgroundColor = '#8c2d2d';
    refs.captureBtn.style.color = '#ffffff';
    refs.panel.classList.add('dl-panel-animating');

    try {
        const stream = state.currentVideo.captureStream();
        const mediaRecorder = new MediaRecorder(stream);
        state.activeMediaRecorder = mediaRecorder;
        const chunks = [];

        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
        };

        mediaRecorder.onstop = () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = state.currentAwemeId
                ? `Douyin_${state.currentAwemeId}.webm`
                : `${getFormattedTimestamp()}.webm`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            recordDownloadCount();

            state.isRecording = false;
            state.activeMediaRecorder = null;
            refs.panel.classList.remove('dl-panel-animating');
            refs.statusEl.textContent = 'Recording saved!';
            refs.statusEl.style.color = '#675FA5';
            refs.captureBtn.textContent = 'Record current video';
            refs.captureBtn.style.backgroundColor = '#313135';
            refs.captureBtn.style.color = '#CACACA';
            notifyStatusChange();
        };

        mediaRecorder.start(1000);

        const duration = (state.currentVideo.duration - state.currentVideo.currentTime) * 1000;
        const maxTime = Math.min(duration || 30000, 60000);
        setTimeout(() => {
            if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
        }, maxTime);

        if (state.currentVideo.paused) state.currentVideo.play();
    } catch (err) {
        state.isRecording = false;
        state.activeMediaRecorder = null;
        refs.panel.classList.remove('dl-panel-animating');
        refs.statusEl.textContent = 'Recording failed';
        refs.statusEl.style.color = '#ff6b6b';
        refs.captureBtn.textContent = 'Record current video';
        refs.captureBtn.style.backgroundColor = '#313135';
        refs.captureBtn.style.color = '#CACACA';
        notifyStatusChange();
        console.error('Capture error:', err);
    }
}
