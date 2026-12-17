import { _electron as electron } from 'playwright';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const output = path.resolve('output/playwright', `capture-append-${Date.now()}`);
await mkdir(output, { recursive: true });
const installed = process.env.ANNOTATOR_INSTALLED_TEST === '1' || process.argv.includes('--installed');
const env = { ...process.env, ANNOTATOR_TEST: '1', ANNOTATOR_TEST_PROFILE: path.join(output, 'profile'), ANNOTATOR_TEST_OUTPUT: output };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ ...(installed ? { executablePath: path.join(process.env.ANNOTATOR_PORTABLE_DIR, 'runtime/electron.exe') } : {}), args: [...(installed ? [] : ['.']), '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion'], env });
const errors = [];
app.on('window', page => page.on('pageerror', e => errors.push(e.message)));
try {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), env.ANNOTATOR_TEST_PROFILE);
  assert(await app.evaluate(({ app }) => !!app.annotatorTestClipboard));
  assert.equal(path.resolve(await app.evaluate(({ app }) => app.getAppPath())), installed ? path.join(process.env.ANNOTATOR_PORTABLE_DIR, 'runtime/resources/app') : process.cwd());
  const home = await app.firstWindow();
  await home.locator('.monitor-tile').first().waitFor();
  const pending = app.waitForEvent('window', { timeout: 60000 });
  pending.catch(() => {});
  await home.locator('#capture').click();
  let editor;
  try { editor = await pending; } catch (error) { console.error('Capture status:', await home.locator('#status').textContent()); throw error; }
  await editor.locator('#canvasLoading').waitFor({ state: 'hidden' });
  await editor.getByRole('button', { name: 'Move', exact: true }).click();
  async function draw(x1, y1, x2, y2) {
    const bounds = await editor.locator('#annotationCanvas').boundingBox();
    const point = (x, y) => [bounds.x + bounds.width*x, bounds.y + bounds.height*y];
    await editor.mouse.move(...point(x1,y1)); await editor.mouse.down();
    await editor.mouse.move(...point(x2,y2), { steps: 4 }); await editor.mouse.up();
  }
  await draw(.12,.15,.3,.35);
  await editor.locator('#captureAnotherButton').click();
  assert(!editor.isClosed(), 'Capture button must preserve the pending source');
  await home.locator('#capture').click();
  await editor.getByRole('tab', { name: 'Screenshot 2', exact: true }).waitFor();
  assert.equal(app.windows().filter(p => p.url().includes('editor.html')).length, 1);
  assert.equal(await editor.locator('#annotationCanvas').getAttribute('data-move-step'), 'destination');
  await draw(.5,.45,.8,.7);
  assert.equal(await editor.locator('.move-kind').textContent(), 'Move pair');
  const bytes = await home.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width=600; canvas.height=400;
    const ctx=canvas.getContext('2d'); ctx.fillStyle='#bbccee'; ctx.fillRect(0,0,600,400);
    return [...new Uint8Array(await (await new Promise(r => canvas.toBlob(r))).arrayBuffer())];
  });
  await home.evaluate(bytes => window.desktop.copyImage(new Uint8Array(bytes).buffer), bytes);
  await editor.locator('#screenshotStrip').click({ button: 'right' });
  await editor.locator('#pasteScreenshotButton').click();
  await editor.getByRole('tab', { name: 'Screenshot 3', exact: true }).waitFor();
  await editor.getByRole('button', { name: 'Remove', exact: true }).click();
  await draw(.15,.15,.55,.5);
  const closed = editor.waitForEvent('close');
  await editor.locator('#completeButton').click();
  await closed;
  const summary = await app.evaluate(({ app }) => app.annotatorTestClipboard.readText());
  assert(summary.includes('Source: Screenshot 1; destination: Screenshot 2.'));
  assert(summary.includes('Remove the item inside the marked box.'));
  assert(summary.startsWith('Item 1 - '));
  assert(!summary.includes('Read START-HERE.md'));
  const archivePath = summary.match(/"([^"\r\n]+\.zip)"/);
  assert(archivePath, 'Copied item references must include the ZIP filename.');
  assert.equal(path.basename(archivePath[1]),archivePath[1]);
  const zipPath = path.join(output,archivePath[1]);
  const zip = await readFile(zipPath);
  for (const name of ['item-01-select.png','item-01-destination.png','item-02-remove.png','001-screenshot-3-annotation.png']) assert(zip.includes(Buffer.from(name)), name);
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ installed, checks: ['native capture appends to same editor', 'pending source retained across capture', 'cross-screenshot Move', 'native clipboard strip paste', 'Remove without text', 'native ZIP and clipboard paths'], zipPath }, null, 2));
  console.log(`PASS capture append, cross-screenshot Move, native paste, Remove and completed ZIP (${installed ? 'installed' : 'source'}).`);
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
}
