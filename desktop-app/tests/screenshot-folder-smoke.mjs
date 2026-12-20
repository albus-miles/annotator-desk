import { _electron as electron } from 'playwright';
import { mkdir, writeFile, utimes, unlink, rename, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const output = path.resolve('output/playwright', `folder-${Date.now()}`);
const folder = path.join(output, 'Screenshots with spaces');
await mkdir(folder, { recursive: true });
const env = { ...process.env, ANNOTATOR_TEST: '1', ANNOTATOR_TEST_PROFILE: path.join(output, 'profile'), ANNOTATOR_TEST_OUTPUT: path.join(output, 'downloads') };
delete env.ELECTRON_RUN_AS_NODE;
let app;
const checks = [];
const errors = [];
async function launch() {
  app = await electron.launch({ args: ['.', '--disable-backgrounding-occluded-windows'], env });
  app.on('window', page => { page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message)); });
  const home = await app.firstWindow();
  await home.locator('.monitor-tile').first().waitFor();
  return home;
}
async function names(home, expected) {
  await home.waitForFunction(value => JSON.stringify([...document.querySelectorAll('.recent-tile')].map(tile => tile.dataset.captureId)) === JSON.stringify(value), expected);
}
try {
  let home = await launch();
  const bytes = Buffer.from(await home.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 360;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#405f9c'; ctx.fillRect(0, 0, 640, 360); ctx.fillStyle = '#fff'; ctx.font = '25px sans-serif'; ctx.fillText('Folder screenshot test', 45, 180);
    return Array.from(new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve))).arrayBuffer()));
  }));
  for (let index = 1; index <= 7; index++) {
    const file = path.join(folder, `Screenshot ${index}.png`); await writeFile(file, bytes);
    const time = new Date(Date.now() - 600000 + index * 1000); await utimes(file, time, time);
  }
  await writeFile(path.join(folder, 'ignore.txt'), 'not an image');
  await writeFile(path.join(folder, 'unfinished.png'), 'partial PNG');
  await mkdir(path.join(folder, 'nested'));
  await writeFile(path.join(folder, 'nested', 'excluded.png'), bytes);
  await home.locator('#settings').click();
  await home.locator('#screenshotFolder').fill('not-absolute');
  await home.locator('#saveSettings').click();
  await home.locator('#settingsError').filter({ hasText: 'full folder path' }).waitFor();
  assert.equal((await home.evaluate(() => window.desktop.screenshotSettings())).folder, '');
  await app.evaluate(({ dialog }, folderPath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folderPath] }); }, folder);
  await home.locator('#browseFolder').click();
  assert.equal(await home.locator('#screenshotFolder').inputValue(), folder);
  await home.locator('#saveSettings').click();
  await names(home, [7, 6, 5, 4, 3].map(i => `Screenshot ${i}.png`));
  checks.push('Settings validation and Browse; newest five valid images sorted by modified time; excludes subfolders');
  const newest = path.join(folder, 'Newest.png'); await writeFile(newest, bytes);
  await names(home, ['Newest.png', 'Screenshot 7.png', 'Screenshot 6.png', 'Screenshot 5.png', 'Screenshot 4.png']);
  await rename(newest, path.join(folder, 'Renamed.png'));
  await names(home, ['Renamed.png', 'Screenshot 7.png', 'Screenshot 6.png', 'Screenshot 5.png', 'Screenshot 4.png']);
  await unlink(path.join(folder, 'Renamed.png'));
  await names(home, [7, 6, 5, 4, 3].map(i => `Screenshot ${i}.png`));
  const modified = path.join(folder, 'Screenshot 1.png'); await writeFile(modified, bytes); const now = new Date(); await utimes(modified, now, now);
  await names(home, [1, 7, 6, 5, 4].map(i => `Screenshot ${i}.png`));
  checks.push('Live add, rename, delete, and modification reorder');
  const pendingEditor = app.waitForEvent('window');
  await home.locator('.recent-tile').first().click();
  let editor = await pendingEditor;
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  assert.equal(await editor.locator('#pageTitle').textContent(), 'Screenshot 1.png');
  assert.equal(await editor.locator('#annotationCanvas').evaluate(canvas => canvas.width), 640);
  await editor.locator('#discardButton').click();
  assert.deepEqual(await readFile(modified), bytes);
  const rejected = await home.evaluate(() => window.desktop.openFolderScreenshot('../other.png').then(() => false, () => true));
  assert(rejected);
  checks.push('Thumbnail reopens current full-resolution original without modifying it; path traversal rejected');
  await home.locator('#settings').click();
  await home.screenshot({ path: path.join(output, 'folder-settings.png') });
  await home.locator('#cancelSettings').click();
  await home.screenshot({ path: path.join(output, 'folder-thumbnails.png') });
  const priorCount = (await readdir(folder)).length;
  const pendingCapture = app.waitForEvent('window');
  await home.locator('#capture').click(); editor = await pendingCapture;
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  await editor.locator('#discardButton').click();
  assert.equal((await readdir(folder)).length, priorCount + 1);
  await home.waitForFunction(() => document.querySelector('.recent-tile')?.dataset.captureId.startsWith('Screenshot-'));
  checks.push('New desktop screenshot saved to configured folder and becomes newest thumbnail');
  await home.locator('#settings').click(); await home.locator('#saveCapturesToFolder').uncheck(); await home.locator('#saveSettings').click();
  const savedCount = (await readdir(folder)).length;
  const captureWithoutSave = app.waitForEvent('window'); await home.locator('#capture').click(); editor = await captureWithoutSave;
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' }); await editor.locator('#discardButton').click();
  assert.equal((await readdir(folder)).length, savedCount);
  await app.close(); home = await launch();
  await home.locator('.recent-tile').first().waitFor();
  const settings = await home.evaluate(() => window.desktop.screenshotSettings());
  assert.equal(settings.folder, folder); assert.equal(settings.saveCaptures, false);
  checks.push('Save-captures toggle honored; folder and preference persist across restart');
  const unavailable = `${folder}-temporarily-unavailable`;
  await rename(folder, unavailable);
  await home.evaluate(() => window.dispatchEvent(new Event('focus')));
  await home.locator('#recentSource.error').waitFor(); assert.equal(await home.locator('.recent-tile').count(), 0);
  await rename(unavailable, folder);
  await home.evaluate(() => window.dispatchEvent(new Event('focus')));
  await home.locator('.recent-tile').first().waitFor();
  checks.push('Unavailable folder clears stale thumbnails and recovers on reconnect');
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, errors, output }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, checks, output }, null, 2));
} finally { if (app) await app.close(); }
