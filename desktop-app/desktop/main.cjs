const { app, BrowserWindow, ipcMain, screen, desktopCapturer, dialog, clipboard, ClipboardItem, nativeImage, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL, fileURLToPath } = require('node:url');

app.setName('Annotator Desk');
app.setAppUserModelId('app.annotatordesk.windows');
const testRequested = process.env.ANNOTATOR_TEST === '1';
const productionProfile = path.join(app.getPath('appData'), 'Annotator Desk');
function refuseUnsafeTest(message) {
  console.error('Refusing unsafe Annotator test launch: ' + message);
  process.exit(2);
}
if (testRequested) {
  if (app.isPackaged) refuseUnsafeTest('packaged applications cannot use test mode.');
  for (const key of ['ANNOTATOR_TEST_PROFILE', 'ANNOTATOR_TEST_OUTPUT']) {
    const value = process.env[key];
    if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value)) refuseUnsafeTest(key + ' must be an absolute, nonempty path.');
    const relative = path.relative(productionProfile, path.resolve(value));
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
      refuseUnsafeTest(key + ' cannot use the production profile directory.');
    }
  }
}
const testing = testRequested;
app.setPath('userData', testing ? path.resolve(process.env.ANNOTATOR_TEST_PROFILE) : productionProfile);
const root = path.resolve(__dirname, '..');
const { parseOpenCommand, collectImages, writeReceipt } = require('./direct-open.cjs');
const pagesRoot = pathToFileURL(path.join(root, 'pages') + path.sep).href;
const allowedPages = new Set(['capture.html', 'editor.html', 'queue.html', 'mockup.html', 'review.html', 'open-files.html']);
const windowRoutes = new Map();
let home;
let capturing = false;
let quitting = false;
let screenshotFolder;
let reopening = false;
let activeEditor;
const pendingAppends = new Map();
const pendingOpens = new Map();
const replacementReplies = new Map();
let replacingRequest = null;
let openingCommands = 0;
let startupReady;

function requestReplacement(win, entry, operation) {
  return new Promise((resolve, reject) => {
    const requestId = require('node:crypto').randomUUID();
    const finish = (error, result) => {
      clearTimeout(timer); replacementReplies.delete(requestId);
      win.removeListener('closed', closed);
      if (error) reject(error); else resolve(result);
    };
    const closed = () => finish(new Error('An editor closed during replacement preparation.'));
    const timer = setTimeout(() => finish(new Error('An editor did not acknowledge replacement.')), 15000);
    replacementReplies.set(requestId, { win, finish }); win.once('closed', closed);
    try { win.webContents.send('replace-review', { requestId, generation: entry.id, operation, captureId: entry.captureId }); }
    catch (error) { finish(error); }
  });
}

async function replaceOpenEditors(entry, incoming) {
  const old = BrowserWindow.getAllWindows().filter(win => win !== incoming && pageOf(win) === 'editor.html');
  try {
    for (const win of old) await requestReplacement(win, entry, 'prepare');
    entry.cleanupStarted = true;
    const cleanup = await requestReplacement(incoming, entry, 'commit');
    const closedEditors = old.map(win => ({ windowId: win.id, captureId: new URL(win.webContents.getURL()).searchParams.get('capture') }));
    // Explicit replacement authorizes discarding these already-frozen editors.
    // destroy() does not raise interactive beforeunload/Discard dialogs.
    for (const win of old) win.destroy();
    const remaining = BrowserWindow.getAllWindows().filter(win => pageOf(win) === 'editor.html');
    if (remaining.length !== 1 || remaining[0] !== incoming) throw new Error('Could not verify the replacement editor window.');
    return { ...cleanup, closedEditors, closedEditorCount: closedEditors.length, remainingEditorCount: remaining.length };
  } catch (error) {
    for (const win of old) if (!win.isDestroyed()) await requestReplacement(win, entry, 'resume').catch(() => {});
    throw error;
  }
}

