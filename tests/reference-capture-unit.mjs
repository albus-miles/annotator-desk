import assert from 'node:assert/strict';
import { captureReferenceView } from '../src/reference-capture.js';

for (const state of ['normal', 'maximized', 'fullscreen']) for (const failure of [null, 'pixels', 'resize', 'tab-switch', 'permission']) {
  const normal = { left: 14, top: 25, width: 2400, height: 1150, state: 'normal' };
  const original = state === 'normal' ? { ...normal } : { left: 0, top: 0, width: 3072, height: 1232, state };
  let current = { ...original }, scroll = { x: 0, y: 455 }, updates = 0, threwResize = false;
  const listeners = new Set();
  globalThis.chrome = {
    windows: {
      get: async () => ({ ...current }),
      update: async (_id, next) => {
        updates++;
        if (failure === 'resize' && next.width === 1920 && !threwResize) { threwResize = true; throw new Error('Resize failed'); }
        if (next.state === 'normal' && current.state !== 'normal') current = { ...normal };
        if (next.state && next.state !== 'normal') current = { ...original };
        else current = { ...current, ...next };
        return { ...current };
      }
    },
    tabs: {
      get: async () => ({ id: 7, windowId: 3, active: true }), getZoom: async () => 1.25,
      onActivated: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
      captureVisibleTab: async () => {
        if (failure === 'pixels') throw new Error('Pixels failed');
        if (failure === 'tab-switch') for (const fn of listeners) fn({ windowId: 3, tabId: 8 });
        return 'data:image/png;base64,test';
      }
    },
    scripting: { executeScript: async ({ args }) => {
      if (failure === 'permission') throw new Error('Cannot access this page');
      if (args[1]) scroll = { ...args[1] };
      return [{ result: { url: 'https://example.com/', pageTitle: 'Fixture', viewport: { width: (current.width - 16) / 1.25, height: (current.height - 120) / 1.25 },
        outer: { width: current.width, height: current.height }, scroll: { ...scroll }, devicePixelRatio: 1.5625,
        screen: { left: 0, top: 0, width: 3072, height: 1232, taskbar: 48 } } }];
    } }
  };
  if (failure) await assert.rejects(() => captureReferenceView({ id: 7, windowId: 3 }), /failed|changed|access/i);
  else {
    const result = await captureReferenceView({ id: 7, windowId: 3 });
    assert.equal(result.metadata.viewport.width, 1536);
    assert.equal(result.metadata.referenceDisplay.browserZoom, 1.25);
  }
  assert.deepEqual(current, original); assert.deepEqual(scroll, { x: 0, y: 455 }); assert.equal(listeners.size, 0);
  if (failure === 'permission') assert.equal(updates, 0);
}
delete globalThis.chrome;
console.log('PASS normal/maximized/fullscreen restoration, browser zoom, viewport sizing, capture/resize errors, changed tabs and preflight permission failure');
