# Annotator Desk

**Visual context for coding models.** Mark a control, show where it should go and paste one image into your coding chat. The numbered instructions and pixel coordinates travel with the screenshot.

## Try it

Open the browser editor from the **About** link, or [download the Chrome and Windows apps](../../releases/latest). Everything runs locally. No account or API key is required.

1. Open, drop or paste a screenshot. In the apps you can also capture a page or display.
2. Choose **Move**. Box a control, then draw its new position. Write a constraint such as *Keep Space to play.*
3. Press **Ctrl+Shift+Enter** or choose **Copy context**. Paste the PNG into an image-capable coding chat with your project open. Ask the model to implement the marked edit.

![Move the audio transport from below the waveform to the top bar, keeping the Space shortcut](docs/editor.png)

The arrow beside **Copy context** lets you save a PNG or copy text only. Coordinates start at the top left of each screenshot and use image pixels. Screen scaling can make them differ from CSS pixels. Your project and any unrelated code stay outside the image.

## Try an edit on a working project

Open **Examples** on the project website. Six small projects include the original HTML, a screenshot exported by Annotator Desk and an implemented result. Try holding Space over the terrain, rotating the steel sculpture, or changing the same button at three breakpoints.

Choose **Before**, **Marked PNG** and **Result** to inspect the change. Download the starter HTML and paste the context PNG into your coding chat to try it yourself. The example page only delivers the files. It never contacts a model.

## Choose the output

| Action | What you get |
|---|---|
| Copy context | One PNG containing the marked screens in the open draft, instructions and coordinates. The draft stays open. |
| Copy instructions | Plain text with numbered edits, screen dimensions and target rectangles. |
| Complete | An editable ZIP including focused references. The clipboard gets a list of instructions and the filenames to use. |
| Save review | A standalone HTML snapshot you can read offline. |

The browser editor accepts one PNG, JPEG or WebP up to 24 MiB. It scales images larger than nine megapixels or 8,192 pixels on either side. Save a file before closing the tab. The apps can fit up to four screenshots in one context PNG. For large drafts, use the ZIP.

## Install

- **Chrome** — Download the Chrome ZIP and extract it into a permanent folder. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`. This is an unpacked extension. It is not listed in the Chrome Web Store.
- **Windows x64** — Extract the full Windows ZIP, open **Annotator Desk**, and double-click **Start Annotator Desk.cmd** or open **runtime/electron.exe**. The portable build has no publisher signature. Follow your organization's device policies.

To update Chrome, replace the extracted files at the same path and use Reload on the extension card after saving your work. On Windows, close the app and extract the next release into a fresh folder. Back up important reviews as ZIPs first.

## Larger changes

Start with **Ctrl+Shift+Y** on a normal web page or select a display on Windows. Use **Apply elsewhere** to give multiple targets the same instruction. Copy context prints that instruction once with all its target numbers and coordinates. **Screen flow** specifies what a click should open.

Use **Add to List** to collect changes. **Export ZIP** keeps the list. **Complete** saves the archive, copies the numbered text and clears the exported items if unchanged. A model cannot open a file from its name alone. Attach the ZIP if supported, or extract the referenced images and include them with the instructions. Use **Review** to check the new UI against the original.

Editable ZIPs contain originals even after cropping or blurring. Inspect the screenshot and output before sharing. [Read the privacy guide](PRIVACY.md).

## Useful controls

| Action | Shortcut |
|---|---|
| Copy context from the editor | Ctrl+Shift+Enter |
| Select, box, move, remove | V, B, M, R |
| Measure, crop, fit | D, C, F |
| Pan and zoom | Space-drag, Ctrl-wheel |
| Nudge a selected box | Arrows, Shift for ten pixels |
| Duplicate an instruction | Ctrl+D |
| Find a note | Ctrl+F |
| See shortcuts | ? |

Right-click the Chrome icon for element selection, full HD capture and section cuts. Protected pages and some nested scrolling layouts have capture limits. The two apps keep separate local libraries. Transfer work by opening an exported ZIP.

## Development

Use Node 24. From the repository root, run `npm ci`, `npm run validate`, `npx playwright install chromium`, `npm run test:ci` and `npm run package`. The extension ZIP is written to dist. [Windows development](desktop-app/README.md) has its own dependencies and checks.

The editor stores geometry in source-image pixels. It uses SVG for the live overlay, a separate canvas for PNG output, and IndexedDB transactions for list changes. Tests use temporary browser profiles, fixture images and an isolated desktop clipboard. The working-copy tests include cross-screen moves, linked notes, undo, crop information and manual review evidence.

## What the tests cover

- Browser tests exercise scrolling capture, cropped originals, multiple screens, review export and draft recovery.
- Windows tests use isolated profiles and validate native image capture, clipboard handling, multiple files and cross-window changes.
- Run `npm run test:site` for the interactive example at six widths and browser editor at nine widths. It uses the same annotation renderer and offline export as the app. Run `node scripts/site-assets.mjs` after changing these modules.
- Run `npm run test:workspace` for the 60-note editing fixture. It checks that ordinary edits retain unchanged notes and overlays. Timings depend on the machine.

## License

[MIT](LICENSE). Third-party components keep their own licenses.
