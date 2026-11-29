/**
 * content/state.js — Shared mutable state for the Douyin Video Downloader.
 */

export const state = {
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
