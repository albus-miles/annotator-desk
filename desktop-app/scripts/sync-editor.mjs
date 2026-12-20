// Generate shared editor assets from canonical Chrome source; adapt native integration explicitly.
import fs from 'node:fs';
import path from 'node:path';
import { syncDesign } from './sync-design.mjs';

const root = path.resolve(import.meta.dirname, '..');
const extension = path.resolve(root, '..');
const read = file => fs.readFileSync(path.join(extension, file), 'utf8').replaceAll('\r\n', '\n');
const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
function once(text, search, replacement, description) {
  const count = typeof search === 'string' ? text.split(search).length - 1 : [...text.matchAll(new RegExp(search.source, 'g'))].length;
  if (count !== 1) throw new Error(`${description}: expected one source match, found ${count}`);
  return text.replace(search, replacement);
}
const replaceFunction = (text, name, replacement) => once(text, new RegExp(`async function ${name}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}`), replacement, name);
// Do not silently skip upstream database changes while preserving desktop's schema/history.
let databaseCore = fs.readFileSync(path.join(root, 'src/db.js'), 'utf8').replaceAll('\r\n', '\n');
databaseCore = once(databaseCore, 'const DB_VERSION = 2;', 'const DB_VERSION = 1;', 'desktop database version');
databaseCore = once(databaseCore, "        if (!database.objectStoreNames.contains('recentCaptures')) database.createObjectStore('recentCaptures', { keyPath: 'id' });\n", '', 'recent capture store');
databaseCore = once(databaseCore, /export async function saveRecentCapture\([\s\S]*?(?=export async function getSetting\()/, '', 'desktop history functions');
if (databaseCore !== read('src/db.js')) throw new Error('The shared database core changed; review its desktop schema adapter before syncing.');
const designOwned = new Set(['src/design-sessions.js', 'src/mockup-render.js', ...['mockup', 'review'].flatMap(name => ['html', 'js', 'css'].map(ext => `pages/${name}.${ext}`))]);
const visited = new Set();
function copyGraph(file) {
  file = path.posix.normalize(file);
  if (visited.has(file) || designOwned.has(file)) return;
  if (file.startsWith('../') || !/^(pages|src)\//.test(file)) throw new Error(`Unexpected shared dependency: ${file}`);
  visited.add(file);
  const source = read(file);
  // Desktop schema 2 preserves recentCaptures alongside the shared notes/settings model.
  if (file !== 'src/db.js') write(file, source);
  const dependencies = file.endsWith('.html')
    ? [...source.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/g)].map(match => match[1])
    : file.endsWith('.js') ? [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)["'](\.[^"']+)["']/g)].map(match => match[1]) : [];
  for (const dependency of dependencies) copyGraph(path.posix.join(path.posix.dirname(file), dependency));
}
for (const file of ['pages/editor.html', 'pages/queue.html', 'src/export.js']) copyGraph(file);
write('pages/measurement-tool.js', read('pages/measurement-tool.js').replaceAll('navigator.clipboard.writeText(', 'window.desktop.copyText('));

const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'" />`;
function nativeHtml(file, adapt) {
  let source = read(file);
  if (!source.includes('Content-Security-Policy')) source = once(source, '<head>', `<head>\n    ${policy}`, `${file} policy`);
  write(file, adapt(source));
}
nativeHtml('pages/editor.html', source => {
  source = once(source, '<div class="view-spacer"></div>', '<div class="view-spacer"></div><button id="copyImageButton" data-icon="copy" data-symbol title="Copy annotated image">Copy image</button><button id="saveImageButton" data-icon="download" data-symbol title="Save annotated PNG">Save PNG…</button>', 'native image actions');
  source = once(source, '<button id="addScreenshotButton"', '<button id="captureAnotherButton" class="button compact" data-icon="camera" aria-label="+ Capture" title="Capture another screenshot" type="button"><span>Capture</span></button><button id="addScreenshotButton"', 'native capture action');
  return source.replace('Chrome could not capture this page', 'Could not open this screenshot').replace(/Browser settings pages,[\s\S]*?Open a normal website and try again\./, 'Return to the capture window and take another screenshot.');
});
nativeHtml('pages/queue.html', source => once(source, '<div class="header-actions">', '<div class="header-actions"><button id="captureButton" data-icon="camera" aria-label="Capture screenshot" class="button ghost" type="button" title="Capture screenshot"><span>Capture</span></button>', 'list capture action'));

