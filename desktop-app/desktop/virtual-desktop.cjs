// Main-process only. Use the documented Windows desktop manager in the window's
// owning process; a separate helper process cannot move our windows.
const koffi = require('koffi');
const ole32 = koffi.load('ole32.dll');
const user32 = koffi.load('user32.dll');
const create = ole32.func('int32_t __stdcall CoCreateInstance(void *clsid, void *outer, uint32_t context, void *iid, _Out_ void **object)');
const foreground = user32.func('void * __stdcall GetForegroundWindow()');
const releaseType = koffi.proto('uint32_t __stdcall DesktopRelease(void *self)');
const currentType = koffi.proto('int32_t __stdcall DesktopIsCurrent(void *self, void *hwnd, _Out_ int32_t *current)');
const idType = koffi.proto('int32_t __stdcall DesktopGetId(void *self, void *hwnd, void *id)');
const moveType = koffi.proto('int32_t __stdcall DesktopMove(void *self, void *hwnd, void *id)');

function guid(text) {
  const parts = text.split('-');
  const bytes = Buffer.alloc(16);
  bytes.writeUInt32LE(parseInt(parts[0], 16), 0);
  bytes.writeUInt16LE(parseInt(parts[1], 16), 4);
  bytes.writeUInt16LE(parseInt(parts[2], 16), 6);
  Buffer.from(parts[3] + parts[4], 'hex').copy(bytes, 8);
  return bytes;
}
function check(result) {
  if (result < 0) {
    const error = new Error(`Windows desktop operation failed (0x${(result >>> 0).toString(16)}).`);
    error.hresult = result >>> 0;
    throw error;
  }
}
function withManager(action) {
  const out = [null];
  check(create(guid('aa509086-5ca9-4c25-8f95-589d3c07b48a'), null, 1,
    guid('a5cd92ff-29be-454c-8d04-d82879fb3f1b'), out));
  const self = out[0];
  const table = koffi.decode(koffi.decode(self, 'void *'), 'void *', 6);
  const invoke = (index, type, ...args) => koffi.call(table[index], type, self, ...args);
  try {
    return action({
      isCurrent(hwnd) { const value = [0]; check(invoke(3, currentType, hwnd, value)); return !!value[0]; },
      getId(hwnd) { const id = Buffer.alloc(16); check(invoke(4, idType, hwnd, id)); return id; },
      move(hwnd, id) { check(invoke(5, moveType, hwnd, id)); }
    });
  } finally { invoke(2, releaseType); }
}
function handle(win) {
  const bytes = win.getNativeWindowHandle();
  return bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE());
}
function currentDesktopId() {
  return withManager(manager => {
    const hwnd = foreground();
    try {
      if (!hwnd || !manager.isCurrent(hwnd)) return null;
      const id = manager.getId(hwnd);
      return id.some(byte => byte !== 0) ? id : null;
    } catch { return null; } // Shell/foreground windows need not have a desktop ID.
  });
}
function windowDesktopId(win) { return withManager(manager => manager.getId(handle(win))); }
function isOnCurrentDesktop(win) { return withManager(manager => manager.isCurrent(handle(win))); }
function moveToDesktop(win, id) {
  withManager(manager => {
    if (!manager.getId(handle(win)).equals(id)) manager.move(handle(win), id);
  });
}
async function desktopFromAnchor(BrowserWindow) {
  // The foreground can be the taskbar or a window pinned to all desktops.
  // An invisible, non-activating window supplies a documented desktop ID.
  const anchor = new BrowserWindow({ width: 1, height: 1, show: false, frame: false,
    opacity: 0, hasShadow: false,
    webPreferences: { sandbox: true, nodeIntegration: false } });
  let target;
  try {
    anchor.showInactive();
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      try {
        const id = windowDesktopId(anchor);
        if (id.some(byte => byte !== 0) && isOnCurrentDesktop(anchor)) { target = id; break; }
      } catch (error) { if (error.hresult !== 0x8002802b) throw error; }
    }
  } finally { anchor.destroy(); }
  return target;
}
async function bringToCurrentDesktop(win, BrowserWindow) {
  const target = currentDesktopId() || await desktopFromAnchor(BrowserWindow);
  if (!target) throw new Error('Windows did not identify the current desktop.');
  if (win.isDestroyed()) return;
  // Hidden windows can lose their Shell application view. Show without focus
  // first, then allow Windows to register the view before requesting the move.
  if (!win.isVisible()) win.showInactive();
  for (let attempt = 0; ; attempt++) {
    try { moveToDesktop(win, target); break; }
    catch (error) {
      if (error.hresult !== 0x8002802b || attempt === 9) throw error;
      await new Promise(resolve => setTimeout(resolve, 50));
      if (win.isDestroyed()) return;
    }
  }
  // Never focus an old desktop if Windows rejected the move or the user changed
  // desktops during it. The next explicit launch can retry on their new desktop.
  if (!isOnCurrentDesktop(win)) throw new Error('The active desktop changed while reopening Annotator.');
}
module.exports = { currentDesktopId, windowDesktopId, isOnCurrentDesktop, moveToDesktop, bringToCurrentDesktop, desktopFromAnchor };
