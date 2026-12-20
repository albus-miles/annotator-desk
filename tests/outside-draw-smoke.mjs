import { chromium } from 'playwright';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve('.'), output = path.resolve('output/playwright/outside-draw');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'annotator-outside-'));
const browser = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 960 },
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling']
});
browser.setDefaultTimeout(15000);
let page;
const errors = [], checks = [];
checks.push = (...items) => { console.log('PASS ' + items.join('; ')); return Array.prototype.push.apply(checks, items); };
try {
  let worker = browser.serviceWorkers()[0];
  if (!worker) worker = await browser.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/pages/queue.html`);
  const listId = await page.evaluate(async () => {
    const db = await import('../src/db.js'), list = await db.createSession('Draw from outside');
    const canvas = document.createElement('canvas'); canvas.width = 360; canvas.height = 1600;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#132438'; ctx.fillRect(0, 0, 360, 1600);
    ctx.fillStyle = '#f0f5ff'; ctx.font = '20px sans-serif';
    for (let y = 50; y < 1600; y += 100) ctx.fillText(`Readable mobile section ${y}`, 15, y);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    await db.saveCapture({ id: 'outside-capture', sessionId: list.id, originalBlob: blob,
      pageTitle: 'Mobile section', url: 'https://example.com', capturedAt: new Date().toISOString() });
    return list.id;
  });
  await page.goto(`${origin}/pages/editor.html?capture=outside-capture`);
  await page.locator('#canvasLoading').waitFor({ state: 'hidden' });
  const canvas = page.locator('#annotationCanvas'), stage = page.locator('#canvasStage');
  const button = name => page.getByRole('button', { name, exact: true });
  const cards = page.locator('#regionList .region-card');
  const expected = [];
  async function drag(x1, y1, x2, y2, mouseButton = 'left') {
    const bounds = await canvas.boundingBox(), size = await canvas.evaluate(el => [el.width, el.height]);
    const point = (x, y) => [bounds.x + x / size[0] * bounds.width, bounds.y + y / size[1] * bounds.height];
    await page.mouse.move(...point(x1, y1)); await page.mouse.down({ button: mouseButton });
    await page.mouse.move(...point(x2, y2), { steps: 4 }); await page.mouse.up({ button: mouseButton });
  }
  async function history(name, count) {
    await button(name).click();
    await page.waitForFunction(n => document.querySelectorAll('#regionList .region-card').length === n && !document.querySelector('#editorApp').inert, count);
  }
  async function box(start, end, rect) {
    await button('Select').click(); await button('Box').click(); // Fresh draw, independent of existing handles.
    await drag(...start, ...end); expected.push(rect);
    assert.equal(await cards.count(), expected.length - expected.filter(shape => shape.moveRole === 'destination').length);
    await cards.last().locator('textarea').fill(`Reference ${expected.length}`);
  }
  await page.locator('#viewMode').selectOption('fit');
  await box([-40, -40], [100, 180], { x: 0, y: 0, width: 100, height: 180 });
  await history('Undo', 0); await history('Redo', 1);
  await box([400, 1640], [220, 1400], { x: 220, y: 1400, width: 140, height: 200 });
  await box([-40, 1640], [80, 1450], { x: 0, y: 1450, width: 80, height: 150 });
  await box([400, -40], [250, 110], { x: 250, y: 0, width: 110, height: 110 });
  checks.push('Outside starts at all four corners trim to screenshot edges; Undo/Redo preserves the first box');
  await button('Select').click(); await button('Box').click();
  await drag(-60, 350, -25, 500); assert.equal(await cards.count(), 4);
  await drag(-40, 200, 120, 350, 'right'); assert.equal(await cards.count(), 4);
  await box([90, 600], [400, 750], { x: 90, y: 600, width: 270, height: 150 });
  checks.push('Entirely outside and right-button gestures add nothing; inside-to-outside drags also trim');

  await button('Remove').click(); await drag(-40, 850, 150, 1000);
  expected.push({ x: 0, y: 850, width: 150, height: 150, action: 'remove' });
  await button('Move').click(); await drag(-40, 1100, 100, 1250);
  await drag(400, 1100, 220, 1250);
  expected.push({ x: 0, y: 1100, width: 100, height: 150, moveRole: 'source' });
  expected.push({ x: 220, y: 1100, width: 140, height: 150, moveRole: 'destination' });
  assert.equal(await cards.count(), 7);
  await cards.last().getByRole('button', { name: 'Redraw destination', exact: true }).click();
  await drag(400, 1300, 230, 1500);
  expected[7] = { x: 230, y: 1300, width: 130, height: 200, moveRole: 'destination' };
  checks.push('Remove, both Move boxes and destination redraw accept outside starts');

  await page.locator('#viewMode').selectOption('actual');
  await button('Zoom in').click();
  await stage.evaluate(el => { const c = document.querySelector('#annotationCanvas'); el.scrollTop = parseFloat(c.style.top) + 450 * Number(c.dataset.viewScale); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  await box([-15, 780], [140, 910], { x: 0, y: 780, width: 140, height: 130 });
  checks.push('Outside start while zoomed to 125% and scrolled saves original image coordinates');

  await page.locator('#viewMode').selectOption('fit');
  await button('Crop').click(); await drag(-40, -40, 400, 1640);
  await page.locator('#applyCropButton').click();
  await page.waitForFunction(() => !document.querySelector('#editorApp').inert && document.querySelector('#cropActions').hidden);
  assert.deepEqual(await canvas.evaluate(el => [el.width, el.height]), [360, 1600]);
  checks.push('A crop surrounding the whole image retains its original dimensions');
  await page.screenshot({ path: path.join(output, 'outside-drawing.png') });
  await button('Add to List').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('#nextActionOverlay').waitFor();
  const note = await page.evaluate(async id => {
    const db = await import('../src/db.js'), [note] = await db.listNotes(id);
    const bitmap = await createImageBitmap(note.screenshots[0].annotatedBlob);
    const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
    return { shapes: note.annotations, dimensions };
  }, listId);
  assert.equal(note.shapes.length, expected.length);
  expected.forEach((rect, index) => {
    for (const [key, value] of Object.entries(rect)) {
      if (typeof value === 'number') assert(Math.abs(note.shapes[index][key] - value) < 2, `${index} ${key}: ${note.shapes[index][key]}`);
      else assert.equal(note.shapes[index][key], value);
    }
  });
  for (const shape of note.shapes) {
    assert(shape.x >= 0 && shape.y >= 0 && shape.width > 0 && shape.height > 0);
    assert(shape.x + shape.width <= 360.01 && shape.y + shape.height <= 1600.01);
  }
  assert.deepEqual(note.dimensions, [360, 1600]); assert.deepEqual(errors, []);
  checks.push('Saved geometry stays bounded and exported screenshot remains 360 × 1600');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ checks, note }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, checks, output }));
} catch (error) {
  console.error(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error;
} finally {
  await browser.close();
  if (!profile.startsWith(path.resolve(tmpdir()) + path.sep) || !path.basename(profile).startsWith('annotator-outside-')) throw new Error('Unexpected test profile');
  await rm(profile, { recursive: true, force: true });
}