let editor = read('pages/editor.js');
editor = once(editor, 'let editorTabId;', `let editorTabId;
let allowClose = false;
window.addEventListener('beforeunload', event => {
  if (!allowClose && !savedNote && capture && (shapes.length || moveDraft || screenshots.length !== 1 || generalComment.trim() || currentBaseBlob !== capture.originalBlob)) {
    event.preventDefault(); event.returnValue = false;
  }
});`, 'native close guard');
editor = once(editor, 'chrome.runtime.sendMessage({ type: "capture-editor-active", captureId: capture.id })', 'window.desktop.editorActive({ captureId: capture.id, screenshotCount: screenshots.length, ready: draftReady && elements.canvasLoading.hidden && !elements.canvas.hidden })', 'active editor');
editor = replaceFunction(editor, 'copyScreenshotFromMenu', `async function copyScreenshotFromMenu() {
  const shot = screenshots.find(shot => shot.id === screenshotMenuTargetId); closeScreenshotMenu();
  if (!shot) { showToast('That screenshot is no longer available.'); return; }
  try { await window.desktop.copyImage(await (await clipboardScreenshotPng(shot.baseBlob || shot.originalBlob)).arrayBuffer()); showToast(\`\${screenshotLabel(shot.id)} copied.\`); }
  catch (error) { showToast(error.message || 'Could not copy the screenshot.'); }
}`);
editor = replaceFunction(editor, 'transferContext', `async function transferContext(mode, data) {
  if (mode === 'text') {
    await window.desktop.copyText(instructionText(data));
    return true;
  }
  const bytes=await (await contextPng(data)).arrayBuffer();
  if (mode==='save') return Boolean(await window.desktop.saveImage(bytes));
  await window.desktop.copyImage(bytes);
  return true;
}`);
editor = replaceFunction(editor, 'copyAnnotatedFromMenu', `async function copyAnnotatedFromMenu() {
  const shot = screenshots.find(shot => shot.id === screenshotMenuTargetId); closeScreenshotMenu(); if (!shot) return;
  try { await window.desktop.copyImage(await (await annotatedScreenshotBlob(shot)).arrayBuffer()); showToast('Annotated screenshot copied.'); }
  catch (error) { showToast(error.message || 'Could not copy the annotated screenshot.'); }
}`);
editor = replaceFunction(editor, 'pasteScreenshotFromClipboard', `async function pasteScreenshotFromClipboard() {
  closeScreenshotMenu();
  try { const image = await window.desktop.pasteImage(); await addScreenshots([await (await fetch(image.dataUrl)).blob()]); }
  catch (error) { showToast(error.message || 'Clipboard image unavailable.'); }
}`);
editor = once(editor, 'await chrome.tabs.create({ url: chrome.runtime.getURL("pages/queue.html") });', 'await window.desktop.openLists();', 'open lists');
editor = editor.replace(/chrome\.runtime\.sendMessage\(\{\s*type:\s*["']notes-changed["']\s*\}\)/g, 'window.desktop.notesChanged()');
editor = editor.replaceAll('navigator.clipboard.writeText(', 'window.desktop.copyText(');
editor = once(editor, 'editorTabId = (await chrome.tabs.getCurrent())?.id;', 'editorTabId = await window.desktop.currentWindowId();', 'native window identity');
editor = replaceFunction(editor, 'closeCurrentTab', 'async function closeCurrentTab() { allowClose = true; await window.desktop.closeWindow(); }');
editor = once(editor, /chrome\.runtime\.onMessage\.addListener\([\s\S]*?\n\}\);/, `window.desktop.onAppendCapture(async ({ requestId, captureId: incomingId }) => {
  let accepted = false;
  try { accepted = await appendStoredCapture(incomingId); } catch {}
  await window.desktop.appendCaptureResult(requestId, accepted);
});`, 'native append receiver');
editor += `
async function exportImage(mode) {
  if (renderingScreenshot || loadingScreenshot || workflowBusy || restoringHistory || interaction) { showToast('Finish the current operation first.'); return; }
  try {
    const bytes = await (await annotatedScreenshotBlob(activeScreenshot())).arrayBuffer();
    if (mode === 'copy') { await window.desktop.copyImage(bytes); showToast('Annotated image copied.'); }
    else { const savedPath = await window.desktop.saveImage(bytes); if (savedPath) showToast('Image saved.'); }
  } catch (error) { showToast(error.message); }
}
document.querySelector('#copyImageButton').addEventListener('click', () => exportImage('copy'));
document.querySelector('#saveImageButton').addEventListener('click', () => exportImage('save'));
document.querySelector('#captureAnotherButton').addEventListener('click', () => window.desktop.captureHome(true));

import { registerReplacementEditor } from './replace-current.js';
registerReplacementEditor({ captureId,
  prepare: async () => {
    if (!draftReady || workflowBusy || renderingScreenshot || loadingScreenshot || restoringHistory || interaction || document.querySelector('dialog[open]')) throw new Error('Finish the current editor operation before replacing reviews.');
    draftStopped = true; clearTimeout(draftTimer); elements.app.inert = true;
    await draftWriteChain;
  },
  resume: () => { draftStopped = false; elements.app.inert = false; scheduleDraftSave(); }
});
`;
write('pages/editor.js', editor);

let queue = read('pages/queue.js');
queue = once(queue, "await downloadArchive(file,'Annotator Desk/Review-'+Date.now()+'.html')",
  "await window.desktop.saveReview(await file.arrayBuffer())", 'local review file');
queue = replaceFunction(queue, 'closeCurrentTab', 'async function closeCurrentTab() { await window.desktop.closeWindow(); }');
queue = replaceFunction(queue, 'openDraft', 'async function openDraft(captureId) { await window.desktop.openEditorFresh(captureId); }');
queue = once(queue, /chrome\.runtime\.onMessage\.addListener\([\s\S]*?\n\}\);/, '', 'browser library updates');
queue = queue.replace(/chrome\.runtime\.sendMessage\(\{\s*type:\s*["']notes-changed["']\s*\}\)/g, 'window.desktop.notesChanged()').replaceAll('navigator.clipboard.writeText(', 'window.desktop.copyText(');
queue += `\nwindow.desktop.onNotesChanged(() => loadAll().catch(error => showToast(error.message)));\ndocument.querySelector('#captureButton').addEventListener('click', () => window.desktop.captureHome());\n`;
write('pages/queue.js', queue);
let exp = read('src/export.js');
const downloadIndex = exp.indexOf('function waitForDownload(');
if (downloadIndex < 0) throw new Error('Archive download boundary missing');
exp = exp.slice(0, downloadIndex) + `export async function downloadArchive(blob, filename) { return window.desktop.saveArchive(await blob.arrayBuffer(), filename); }\n`;
write('src/export.js', exp);
syncDesign({ extension, root });
for (const file of ['pages/editor.js', 'pages/queue.js', 'src/export.js', 'src/design-sessions.js', 'pages/mockup.js', 'pages/review.js']) {
  if (/\bchrome\s*\.|navigator\.clipboard/.test(fs.readFileSync(path.join(root, file), 'utf8'))) throw new Error(`Browser API remains in ${file}`);
}
console.log(`Shared Chrome ${JSON.parse(read('manifest.json')).version} editor synced with native desktop integration.`);