function reportOpenError(error) {
  console.error('Could not open screenshots:', error.message);
  if (!testing) dialog.showErrorBox('Could not open screenshots', error.message);
}
async function completeOpen(entry, error = null) {
  if (entry.done) return;
  entry.done = true; clearTimeout(entry.timer); pendingOpens.delete(entry.id);
  if (replacingRequest === entry) replacingRequest = null;
  if (error && entry.editor && !entry.editor.isDestroyed()) entry.editor.destroy();
  if (error && entry.win && !entry.win.isDestroyed()) entry.win.close();
  try {
    await writeReceipt(entry.command.receipt, { status: error ? 'error' : entry.command.replaceCurrent ? 'replaced' : 'opened', version: app.getVersion(),
      captureId: entry.captureId, screenshotCount: entry.metadata.length, screenshots: entry.metadata,
      ...(entry.replacement ? { replacement: entry.replacement } : {}),
      ...(error && entry.cleanupStarted ? { replacementCleanupStarted: true } : {}),
      ...(error ? { error: error.message } : { editorOpened: true }) });
  } catch (receiptError) { reportOpenError(receiptError); }
  if (error) reportOpenError(error);
}
async function openCommand(command) {
  let admitted = false, entry;
  try {
    if (replacingRequest || (command.replaceCurrent && (openingCommands || pendingOpens.size))) throw new Error('Wait for the current image import or replacement to finish.');
    openingCommands++; admitted = true;
    if (command.replaceCurrent) replacingRequest = command;
    // Never overwrite an earlier confirmation file, even if the import fails.
    if (command.receipt) {
      await fs.access(path.dirname(command.receipt));
      try { await fs.lstat(command.receipt); throw new Error('The receipt file already exists. Choose a new file name.'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const files = await collectImages(command.paths), images = [], metadata = [];
    let pixels = 0, readBytes = 0;
    for (const file of files) {
      const bytes = await fs.readFile(file);
      readBytes += bytes.length;
      if (bytes.length > 64 * 1024 * 1024) throw new Error('An image grew beyond the 64 MB limit.');
      if (readBytes > 256 * 1024 * 1024) throw new Error('The images grew beyond the 256 MB request limit.');
      const image = imageBytes(bytes), size = image.getSize();
      pixels += size.width * size.height;
      if (pixels > 200000000) throw new Error('Choose fewer images: this request exceeds 200 million pixels.');
      const info = { name: path.basename(file), sourcePath: file, ...size };
      metadata.push(info);
      images.push({ name: path.basename(file, path.extname(file)), pageTitle: path.basename(file), sourcePath: file,
        width: size.width, height: size.height, viewport: size, devicePixelRatio: 1, capturedAt: new Date().toISOString(),
        url: '', scroll: null, dataUrl: image.toDataURL() });
    }
    const id = require('node:crypto').randomUUID(); entry = { id, command, metadata, images,
      captureId: 'capture-open-' + id, claimed: false, launched: false, done: false };
    pendingOpens.set(id, entry);
    if (command.replaceCurrent) replacingRequest = entry;
    entry.timer = setTimeout(() => { if (!entry.completing) void completeOpen(entry, new Error('Opening screenshots timed out before replacement. Existing reviews were not cleared.')); }, 60000);
    entry.win = createWindow('open-files.html', { request: id });
    entry.win.once('closed', () => { if (!entry.launched) void completeOpen(entry, new Error('The screenshot import window was closed.')); });
  } catch (error) {
    if (entry && !entry.done) { await completeOpen(entry, error); return; }
    if (replacingRequest === command) replacingRequest = null;
    try { await writeReceipt(command.receipt, { status: 'error', version: app.getVersion(), error: error.message }); }
    catch (receiptError) { if (receiptError.code !== 'EEXIST') console.error(receiptError.message); }
    reportOpenError(error);
  } finally { if (admitted) openingCommands--; }
}
function dispatchLaunch(argv, showHome = true) {
  try { const command = parseOpenCommand(argv); if (command) void openCommand(command); else if (showHome) void reopenHome(); }
  catch (error) { reportOpenError(error); }
}
function memoryClipboard() {
  let text='',png=null;
  return {
    readText:()=>text,writeText:value=>{text=String(value);png=null;},
    readImage:()=>png?nativeImage.createFromBuffer(png):nativeImage.createEmpty(),
    writeImage:image=>{if(!image||image.isEmpty())throw new Error('Invalid test image.');png=Buffer.from(image.toPNG());text='';},
    clear:()=>{text='';png=null;},
    async read(){const items=[];if(png)items.push(new ClipboardItem({'image/png':new Blob([png],{type:'image/png'})}));if(text)items.push(new ClipboardItem({'text/plain':new Blob([text],{type:'text/plain'})}));return items;},
    async write(items){let nextText='',nextPng=null;for(const item of items){const type=item.types.find(type=>type==='image/png')||item.types.find(type=>type.startsWith('image/'));
      if(type)nextPng=Buffer.from(imageBytes(await(await item.getType(type)).arrayBuffer()).toPNG());
      if(item.types.includes('text/plain'))nextText=await(await item.getType('text/plain')).text();}text=nextText;png=nextPng;}
  };
}
const appClipboard=testing?memoryClipboard():clipboard;
if(testing){app.annotatorTestClipboard=appClipboard;app.annotatorTestDiscardChanges=false;}

async function reopenHome() {
  if (reopening || !home || home.isDestroyed()) return;
  reopening = true;
  try {
    // Do not re-show a window in the middle of taking a desktop screenshot.
    while (capturing) await new Promise(resolve => setTimeout(resolve, 100));
    if (home.isDestroyed() || quitting) return;
    if (process.platform === 'win32') {
      await require('./virtual-desktop.cjs').bringToCurrentDesktop(home, BrowserWindow);
    }
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const [width, height] = home.getSize();
    home.setPosition(Math.round(workArea.x + (workArea.width - width) / 2), Math.round(workArea.y + (workArea.height - height) / 2));
    if (home.isMinimized()) home.restore();
    if (testing) home.showInactive();
    else { home.show(); home.focus(); }
    home.webContents.send('home-opened');
  } catch (error) {
    // Showing/focusing after a failed move would switch the user's desktop.
    console.error('Could not bring Annotator to the current desktop:', error);
  } finally { reopening = false; }
}

function trusted(url) {
  try {
    const parsed = new URL(url);
    if(parsed.protocol!=='file:'||parsed.hostname)return false;
    parsed.search='';parsed.hash='';
    // Chromium leaves unreserved characters such as ~ literal; Node encodes
    // them in file URLs. Compare canonical spellings of the same fixed file.
    const canonical=pathToFileURL(fileURLToPath(parsed)).href;
    return [...allowedPages].some(page=>canonical===new URL(page,pagesRoot).href);
  } catch { return false; }
}

function pageOf(win){try{const url=win.webContents.getURL();return trusted(url)?path.basename(fileURLToPath(new URL(url))):null;}catch{return null;}}
function requirePage(win,pages){if(!win||win.isDestroyed()||!pages.includes(pageOf(win)))throw new Error('This page cannot perform that operation.');}
function captureIdentifier(value){if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value))throw new Error('Invalid capture identifier.');return value;}
function designIdentifier(kind,id){if(!['mockup','review'].includes(kind)||typeof id!=='string'||!new RegExp(`^${kind}-[A-Za-z0-9_-]{1,480}$`).test(id))throw new Error('Invalid design session.');return id;}
function windowMatches(win,page,key,value){
  if(!win||win.isDestroyed())return false;
  const current=win.webContents.getURL();
  if((!current||current==='about:blank')&&win.webContents.isLoading()){
    const route=windowRoutes.get(win.id);return route?.page===page&&route.query[key]===value;
  }
  try{return pageOf(win)===page&&new URL(current).searchParams.get(key)===value;}catch{return false;}
}
function findWindow(page,key,value){return BrowserWindow.getAllWindows().find(win=>windowMatches(win,page,key,value));}
function focusManaged(win){if(!win||win.isDestroyed()||!trusted(win.webContents.getURL()))throw new Error('That application window is unavailable.');if(!testing){if(win.isMinimized())win.restore();win.show();win.focus();}return{id:win.id};}
async function exactEditor(id,deferShow=false){
  captureIdentifier(id);let target=findWindow('editor.html','capture',id);if(!target)target=createWindow('editor.html',{capture:id},{deferShow});
  await target.annotatorLoaded;activeEditor=target;if(!deferShow)focusManaged(target);return{id:target.id};
}
async function requestAppend(target,captureId,editorCaptureId){
  captureIdentifier(captureId);captureIdentifier(editorCaptureId);
  if(!windowMatches(target,'editor.html','capture',editorCaptureId))return false;
  const contents=target.webContents;
  return new Promise(resolve=>{
    const requestId=require('node:crypto').randomUUID();let finished=false;
    const finish=value=>{if(finished)return;finished=true;clearTimeout(timer);pendingAppends.delete(requestId);target.removeListener('closed',closed);contents.removeListener('did-start-navigation',navigating);resolve(value===true);};
    const closed=()=>finish(false),navigating=(_event,_url,_inPlace,mainFrame)=>{if(mainFrame)finish(false);};
    const timer=setTimeout(()=>finish(false),15000);
    pendingAppends.set(requestId,{win:target,editorCaptureId,finish});target.once('closed',closed);contents.on('did-start-navigation',navigating);
    try{contents.send('append-capture',{requestId,captureId});}catch{finish(false);}
  });
}

function designBytes(value){
  if(!(value instanceof ArrayBuffer)&&!ArrayBuffer.isView(value))throw new Error('Design data must be bytes.');
  const bytes=value instanceof ArrayBuffer?Buffer.from(value):Buffer.from(value.buffer,value.byteOffset,value.byteLength);
  if(!bytes.length||bytes.length>256*1024*1024)throw new Error('Invalid design size.');return bytes;
}
function designFilename(value){
  if(typeof value!=='string'||value.length>220)throw new Error('Invalid design filename.');
  const name=value.startsWith('Annotator Desk/')?value.slice('Annotator Desk/'.length):value;
  if(!name||name!==path.basename(name)||/[\\/:*?"<>|\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)||!['.png','.json'].includes(path.extname(name).toLowerCase()))throw new Error('Choose a PNG or JSON design filename without a path.');
  return name;
}

function createWindow(page, query = {}, { deferShow = false } = {}) {
  if(!allowedPages.has(page))throw new Error('Unsupported application page.');
  const captureWindow = page === 'capture.html';
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = new BrowserWindow({
    width: captureWindow ? 900 : 1440,
    height: captureWindow ? 700 : 960,
    ...(captureWindow ? { x: Math.round(area.x + (area.width - 900) / 2), y: Math.round(area.y + (area.height - 700) / 2), frame: false, resizable: false, maximizable: false, fullscreenable: false } : {}),
    minWidth: page === 'editor.html' ? 1050 : 760, minHeight: page === 'editor.html' ? 680 : 560, show: false,
    title: 'Annotator Desk', icon: path.join(root, 'icons', 'icon-128.png'),
    backgroundColor: '#090b12',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !testing }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!trusted(url)) event.preventDefault(); });
  win.webContents.on('will-prevent-unload', event => {
    if(testing){if(app.annotatorTestDiscardChanges===true)event.preventDefault();return;}
    const design=page==='mockup.html'||page==='review.html';
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Keep editing', 'Discard changes'], defaultId: 0, cancelId: 0,
      title: design?'Local save pending':'Unsaved annotation', message: design?'Leave before these local changes finish saving?':'Discard this unsaved annotation?',
      detail: design?'Keep editing to let the local save finish or retry a failed save. Discard changes leaves without saving the latest edits.':'Use Add to List to keep the screenshot and written instructions.'
    });
    if (choice === 1) event.preventDefault();
    else quitting = false;
  });
  win.once('ready-to-show', () => { if (!testing && !deferShow && page !== 'open-files.html') win.show(); });
  if (captureWindow) win.on('moved', () => win.webContents.send('displays-changed'));
  win.on('close', event => {
    if (win === home && !quitting && BrowserWindow.getAllWindows().length > 1) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => {
    windowRoutes.delete(win.id);
    if (!quitting && home && !home.isDestroyed() && !capturing && BrowserWindow.getAllWindows().length === 1 && !testing) home.show();
  });
  windowRoutes.set(win.id,{page,query:{...query}});
  win.annotatorLoaded=win.loadFile(path.join(root, 'pages', page), { query });
  void win.annotatorLoaded.catch(error=>console.error('Could not load application page:',error.message));
  return win;
}

