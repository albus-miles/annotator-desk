# Annotator Desk

**Show the change. Send one file.** Turn screenshots into a numbered review that anyone can open in a browser.

Capture a page or a display. Mark exactly what should move, change or disappear. Save a single offline review for your client, or send an editable ZIP to the person doing the next pass.

## Try it

Open the website in the repository’s **About** link. Choose **Start a review** to mark your own screenshot in a desktop or mobile browser. No account or install is required.

For capture tools, multi-screen reviews and saved drafts, [download Chrome and Windows builds](../../releases/latest).

### Quick review in a browser

Open, drop or paste one PNG, JPEG or WebP up to 24 MiB. Draw a box, mark a removal or pair a move with its destination. Write a note for each change and choose **Save review**. Review the downloaded HTML file before sharing it. Images over 9 megapixels or 8,192 pixels per side are scaled to fit the browser editor. Work stays in this tab, so save before leaving.

![The editor showing a move, matching numbers and a travel page](docs/editor.png)

## Install

- **Chrome** — Download the Chrome ZIP and extract it into a permanent folder. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`. This is an unpacked extension. It is not listed in the Chrome Web Store.
- **Windows x64** — Extract the full Windows ZIP, open **Annotator Desk**, and double-click **Start Annotator Desk.cmd** or open **runtime/electron.exe**. The portable build has no publisher signature. Follow your organization's device policies.

To update Chrome, replace the extracted files at the same path and use Reload on the extension card after saving your work. On Windows, close the app and extract the next release into a fresh folder. Back up important reviews as ZIPs first.

## A first review

1. In Chrome, click the extension icon or press **Ctrl+Shift+Y** on a regular web page. On Windows, select a display and press **Enter**. Either app can also start with images in Lists.
2. Draw a box and write a note. For a move, mark the source and the destination. **Apply elsewhere** lets more than one target share the same instruction.
3. Use **Add to List** and open Lists. **Save review** creates a read-only HTML file. **Export ZIP** keeps your editable list. **Complete** saves an editable ZIP, copies a summary and clears the exported items if they have not changed.

**Sharing matters.** Editable archives contain original images even when you crop or blur them. For recipients who need just the marked images and notes, use Save review. Blur is not secure redaction. [Read the privacy guide](PRIVACY.md).

## Useful controls

| Action | Shortcut |
|---|---|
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
- Run `npm run test:site` for the demo at six viewport widths. It uses the same annotation renderer and offline export as the app. Run `node scripts/site-assets.mjs` after changing these modules.
- Run `npm run test:workspace` for the 60-note editing fixture. It checks that ordinary edits retain unchanged notes and overlays. Timings depend on the machine.

## License

[MIT](LICENSE). Third-party components keep their own licenses.
