import assert from 'node:assert/strict';
import { workspace } from './workspace-harness.mjs';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

const desktop = process.argv.includes('--desktop');
for (const single of [true, false]) {
  const test = await workspace({ desktop, label: 'context', source: process.env.CONTEXT_PACKAGE });
  const { browser, page, seed, editor, errors, output } = test;
  try {
    async function fixture(count, shotCount) {
      const { id } = await seed({ count, shotCount, id: 'copy-' + shotCount });
      await editor(id);
      await page.locator('#annotationCanvas[data-view-scale]').waitFor();
      if (!desktop)
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async (text) => {
                window.copiedText = text;
              },
              write: async (items) => {
                if (window.rejectClipboard) throw Error('Denied');
                const blob = await items[0].getType('image/png');
                window.copiedImage = [...new Uint8Array(await blob.arrayBuffer())];
              },
            },
          });
        });
    }
    const more = () => page.click('#moreContext');
    const text = async () => {
      await more();
      await page.click('#contextMenu [data-mode=text]');
      await page.waitForFunction(
        () =>
          document.querySelector('#toast').textContent === 'Instructions copied.' &&
          !document.querySelector('#editorApp').inert,
      );
      return desktop ? browser.clipboardText() : page.evaluate(() => window.copiedText);
    };
    async function image() {
      await page.waitForFunction(
        () =>
          document.querySelector('#toast').textContent.includes('Context copied.') &&
          !document.querySelector('#editorApp').inert,
      );
      return Buffer.from(
        desktop ? (await browser.clipboardImage()).bytes : await page.evaluate(() => window.copiedImage),
      );
    }
    if (single) {
      await fixture(2, 1);
      const field = page.locator('#regionList textarea').first();
      await field.fill('');
      await page.click('#copyContext');
      assert.equal(await field.getAttribute('aria-invalid'), 'true');
      await field.fill('Keep the shortcut. Move this control.');
      await field.press('Control+Shift+Enter');
      const png = await image();
      assert.equal(png.readUInt32BE(16), 1440);
      assert(png.readUInt32BE(20) > 900);
      await writeFile(path.join(output, 'one.png'), png);
      const copy = await text();
      assert.match(copy, /1\. Keep the shortcut/);
      assert.match(copy, /2\. Show revenue/);
      assert.match(copy, /x 1152.*y 138.*w 242.*h 84/);
      assert(!/https?:|\.png|file:|Demo shop/i.test(copy));
      assert.equal(await field.inputValue(), 'Keep the shortcut. Move this control.');
      await more();
      await page.keyboard.press('Escape');
      assert(await page.isHidden('#contextMenu'));
      if (!desktop) {
        await page.evaluate(() => {
          window.rejectClipboard = true;
        });
        await page.click('#copyContext');
        await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('blocked'));
        assert.equal(await field.inputValue(), 'Keep the shortcut. Move this control.');
        await more();
        const pending = page.waitForEvent('download');
        await page.click('[data-mode=save]');
        const file = await pending;
        assert.equal(file.suggestedFilename(), 'UI-changes.png');
        await file.saveAs(path.join(output, 'save.png'));
        await page.evaluate(() => {
          window.rejectClipboard = false;
        });
      }
    } else {
      await fixture(4, 2);
      assert.equal(await page.locator('#contextCount').innerText(), '2 screens');
      const multi = await text();
      assert.match(multi, /S1 .*1440/);
      assert.match(multi, /4\. Add a date range picker\.\s+S2/);
      await page.click('#copyContext');
      const pair = await image();
      assert.equal(pair.readUInt32BE(16), 1920);
      assert(pair.readUInt32BE(20) > 2450);
      await writeFile(path.join(output, 'pair.png'), pair);
      assert.equal(await page.getByRole('tab').count(), 2);
      const guards = await page.evaluate(async () => {
        const { contextPng, instructionText, contextLayout } = await import('../src/context-card.js');
        const sample = {
          screens: [{ width: 900, height: 500 }],
          rows: [
            {
              number: 1,
              text: 'Move',
              boxes: [
                { screen: 1, x: 10, y: 30, width: 55, height: 76, moveRole: 'source' },
                { screen: 1, x: 220, y: 155, width: 55, height: 76, moveRole: 'destination' },
              ],
            },
          ],
        };
        const present = instructionText(sample);
        const rejected = await contextPng({ ...sample, screens: Array(5).fill(sample.screens[0]) }).then(
          () => false,
          () => true,
        );
        const screens = [
          { width: 1120, height: 708 },
          { width: 760, height: 780 },
          { width: 420, height: 830 },
        ];
        const rows = screens.map((s, i) => ({
          number: i + 1,
          text: 'Use current CSS.',
          link: 'shared',
          boxes: [{ screen: i + 1, x: i + 1, y: 1, width: 20, height: 10 }],
        }));
        const linked = instructionText({ screens, rows });
        const individual = instructionText({ screens, rows: rows.map((r) => ({ ...r, link: null })) });
        const changed = instructionText({
          screens,
          rows: rows.map((r) => ({ ...r, text: r.number === 3 ? 'Keep this.' : r.text })),
        });
        const layout = contextLayout(screens);
        const bitmap = await contextPng({
          screens: screens.map((shot, i) => ({
            ...shot,
            render: () => {
              const canvas = Object.assign(document.createElement('canvas'), shot);
              const ctx = canvas.getContext('2d');
              ctx.fillStyle = ['#ff0000', '#00ff00', '#0000ff'][i];
              ctx.fillRect(0, 0, shot.width, shot.height);
              return canvas;
            },
          })),
          rows,
        });
        const img = await createImageBitmap(bitmap);
        const canvas = Object.assign(document.createElement('canvas'), {
          width: img.width,
          height: img.height,
        });
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        img.close();
        const pixels = layout.frames.map((f) =>
          Array.from(ctx.getImageData(f.left + f.width / 2, f.y + 65, 1, 1).data).slice(0, 3),
        );
        return { present, rejected, linked, individual, changed, layout, pixels };
      });
      assert.equal(guards.linked.match(/Use current CSS\./g).length, 1);
      assert.match(guards.linked, /Targets 1, 2, 3[\s\S]*#1\s+S1[\s\S]*#2\s+S2[\s\S]*#3\s+S3/);
      assert.equal(guards.individual.match(/Use current CSS\./g).length, 3);
      assert(guards.changed.includes('3. Keep this.'));
      assert(guards.layout.frames.every((f) => f.y === 0 && f.left + f.width <= guards.layout.width));
      assert.deepEqual(guards.pixels, [
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
      ]);
      assert(guards.rejected && /From.*x 10.*To.*x 220/.test(guards.present));
    }
    assert.deepEqual(errors, []);
  } finally {
    await test.close();
  }
}
console.log('PASS context PNG, shortcut, draft preservation, text coordinates, multiple screens and limits');