function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!trusted(event.senderFrame?.url) || event.senderFrame !== event.sender.mainFrame) {
      const detail=testing?' '+JSON.stringify({name,observedUrl:event.senderFrame?.url,mainFrameUrl:event.sender.mainFrame?.url,isMainFrame:event.senderFrame===event.sender.mainFrame,expectedPages:[...allowedPages].map(page=>new URL(page,pagesRoot).href)}):'';
      throw new Error('Untrusted request.'+detail);
    }
    if (replacingRequest && ['capture', 'open-editor', 'open-editor-fresh', 'append-to-editor'].includes(name)) throw new Error('Wait for the current review replacement to finish.');
    return fn(BrowserWindow.fromWebContents(event.sender), ...args);
  });
}

async function uniqueWrite(directory, filename, bytes) {
  await fs.mkdir(directory, { recursive: true });
  const parsed = path.parse(path.basename(filename));
  for (let suffix = 0; suffix < 10000; suffix++) {
    const target = path.join(directory, `${parsed.name}${suffix ? ` (${suffix})` : ''}${parsed.ext}`);
    try { await fs.writeFile(target, bytes, { flag: 'wx' }); return target; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Too many files with this name.');
}

function imageBytes(value) {
  const bytes = Buffer.from(value);
  if (!bytes.length || bytes.length > 256 * 1024 * 1024) throw new Error('Invalid image size.');
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('The image could not be opened.');
  return image;
}

function installHandlers() {
  handle('replace-review-result', (win, id, result) => {
    requirePage(win, ['editor.html']);
    const pending = replacementReplies.get(id);
    if (!pending || pending.win !== win) throw new Error('This replacement request is unavailable.');
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid replacement response.');
    pending.finish(result.error ? new Error(String(result.error).slice(0, 1000)) : null, result);
  });
  const openEntry = (win, id) => {
    requirePage(win, ['open-files.html']);
    const entry = pendingOpens.get(id);
    if (!entry || entry.win !== win || entry.done || !windowMatches(win, 'open-files.html', 'request', id)) throw new Error('This import request is unavailable.');
    return entry;
  };
  handle('claim-open-files', (win, id) => {
    const entry = openEntry(win, id);
    if (entry.claimed) throw new Error('This import request has already been claimed.');
    entry.claimed = true; const images = entry.images; entry.images = null;
    return { captureId: entry.captureId, images };
  });
  handle('finish-open-files', async (win, id, message) => {
    const entry = openEntry(win, id);
    if (!entry.claimed || entry.launched) throw new Error('This import request cannot be completed again.');
    if (message !== null) { await completeOpen(entry, new Error(String(message).slice(0, 1000))); focusManaged(win); return; }
    entry.launched = true;
    await exactEditor(entry.captureId, entry.command.replaceCurrent === true);
    if (!testing && home && !home.isDestroyed()) home.hide();
    win.close();
  });
  handle('current-window-id',win=>win.id);
  handle('find-design',(win,kind,id)=>{requirePage(win,['editor.html','mockup.html','review.html']);designIdentifier(kind,id);const target=findWindow(`${kind}.html`,'session',id);return target?{id:target.id}:null;});
  handle('open-design',async(win,kind,id)=>{
    requirePage(win,['editor.html','mockup.html','review.html']);designIdentifier(kind,id);
    let target=findWindow(`${kind}.html`,'session',id);if(!target)target=createWindow(`${kind}.html`,{session:id});
    await target.annotatorLoaded;focusManaged(target);return{id,tabId:target.id};
  });
  handle('focus-window',(win,id)=>{
    requirePage(win,['editor.html','queue.html','mockup.html','review.html']);if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid window identifier.');return focusManaged(BrowserWindow.fromId(id));
  });
  handle('refresh-design-review',(win,id)=>{
    requirePage(win,['editor.html','review.html']);designIdentifier('review',id);let count=0;
    for(const target of BrowserWindow.getAllWindows())if(windowMatches(target,'review.html','session',id)){target.webContents.send('design-review-refresh',{sessionId:id});count++;}
    return{notified:count};
  });
  handle('find-editor',(win,id)=>{requirePage(win,['editor.html','queue.html','mockup.html','review.html']);captureIdentifier(id);const target=findWindow('editor.html','capture',id);return target?{id:target.id}:null;});
  handle('open-editor-fresh',async(win,id)=>{requirePage(win,['editor.html','queue.html','mockup.html']);return exactEditor(id);});
  handle('append-to-editor',async(win,request)=>{
    requirePage(win,['mockup.html']);
    if(!request||typeof request!=='object'||Array.isArray(request)||!Number.isSafeInteger(request.editorTabId)||request.editorTabId<1)throw new Error('Invalid append target.');
    captureIdentifier(request.editorCaptureId);captureIdentifier(request.captureId);
    const target=BrowserWindow.fromId(request.editorTabId);
    if(!windowMatches(target,'editor.html','capture',request.editorCaptureId))return{accepted:false};
    const accepted=await requestAppend(target,request.captureId,request.editorCaptureId);
    if(accepted&&windowMatches(target,'editor.html','capture',request.editorCaptureId))try{focusManaged(target);}catch{}
    return{accepted};
  });
  handle('download-design',async(win,value,filename)=>{
    requirePage(win,['mockup.html','review.html']);const name=designFilename(filename);let bytes=designBytes(value);
    if(path.extname(name).toLowerCase()==='.png')bytes=imageBytes(bytes).toPNG();
    else{if(bytes.length>8*1024*1024)throw new Error('The review report is too large.');try{JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw new Error('The review report is not valid JSON.');}}
    return uniqueWrite(testing?path.resolve(process.env.ANNOTATOR_TEST_OUTPUT):path.join(app.getPath('downloads'),'Annotator Desk'),name,bytes);
  });
  handle('screenshot-settings', () => screenshotFolder.settings);
  handle('save-screenshot-settings', (_win, value) => screenshotFolder.save(value));
  handle('pick-screenshot-folder', async win => {
    const result = await dialog.showOpenDialog(win, { title: 'Choose screenshots folder', defaultPath: screenshotFolder.settings.folder || app.getPath('pictures'), properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('folder-screenshots', () => screenshotFolder.list());
  handle('open-folder-screenshot', (_win, name) => screenshotFolder.open(name));
  handle('displays', win => screen.getAllDisplays().map((display, index) => ({
    id: String(display.id), number: index + 1, label: display.label || `Display ${index + 1}`, bounds: display.bounds,
    width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor),
    primary: display.id === screen.getPrimaryDisplay().id,
    current: display.id === screen.getDisplayMatching(win.getBounds()).id
  })));
  handle('capture', async (_win, displayId, binary) => {
    if (capturing) throw new Error('A capture is already in progress.');
    const display = screen.getAllDisplays().find(item => String(item.id) === displayId);
    if (!display) throw new Error('That display is no longer connected. Refresh displays and try again.');
    capturing = true;
    const visible = BrowserWindow.getAllWindows().filter(win => win.isVisible());
    visible.forEach(win => win.hide());
    try {
      await new Promise(resolve => setTimeout(resolve, 350));
      const width = Math.round(display.size.width * display.scaleFactor);
      const height = Math.round(display.size.height * display.scaleFactor);
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      if (!sources.length) throw new Error('Windows returned no screens. Unlock or reconnect your desktop, then try Capture again.');
      const source = sources.find(item => item.display_id === String(display.id));
      if (!source || source.thumbnail.isEmpty()) throw new Error('Windows did not return an image for this display.');
      const size = source.thumbnail.getSize();
      if (size.width !== width || size.height !== height) throw new Error(`Windows returned ${size.width} × ${size.height} instead of ${width} × ${height}. Refresh displays and try again.`);
      let warning;
      // Encode once for both the optional saved file and the editor.
      const png = source.thumbnail.toPNG();
      try { await screenshotFolder.saveCapture(png); }
      catch { warning = 'Screenshot captured, but it could not be saved to your screenshots folder. Use Save PNG in the editor to keep a file copy.'; }
      const pixels = binary === true ? {png} : {dataUrl:'data:image/png;base64,' + png.toString('base64')};
      return { ...pixels, pageTitle: `${display.label || 'Desktop'} · ${width} × ${height}`, viewport: size, devicePixelRatio: display.scaleFactor, warning };
    } finally {
      capturing = false;
      visible.forEach(win => { if (!win.isDestroyed()) win.showInactive(); });
    }
  });
  handle('editor-active', async (win, details) => {
    requirePage(win, ['editor.html']); activeEditor = win;
    if (details?.ready === true) for (const entry of pendingOpens.values()) {
      if (!entry.completing && entry.launched && details.captureId === entry.captureId && details.screenshotCount === entry.metadata.length && windowMatches(win,'editor.html','capture',entry.captureId)) {
        entry.completing = true; entry.editor = win;
        try {
          if (entry.command.replaceCurrent) entry.replacement = await replaceOpenEditors(entry, win);
          focusManaged(win);
          await completeOpen(entry);
        } catch (error) { await completeOpen(entry, error); }
      }
    }
  });
  handle('append-capture-result', (win, requestId, accepted) => {
    const pending = pendingAppends.get(requestId);
    if (pending?.win === win&&windowMatches(win,'editor.html','capture',pending.editorCaptureId)) pending.finish(accepted === true);
  });
  handle('open-editor', async (_win, id) => {
    if (typeof id !== 'string' || !/^capture-[\w-]+$/.test(id)) throw new Error('Invalid capture.');
    const existing = activeEditor;
    let accepted = false;
    if (existing && !existing.isDestroyed()) {
      const existingId=pageOf(existing)==='editor.html'?new URL(existing.webContents.getURL()).searchParams.get('capture'):null;
      if(existingId)accepted=await requestAppend(existing,id,existingId);
    }
    if (accepted && !existing.isDestroyed()) {
      if (!testing) { existing.show(); existing.focus(); }
    } else activeEditor = createWindow('editor.html', { capture: id });
    if (!testing) home.hide();
  });
  handle('open-lists', () => {
    const existing = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith(`${pagesRoot}queue.html`));
    if (existing) { if(!testing){existing.show(); existing.focus();} } else createWindow('queue.html');
  });
  handle('close-window', win => { if (win === home) app.quit(); else win.close(); });
  handle('minimize-window', win => win.minimize());
  handle('capture-home', (win, keepEditor) => { if (!testing) { home.show(); home.focus(); } if (win !== home && !keepEditor) win.close(); });
  handle('copy-text', (_win, text) => { if (typeof text !== 'string') throw new Error('Invalid text.'); return appClipboard.writeText(text); });
  handle('copy-image', (_win, bytes) => appClipboard.write([new ClipboardItem({ 'image/png': new Blob([imageBytes(bytes).toPNG()], { type: 'image/png' }) })]));
  handle('paste-image', async () => {
    for (const item of await appClipboard.read()) {
      const type = item.types.find(type => type === 'image/png') || item.types.find(type => type.startsWith('image/'));
      if (!type) continue;
      const image = imageBytes(await (await item.getType(type)).arrayBuffer());
      return { dataUrl: image.toDataURL(), pageTitle: 'Clipboard image', viewport: image.getSize(), devicePixelRatio: 1 };
    }
    throw new Error('There is no image on the clipboard.');
  });
  handle('import-image', async win => {
    const result = await dialog.showOpenDialog(win, { title: 'Open images', properties: ['openFile','multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] });
    if (result.canceled) return null;
    if (result.filePaths.length > 1) {
      await openCommand({paths:result.filePaths, receipt:null});
      return null;
    }
    const file = result.filePaths[0];
    if ((await fs.stat(file)).size > 256 * 1024 * 1024) throw new Error('Choose an image smaller than 256 MB.');
    const image = imageBytes(await fs.readFile(file));
    return { dataUrl: image.toDataURL(), pageTitle: path.basename(file), viewport: image.getSize(), devicePixelRatio: 1 };
  });
  handle('save-image', async (win, bytes) => {
    const image = imageBytes(bytes);
    const result = await dialog.showSaveDialog(win, { title: 'Save annotated screenshot', defaultPath: path.join(app.getPath('pictures'), `Annotation-${Date.now()}.png`), filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (result.canceled) return null;
    await fs.writeFile(result.filePath, image.toPNG());
    return result.filePath;
  });
  handle('save-review', async (win, value) => {
    requirePage(win,['queue.html']);
    if (!(value instanceof ArrayBuffer) || !value.byteLength || value.byteLength > 256*1024*1024) throw Error('Invalid review size.');
    const bytes=Buffer.from(value);
    if (!bytes.subarray(0,15).equals(Buffer.from('<!doctype html>'))) throw Error('Invalid review file.');
    const folder=testing ? path.resolve(process.env.ANNOTATOR_TEST_OUTPUT) : path.join(app.getPath('downloads'),'Annotator Desk');
    return uniqueWrite(folder,'Review-'+Date.now()+'.html',bytes);
  });
  handle('save-archive', async (_win, bytes, filename) => {
    if (typeof filename !== 'string' || !filename.endsWith('.zip')) throw new Error('Invalid package filename.');
    return uniqueWrite(testing ? path.resolve(process.env.ANNOTATOR_TEST_OUTPUT) : path.join(app.getPath('downloads'), 'Annotator Desk'), path.basename(filename), Buffer.from(bytes));
  });
  handle('notes-changed', () => {
    BrowserWindow.getAllWindows().forEach(win => win.webContents.send('notes-changed'));
  });
}

// Chromium may reorder switches in second-instance argv. Forward the original
// argument array as structured data so file order and --receipt stay intact.
if (!app.requestSingleInstanceLock({ annotatorLaunchArgs: process.argv })) app.quit();
else {
  // Windows delivers this through a synchronous native message. COM calls must
  // wait until that message returns (otherwise RPC_E_CANTCALLOUT_ININPUTSYNCCALL).
  app.on('second-instance', (_event, argv, _cwd, data) => {
    const original = data?.annotatorLaunchArgs;
    const args = Array.isArray(original) && original.length <= 200 && original.every(value => typeof value === 'string') ? original : argv;
    setImmediate(() => { void startupReady.then(() => dispatchLaunch(args)).catch(reportOpenError); });
  });
  startupReady = app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const { session } = require('electron');
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    const { ScreenshotFolder } = require('./screenshot-folder.cjs');
    screenshotFolder = new ScreenshotFolder(path.join(app.getPath('userData'), 'screenshots-settings.json'), nativeImage, () => {
      if (home && !home.isDestroyed()) home.webContents.send('folder-screenshots-changed');
    });
    await screenshotFolder.initialize();
    installHandlers();
    home = createWindow('capture.html');
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, () => {
      if (home && !home.isDestroyed()) home.webContents.send('displays-changed');
    });
    dispatchLaunch(process.argv, false);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => screenshotFolder?.close());
  app.on('window-all-closed', () => app.quit());
}
