import { chromium } from 'playwright';
import { mkdir, mkdtemp, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const density = process.argv.includes('--dpr=1.25') ? 1.25 : 1;
const root = path.resolve('.'), output = path.resolve(`output/playwright/full-hd-view/dpr-${density}`);
await mkdir(output, { recursive: true });
const sandbox = await mkdtemp(path.join(tmpdir(), 'annotator-full-hd-')), extension = path.join(sandbox, 'extension');
await mkdir(extension);
for (const folder of ['src', 'pages', 'icons']) await cp(path.join(root, folder), path.join(extension, folder), { recursive: true });
const background = (await readFile(path.join(extension, 'src/background.js'), 'utf8'))
  .replace('chrome.contextMenus.onClicked.addListener((info, tab) => {', 'chrome.contextMenus.onClicked.addListener(globalThis.testMenuClick = (info, tab) => {')
  .replace('captureTab(tab, { fullHdView: true }).catch(error => openCaptureError(error.message));', 'globalThis.testFullHdPromise = captureTab(tab, { fullHdView: true });');
await writeFile(path.join(extension, 'src/background.js'), background + '\nglobalThis.testCaptureTab = captureTab;\n');
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
assert.equal(manifest.host_permissions, undefined);
// ActiveTab requires a human gesture. Grant fixture access only in this temporary
// extension copy so real window/scripting/capture APIs can be tested headlessly.
manifest.host_permissions = ['<all_urls>'];
await writeFile(path.join(extension, 'manifest.json'), JSON.stringify(manifest));
const server = http.createServer((_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>Responsive Full HD fixture</title><style>html{background:rgb(220,70,40)}body{margin:0;height:5000px}input{position:fixed;top:120px;left:60px} @media(max-width:2000px){html{background:rgb(30,150,90)}}</style><input id="preserve" value="Unsaved text survives"><script>window.pageIdentity=Math.random();</script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;
let browser, source;
const errors = [], checks = [];
function pass(text) { checks.push(text); console.log('PASS ' + text); }
try {
  browser = await chromium.launchPersistentContext(path.join(sandbox, 'profile'), { channel: 'chromium', headless: true, viewport: null,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--window-size=3072,1232', `--screen-info={3840x1600 devicePixelRatio=${density}}`, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
  browser.setDefaultTimeout(20000); browser.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  let worker = browser.serviceWorkers()[0]; if (!worker) worker = await browser.waitForEvent('serviceworker');
  await worker.evaluate(async () => { for (let i = 0; i < 50; i++) { if ((await chrome.tabs.query({})).some(tab => tab.url?.includes('/pages/welcome.html'))) return; await new Promise(resolve => setTimeout(resolve, 50)); } });
  source = await browser.newPage(); await source.goto(site); await source.bringToFront();
  const tab = await worker.evaluate(async site => (await chrome.tabs.query({})).find(tab => tab.url?.startsWith(site)), site);
  await worker.evaluate(async id => { await chrome.contextMenus.update('capture-full-hd-view', { enabled: true }); await chrome.windows.update(id, { state: 'normal', width: 3072, height: 1232 }); }, tab.windowId);
  await source.locator('#preserve').fill('Keep this pending edit'); await source.evaluate(() => scrollTo(0, 455));
  const identity = await source.evaluate(() => window.pageIdentity);
  const original = await worker.evaluate(id => chrome.windows.get(id), tab.windowId);
  assert((await source.evaluate(() => innerWidth)) > 2200);
  const editorCreated = browser.waitForEvent('page');
  await worker.evaluate(async tab => { globalThis.testMenuClick({ menuItemId: 'capture-full-hd-view' }, tab); await globalThis.testFullHdPromise; }, tab);
  const editor = await editorCreated; await editor.waitForURL('**/pages/editor.html?capture=*'); await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  const id = new URL(editor.url()).searchParams.get('capture');
  const captured = await editor.evaluate(async id => {
    const db = await import('../src/db.js'), capture = await db.getCapture(id), bitmap = await createImageBitmap(capture.originalBlob);
    const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height; const ctx = c.getContext('2d'); ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return { metadata: { viewport: capture.viewport, display: capture.referenceDisplay, scroll: capture.scroll }, pixels: [...ctx.getImageData(5, 5, 1, 1).data].slice(0, 3), size: [c.width, c.height] };
  }, id);
  assert.equal(captured.metadata.viewport.width, 1920); assert.equal(captured.metadata.display.width, 1920); assert.equal(captured.size[0], 1920 * density);
  assert.deepEqual(captured.pixels, [30, 150, 90]);
  let restored = await worker.evaluate(id => chrome.windows.get(id), tab.windowId);
  for (const key of ['width', 'height', 'left', 'top', 'state']) assert.equal(restored[key], original[key], key);
  assert.equal(await source.locator('#preserve').inputValue(), 'Keep this pending edit'); assert.equal(await source.evaluate(() => window.pageIdentity), identity);
  assert(Math.abs(await source.evaluate(() => scrollY) - 455) < 2); assert((await source.evaluate(() => innerWidth)) > 2200);
  pass('Actual action-menu route, responsive 1920-wide capture pixels and restored ultrawide bounds, scroll and unsaved page state');

  await editor.waitForFunction(async id => (await (await import('../src/db.js')).getSetting('activeCaptureEditor'))?.captureId === id, id);
  const bounds = await editor.locator('#annotationCanvas').boundingBox();
  await editor.mouse.move(bounds.x + 50, bounds.y + 70); await editor.mouse.down(); await editor.mouse.move(bounds.x + 160, bounds.y + 150, { steps: 4 }); await editor.mouse.up();
  await editor.locator('#regionList textarea').fill('Preserve this annotation.');
  await source.bringToFront();
  await worker.evaluate(async tab => { globalThis.testMenuClick({ menuItemId: 'capture-full-hd-view' }, tab); await globalThis.testFullHdPromise; }, tab);
  await editor.getByRole('tab', { name: 'Screenshot 2', exact: true }).waitFor();
  assert.equal(await editor.locator('#regionList textarea').inputValue(), 'Preserve this annotation.');
  assert.equal(browser.pages().filter(page => page.url().includes('/pages/editor.html?capture=')).length, 1);
  pass('Full HD capture appends to an existing editor without losing its annotation');

  await source.bringToFront(); await worker.evaluate(id => chrome.tabs.setZoom(id, 1.25), tab.id);
  await worker.evaluate(async tab => { await globalThis.testCaptureTab(tab, { fullHdView: true }); }, tab);
  await editor.getByRole('tab', { name: 'Screenshot 3', exact: true }).waitFor();
  assert.equal(await worker.evaluate(id => chrome.tabs.getZoom(id), tab.id), 1.25);
  assert((await source.evaluate(() => innerWidth)) > 2300);
  await worker.evaluate(id => chrome.tabs.setZoom(id, 1), tab.id);
  pass('Browser zoom is preserved while the Full HD reference uses the corresponding CSS viewport');

  for (const state of ['maximized', 'fullscreen']) {
    await source.bringToFront();
    const before = await worker.evaluate(async ({ id, state }) => { await chrome.windows.update(id, { state }); return chrome.windows.get(id); }, { id: tab.windowId, state });
    assert.equal(before.state, state);
    await worker.evaluate(tab => globalThis.testCaptureTab(tab, { fullHdView: true }), tab);
    const after = await worker.evaluate(id => chrome.windows.get(id), tab.windowId);
    assert.equal(after.state, state);
    for (const key of ['width', 'height', 'left', 'top']) assert.equal(after[key], before[key], `${state} ${key}`);
    const normal = await worker.evaluate(async id => { await chrome.windows.update(id, { state: 'normal' }); return chrome.windows.get(id); }, tab.windowId);
    for (const key of ['width', 'height', 'left', 'top']) assert.equal(normal[key], original[key], `${state} restore rectangle ${key}`);
  }
  pass('Native maximized/fullscreen capture restores both window state and its original normal restore rectangle');

  await source.bringToFront();
  const error = await worker.evaluate(async tab => {
    const original = chrome.tabs.captureVisibleTab; chrome.tabs.captureVisibleTab = async () => { throw new Error('Fixture pixel failure'); };
    try { await globalThis.testCaptureTab(tab, { fullHdView: true }); return null; } catch (error) { return error.message; }
    finally { chrome.tabs.captureVisibleTab = original; }
  }, tab);
  assert.match(error, /Fixture pixel failure/);
  restored = await worker.evaluate(id => chrome.windows.get(id), tab.windowId);
  for (const key of ['width', 'height', 'left', 'top', 'state']) assert.equal(restored[key], original[key], key);
  assert.equal(await source.evaluate(() => window.pageIdentity), identity); assert.equal(await source.locator('#preserve').inputValue(), 'Keep this pending edit');
  const normalCreated = browser.waitForEvent('page');
  await worker.evaluate(tab => globalThis.testCaptureTab(tab, { forceNew: true }), tab);
  const normalEditor = await normalCreated; await normalEditor.waitForURL('**/pages/editor.html?capture=*'); await normalEditor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  assert((await normalEditor.locator('#annotationCanvas').evaluate(el => el.width)) > 2200);
  pass('Capture failures restore the window, release the capture lock, and leave normal capture available');
  await editor.screenshot({ path: path.join(output, 'full-hd-capture-editor.png') });
  await editor.bringToFront(); await editor.getByRole('button', { name: 'Add to List', exact: true }).click();
  await editor.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click(); await editor.locator('#nextActionOverlay').waitFor();
  const saved = await editor.evaluate(async () => {
    const db = await import('../src/db.js'), list = await db.getActiveSession(), [note] = await db.listNotes(list.id), exporter = await import('../src/export.js');
    const archive = await exporter.buildListArchive(list, [note]), bytes = new Uint8Array(await archive.blob.arrayBuffer()), view = new DataView(bytes.buffer);
    let offset = 0, manifest;
    while (offset + 30 < bytes.length && view.getUint32(offset, true) === 0x04034b50) {
      const length = view.getUint32(offset + 18, true), nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true), start = offset + 30, dataStart = start + nameLength + extraLength;
      if (new TextDecoder().decode(bytes.slice(start, start + nameLength)) === 'manifest.json') manifest = JSON.parse(new TextDecoder().decode(bytes.slice(dataStart, dataStart + length)));
      offset = dataStart + length;
    }
    return { display: note.referenceDisplay, shots: note.screenshots.map(shot => shot.referenceDisplay), manifest: manifest.items[0].screenshots };
  });
  assert.equal(saved.display.width, 1920); assert.equal(saved.shots.length, 5);
  assert(saved.manifest.every(shot => shot.referenceDisplay?.width === 1920));
  pass('Saved note and actual ZIP retain the Full HD reference profile for every screenshot');
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, captured, original, restored, saved }, null, 2)); console.log(JSON.stringify({ passed: checks.length, output }));
} catch (error) { console.error(error); if (source) await source.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error; }
finally {
  await browser?.close(); await new Promise(resolve => server.close(resolve));
  if (!sandbox.startsWith(path.resolve(tmpdir()) + path.sep) || !path.basename(sandbox).startsWith('annotator-full-hd-')) throw new Error('Unexpected test directory');
  await rm(sandbox, { recursive: true, force: true });
}
