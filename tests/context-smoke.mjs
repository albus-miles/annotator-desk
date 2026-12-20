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
        const { contextPng, instructionText } = await import('../src/context-card.js');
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
        return { present, rejected };
      });
      assert(guards.rejected && /From.*x 10.*To.*x 220/.test(guards.present));
    }
    assert.deepEqual(errors, []);
  } finally {
    await test.close();
  }
}
console.log('PASS context PNG, shortcut, draft preservation, text coordinates, multiple screens and limits');
