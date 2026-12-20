import { _electron as electron } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { layoutMonitors } from '../pages/monitor-layout.js';

const output = path.resolve('output/playwright', `capture-home-${Date.now()}`);
await mkdir(output, { recursive: true });
const profile = path.join(output, 'profile');
const env = { ...process.env, ANNOTATOR_TEST: '1', ANNOTATOR_TEST_PROFILE: profile, ANNOTATOR_TEST_OUTPUT: path.join(output, 'downloads') };
delete env.ELECTRON_RUN_AS_NODE;
let app;
const checks = [];
const errors = [];
async function launch() {
  app = await electron.launch({ args: ['.', '--disable-backgrounding-occluded-windows'], env });
  app.on('window', page => { page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message)); });
  const home = await app.firstWindow();
  await home.locator('.monitor-tile').first().waitFor({ state: 'attached' });
  return home;
}
try {
  app = await electron.launch({ args: ['tests/legacy-seed.cjs'], env });
  const seed = await app.firstWindow();
  await seed.waitForURL('**/legacy-seed.html');
  await seed.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('annotator', 1);
      request.onupgradeneeded = () => {
        for (const name of ['sessions', 'captures', 'notes']) {
          const store = request.result.createObjectStore(name, { keyPath: 'id' });
          if (name === 'notes') store.createIndex('sessionId', 'sessionId', { unique: false });
        }
        request.result.createObjectStore('settings', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    const canvas = document.createElement('canvas'); canvas.width = 100; canvas.height = 100;
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await new Promise((resolve, reject) => {
      const tx = database.transaction(['sessions', 'notes', 'settings'], 'readwrite');
      const now = new Date().toISOString();
      tx.objectStore('sessions').put({ id: 'legacy-list', name: 'Legacy retained list', createdAt: now, updatedAt: now });
      tx.objectStore('settings').put({ key: 'activeSessionId', value: 'legacy-list' });
      tx.objectStore('notes').put({ id: 'legacy-note', sessionId: 'legacy-list', originalBlob: blob, annotatedBlob: blob, pageTitle: 'Legacy source', capturedAt: now, createdAt: now, updatedAt: now, comment: 'Keep this instruction', sequence: 1 });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    database.close();
  });
  await app.close();
  let home = await launch();
  const prefs = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return { size: win.getSize(), resizable: win.isResizable(), maximizable: win.isMaximizable(), fullscreenable: win.isFullScreenable(), current: String(screen.getDisplayMatching(win.getBounds()).id) };
  });
  // Windows rounds the fixed non-client frame at fractional display scaling.
  assert(prefs.size.every((value, index) => Math.abs(value - [900, 700][index]) <= 6), `Unexpected fixed capture size: ${prefs.size}`);
  assert(!prefs.resizable && !prefs.maximizable && !prefs.fullscreenable);
  assert.equal(await home.locator('.monitor-tile[aria-pressed=true]').getAttribute('data-display-id'), prefs.current);
  assert(await home.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
  checks.push('Fixed 900x700 window; no resize, maximize, fullscreen, or content overflow');
  const displays = await home.evaluate(() => window.desktop.displays());
  for (const display of displays) {
    await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setPosition(bounds.x + 80, bounds.y + 80), display.bounds);
    await home.locator('#refresh').click();
    await home.waitForFunction(id => document.querySelector('.monitor-tile[aria-pressed=true]')?.dataset.displayId === id, display.id);
  }
  if (displays.length > 1) {
    await home.locator(`[data-display-id="${displays[0].id}"]`).click();
    await home.locator('#refresh').click();
    assert.equal(await home.locator('.monitor-tile[aria-pressed=true]').getAttribute('data-display-id'), displays[0].id);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('home-opened'));
    await home.waitForFunction(id => document.querySelector('.monitor-tile[aria-pressed=true]')?.dataset.displayId === id, displays.at(-1).id);
  }
  checks.push('Window-monitor default on both displays, explicit override, reset on reopening');
  const vertical = layoutMonitors([{ bounds: { x: -1440, y: -2560, width: 1440, height: 2560 } }, { bounds: { x: -1440, y: 0, width: 1920, height: 1080 } }], 798, 166);
  assert(vertical[0].y + vertical[0].tileHeight <= vertical[1].y);
  assert(Math.abs(vertical[0].x - vertical[1].x) < 1);
  assert(vertical.every(tile => tile.x >= 0 && tile.y >= 0 && tile.y + tile.tileHeight <= 166));
  checks.push('Visual geometry preserves negative coordinates, vertical arrangement, and portrait proportions');
  const migrated = await home.evaluate(async () => {
    const db = await import('../src/db.js');
    return { version: (await db.openDatabase()).version, lists: (await db.listSessions()).map(item => item.name), note: (await db.listNotes('legacy-list'))[0].comment, history: (await db.listRecentCaptures()).map(item => item.pageTitle) };
  });
  assert.equal(migrated.version, 2); assert(migrated.lists.includes('Legacy retained list'));
  assert.equal(migrated.note, 'Keep this instruction'); assert(migrated.history.includes('Legacy source'));
  checks.push('v1 storage upgrades without losing saved lists');
  await home.locator('#timer').click();
  await home.locator('[data-delay="5"]').click();
  assert.equal(await home.locator('#delayLabel').textContent(), '5s');
  assert(await home.locator('#delayMenu').isHidden());
  await home.locator('#capture').click();
  await home.locator('#cancel').click();
  await home.getByText('Capture canceled.', { exact: true }).waitFor();
  checks.push('Timer icon menu and countdown cancellation');
  await home.evaluate(async () => {
    const db = await import('../src/db.js');
    for (let index = 1; index <= 7; index++) {
      const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = `hsl(${index * 40} 40% 30%)`; ctx.fillRect(0, 0, 480, 270);
      ctx.fillStyle = 'white'; ctx.font = '24px sans-serif'; ctx.fillText(`History test ${index}`, 35, 145);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      await db.saveRecentCapture({ id: `history-test-${index}`, originalBlob: blob, capturedAt: new Date(Date.UTC(2026, 8, 21, 16, index)).toISOString(), pageTitle: `History test ${index}`, viewport: { width: 480, height: 270 }, devicePixelRatio: 1 });
    }
  });
  await home.reload();
  await home.locator('.recent-tile').first().waitFor();
  assert.equal(await home.locator('.recent-tile').count(), 5);
  assert.deepEqual(await home.locator('.recent-tile').evaluateAll(items => items.map(item => item.dataset.captureId)), [7, 6, 5, 4, 3].map(i => `history-test-${i}`));
  assert(await home.locator('.recent-tile img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)));
  await home.screenshot({ path: path.join(output, 'home-five-recent.png') });
  await home.locator('#timer').click();
  await home.screenshot({ path: path.join(output, 'timer-menu.png') });
  await home.keyboard.press('Escape');
  const pendingEditor = app.waitForEvent('window');
  await home.locator('.recent-tile').first().click();
  const editor = await pendingEditor;
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  assert.equal(await editor.locator('#pageTitle').textContent(), 'History test 7');
  await editor.locator('#discardButton').click();
  assert.equal(await home.locator('.recent-tile').count(), 5);
  checks.push('Latest five only, visible thumbnails, reopen original, discard leaves history intact');
  await app.close();
  home = await launch();
  await home.locator('.recent-tile').first().waitFor();
  assert.equal(await home.locator('.recent-tile').count(), 5);
  assert.equal(await home.locator('#delayLabel').textContent(), '5s');
  checks.push('Recent screenshots and timer preference survive restart');
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, errors, output }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, checks, output }, null, 2));
} finally { if (app) await app.close(); }
