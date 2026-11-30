# Douyin Video Downloader

This extension helps download Douyin videos from the browser. It adds a small panel on the page that can detect the current video and provide a download option.

[click me! |  Check it out and please leave a review if possible](https://addons.mozilla.org/addon/douyin-videos-downloader/)

![Popup](assets/ui.png)

## What it does

- Detects the video currently shown on a Douyin page
- Shows a download panel inside the page
- Offers a direct download option when a video URL is found
- Can record the current video from the page when direct download is not available
- Stores simple settings in the browser

## Supported browser

- Firefox with a compatible version

## Installation

https://addons.mozilla.org/en-US/firefox/addon/douyin-videos-downloader/

## How to use

1. Open Douyin in the browser.
2. Open the extension from the toolbar.
3. Visit a video page.
4. The panel will try to detect the active video.
5. Use the download button or recording button shown on the page.

## Notes

- This tool depends on the current website structure and may not work for every page or every video.
- Some downloads may require a browser refresh or a different video page.
- The extension uses browser permissions for downloads and tab access.

## Development & Build

Content scripts in `content/*.js` are compiled into `content/bundle.js` using Node.js (no third-party dependencies required):

```bash
node scripts/build.js          # Rebuild content/bundle.js
node scripts/build.js --check  # Verify bundle is up to date and compiles cleanly
node tests/unit_tests.js       # Run automated Node unit tests
```

## License

All Rights Reserved. Copyright (c) 2026 Ravi Ranjan Sharma ([codebysnorlax@gmail.com](mailto:codebysnorlax@gmail.com)).

See [LICENSE](LICENSE) for full terms. Bundled Poppins fonts in `assets/fonts/Poppins/` are licensed separately under the SIL Open Font License 1.1 (`OFL-1.1`); see [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES) and [assets/fonts/Poppins/OFL.txt](assets/fonts/Poppins/OFL.txt).
