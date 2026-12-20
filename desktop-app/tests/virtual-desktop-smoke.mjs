import { _electron as electron } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

// Moves only isolated test windows between existing desktops. Never switches
// desktops or moves the physical mouse. Requires two existing Windows desktops.
const installed = process.argv.includes('--installed');
const root = installed ? path.join(process.env.ANNOTATOR_PORTABLE_DIR, 'runtime/resources/app') : process.cwd();
const executablePath = installed ? path.resolve(root, '../../electron.exe') : path.resolve('node_modules/electron/dist/electron.exe');
const output = path.resolve('output/playwright', `virtual-desktop-${installed ? 'installed-' : ''}${Date.now()}`);
await mkdir(output, { recursive: true });
const env = { ...process.env, ANNOTATOR_TEST: '1', ANNOTATOR_TEST_PROFILE: path.join(output, 'profile'), ANNOTATOR_TEST_OUTPUT: path.join(output, 'downloads') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath, args: [root], env });
const checks = [];
app.process().stderr.on('data', data => { if (/Could not bring/.test(String(data))) console.error(String(data)); });
const probe = hwnd => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', 'tests/virtual-desktop-probe.ps1', '-WindowHandle', String(hwnd)], { encoding: 'utf8', windowsHide: true }));
try {
  const home = await app.firstWindow();
  await home.locator('.monitor-tile').first().waitFor();
  const identity = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]; win.setOpacity(0); win.showInactive();
    return { id: win.id, hwnd: Number(win.getNativeWindowHandle().readBigUInt64LE()) };
  });
  const initial = probe(identity.hwnd);
  const other = initial.desktops.find(id => id !== initial.current);
  assert(other, 'Create a second Windows desktop before running this test.');
  await home.locator('#settings').click();
  await home.locator('#screenshotFolder').fill('C:\\unsaved-settings-draft');
  // An existing editor is left open with an unsaved renderer marker.
  const pending = app.waitForEvent('window');
  await home.evaluate(() => window.desktop.openEditor('capture-desktop-test'));
  const editor = await pending;
  await editor.waitForURL('**/editor.html?**');
  await editor.evaluate(() => { window.unsavedDesktopTest = 'draft retained'; });
  const editorId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('editor.html')).id);
  async function park(mode) {
    await app.evaluate(({ BrowserWindow }, { root, id, other, mode }) => {
      const native = process.mainModule.require(root + '/desktop/virtual-desktop.cjs');
      const p = other.split('-'); const bytes = Buffer.alloc(16);
      bytes.writeUInt32LE(parseInt(p[0], 16)); bytes.writeUInt16LE(parseInt(p[1], 16), 4); bytes.writeUInt16LE(parseInt(p[2], 16), 6);
      Buffer.from(p[3] + p[4], 'hex').copy(bytes, 8);
      const win = BrowserWindow.fromId(id);
      native.moveToDesktop(win, bytes);
      if (mode === 'hidden') win.hide();
      if (mode === 'minimized') win.minimize();
    }, { root, id: identity.id, other, mode });
    if (mode !== 'hidden') assert.equal(probe(identity.hwnd).desktop, other);
  }
  async function relaunch() {
    const child = spawn(executablePath, [root], { env, windowsHide: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(Error(`Second launch exited ${code}`))); });
    for (let i = 0; i < 25; i++) {
      const current = await app.evaluate(({ BrowserWindow }, { root, id }) => process.mainModule.require(root + '/desktop/virtual-desktop.cjs').isOnCurrentDesktop(BrowserWindow.fromId(id)), { root, id: identity.id });
      if (current) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const after = probe(identity.hwnd);
    assert.equal(after.current, initial.current, 'The active Windows desktop must not change.');
    assert.equal(after.desktop, initial.current);
    assert.equal(after.foreground, initial.foreground, 'Inactive test relaunch must not steal focus.');
    const state = await app.evaluate(({ BrowserWindow, screen }, { id, editorId }) => {
      const w = BrowserWindow.fromId(id); const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      return { count: BrowserWindow.getAllWindows().length, editor: !!BrowserWindow.fromId(editorId), bounds: w.getBounds(), size: w.getSize(), resizable: w.isResizable(), minimized: w.isMinimized(), visible: w.isVisible(), area };
    }, { id: identity.id, editorId });
    assert.equal(state.count, 2); assert(state.editor); assert(state.visible); assert(!state.minimized); assert(!state.resizable);
    assert.deepEqual(state.size, [900, 700]);
    assert.equal(state.bounds.x, Math.round(state.area.x + (state.area.width - 900) / 2));
    assert.equal(state.bounds.y, Math.round(state.area.y + (state.area.height - 700) / 2));
    assert.equal(await home.locator('#screenshotFolder').inputValue(), 'C:\\unsaved-settings-draft');
    assert.equal(await editor.evaluate(() => window.unsavedDesktopTest), 'draft retained');
  }
  for (const mode of ['visible', 'hidden', 'minimized']) {
    await park(mode); await relaunch(); checks.push(`${mode} existing window follows relaunch to current desktop and monitor, same HWND and renderer, editor preserved`);
  }
  await relaunch(); checks.push('Same-desktop repeat launch keeps one home and existing editor');
  const anchor = await app.evaluate(async ({ BrowserWindow }, root) => {
    const native = process.mainModule.require(root + '/desktop/virtual-desktop.cjs');
    const id = await native.desktopFromAnchor(BrowserWindow);
    return { id: id?.toString('hex'), count: BrowserWindow.getAllWindows().length, home: native.windowDesktopId(BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('capture.html'))).toString('hex') };
  }, root);
  assert.equal(anchor.id, anchor.home); assert.equal(anchor.count, 2);
  checks.push('Invisible anchor fallback resolves current desktop without leftover windows');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ installed, version: await app.evaluate(({app}) => app.getVersion()), checks, initial }, null, 2));
  console.log(`PASS ${installed ? 'installed' : 'source'}: ${checks.length} virtual-desktop checks. Evidence: ${output}`);
} finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
