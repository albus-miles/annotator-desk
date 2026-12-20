# Annotator Desk for Windows

For Windows x64, extract the entire portable download. Run **Start Annotator Desk.cmd** or open **runtime/electron.exe**. Keep the folder together. No publisher signature or automatic updater is provided. Follow your device's software policies.

**Copy context** puts the marked screenshots and instructions from the current draft in one PNG. Paste it into a coding chat or use the arrow for plain text and file output. Press **Ctrl+Shift+Enter** to copy without closing the editor.

Pick a monitor by number and press Enter. Set a delay with the timer button. Escape cancels a countdown. Open, paste or drop images. Selecting several files together opens them in a new review. A single capture can join the active editor.

The app keeps its library in a separate Annotator Desk profile. Updating the application folder does not migrate or erase that profile. See [Privacy](../PRIVACY.md) for exported files, recent history and clipboard behavior.

## Launch from a terminal

From the extracted Annotator Desk directory, pass absolute paths to open files in a new editor.

```powershell
$folder = (Resolve-Path -LiteralPath '.\screens').Path
$receipt = Join-Path $env:TEMP ("review-" + [guid]::NewGuid() + ".json")
& ".\runtime\electron.exe" --open $folder --receipt $receipt
```

The optional receipt is written once the editor is ready. It contains the open status, source paths, count and dimensions. Keep it private. The explicit `--replace-current` flag discards other unfinished editors and recovery drafts after validation. Omit this flag in normal use.

## Develop

Use Node 24 on Windows x64. Run these from this folder.

```powershell
npm ci
npm run validate
npm start
npm run test:parity
npm run package
```

The portable build goes to the top-level dist folder. It contains an unchanged Electron executable, local runtime files and license notices. Set `ANNOTATOR_PORTABLE_DIR` to the full extracted Annotator Desk directory before running `npm run test:installed`.

The editor, library and review UI are shared with the extension. Edit the root sources, then run `npm run sync-editor` here to refresh the Windows adaptations. Keep native capture, storage and bridge changes in this folder.
