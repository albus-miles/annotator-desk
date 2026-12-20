import {icon} from './ui.js';
import {readScreenshots} from '../src/image-files.js';
import { createId, getActiveSession, saveCapture, saveRecentCapture, listRecentCaptures, getSetting, setSetting } from '../src/db.js';
import { layoutMonitors } from './monitor-layout.js';
const status = document.querySelector('#status');
const layout = document.querySelector('#monitorLayout');
const menu = document.querySelector('#delayMenu');
let displays = [];
let selectedId;
let manualSelection = false;
let delay = 0;
let busy = false;
let cancelTimer = null;
let recentUrls = [];
let refreshSequence = 0;
let recentFolder = '';
let recentRefreshing = false;
let recentRefreshAgain = false;
let recentFingerprint = '';
let monitorKey = '';

function setBusy(value) {
  busy = value;
  for (const id of ['capture', 'import', 'paste', 'refresh', 'timer']) document.getElementById(id).disabled = value;
  document.querySelectorAll('.monitor-tile,.recent-tile').forEach(button => { button.disabled = value; });
  if (value) toggleTimer(false);
}
function selectDisplay(id) {
  selectedId = id;
  manualSelection = true;
  renderDisplays();
}
function renderDisplays() {
  const geometry = layoutMonitors(displays, layout.clientWidth, layout.clientHeight, 18);
  const key = JSON.stringify(geometry);
  if (key !== monitorKey) {
    monitorKey = key;
    layout.replaceChildren(...geometry.map(item => {
      const tile = document.createElement('button');
      tile.className = 'monitor-tile'; tile.type = 'button'; tile.dataset.displayId = item.id;
      tile.setAttribute('aria-label', 'Display ' + item.number + ': ' + item.label + ', ' + item.width + ' by ' + item.height);
      tile.title = item.label + ' · ' + item.width + ' × ' + item.height + ' (' + item.number + ')';
      Object.assign(tile.style, { left:item.x+'px',top:item.y+'px',width:item.tileWidth+'px',height:item.tileHeight+'px' });
      const number = document.createElement('strong');
      number.textContent = String(item.number);
      const size = document.createElement('small');
      size.textContent = item.width + ' × ' + item.height;
      size.hidden = item.tileWidth < 112 || item.tileHeight < 84;
      tile.append(number, size, icon('check'));
      tile.addEventListener('click', () => selectDisplay(item.id));
      return tile;
    }));
  }
  for (const tile of layout.children) {
    tile.setAttribute('aria-pressed', String(tile.dataset.displayId === selectedId));
    tile.disabled = busy;
  }
  const selected = displays.find(item => item.id === selectedId);
  document.querySelector('#selectedDisplay').textContent = selected ? selected.label : 'No display available';
  document.querySelector('#capture').disabled = busy || !selected;
}
async function refresh(reset = false) {
  const sequence = ++refreshSequence;
  if (reset) manualSelection = false;
  const updated = await window.desktop.displays();
  if (sequence !== refreshSequence) return;
  displays = updated;
  if (!manualSelection || !displays.some(item => item.id === selectedId)) selectedId = (displays.find(item => item.current) || displays.find(item => item.primary) || displays[0])?.id;
  renderDisplays();
}
function toggleTimer(open = menu.hidden) {
  menu.hidden = !open;
  document.querySelector('#timer').setAttribute('aria-expanded', String(open));
}
function renderTimer() {
  document.querySelector('#delayLabel').textContent = delay ? `${delay}s` : 'Off';
  document.querySelector('#timer').setAttribute('aria-label', `Capture delay: ${delay ? `${delay} seconds` : 'off'}`);
  menu.querySelectorAll('[data-delay]').forEach(button => button.setAttribute('aria-checked', String(Number(button.dataset.delay) === delay)));
}
async function renderRecent() {
  if (recentRefreshing) { recentRefreshAgain = true; return; }
  recentRefreshing = true;
  try {
  const source = await window.desktop.folderScreenshots();
  recentFolder = source.folder;
  const records = source.folder ? source.images.map(item => ({ id: item.name, pageTitle: item.name, capturedAt: item.modifiedAt, revision:item.revision, thumbnail: item.thumbnail, fromFolder: true })) : await listRecentCaptures();
  const label = document.querySelector('#recentSource');
  label.textContent = source.error || source.folder || '';
  label.title = source.error ? `${source.folder}\n${source.error}` : source.folder || 'Recent captures';
  label.classList.toggle('error', Boolean(source.error));
  const fingerprint = JSON.stringify([source.folder, source.error, ...records.map(record => [record.id, record.capturedAt, record.revision])]);
  if (fingerprint === recentFingerprint) return;
  recentFingerprint = fingerprint;
  recentUrls.forEach(url => URL.revokeObjectURL(url)); recentUrls = [];
  const tiles = records.map(record => {
    const tile = document.createElement('button'); tile.className = 'recent-tile'; tile.type = 'button'; tile.dataset.captureId = record.id; tile.disabled = busy;
    const date = new Date(record.capturedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    tile.title = `${record.pageTitle || 'Screenshot'} · ${date}`;
    tile.setAttribute('aria-label', `Reopen screenshot: ${tile.title}`);
    const image = document.createElement('img'); image.alt = record.pageTitle || 'Screenshot';
    image.src = record.thumbnail || URL.createObjectURL(record.thumbnailBlob || record.originalBlob); if (!record.thumbnail) recentUrls.push(image.src);
    const caption = document.createElement('span'); caption.textContent = record.fromFolder ? record.pageTitle : date;
    tile.append(image, caption);
    tile.addEventListener('click', () => run(async () => {
      if (record.fromFolder) return window.desktop.openFolderScreenshot(record.id);
      await openRecord(record, false);
    }));
    return tile;
  });
  if (!tiles.length) {
    const empty = document.createElement('button');
    empty.className = 'empty-recent';
    empty.type = 'button';
    empty.append(icon('image'), 'Drop images here');
    empty.onclick = () => document.querySelector('#import').click();
    tiles.push(empty);
  }
  document.querySelector('#recentScreenshots').replaceChildren(...tiles);
  document.querySelector('#recentCount').textContent = records.length ? String(records.length) : '';
  } finally {
    recentRefreshing = false;
    if (recentRefreshAgain) { recentRefreshAgain = false; void renderRecent().catch(error => { status.textContent = error.message; }); }
  }
}
async function thumbnail(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 360/bitmap.width, 220/bitmap.height);
  canvas.width = Math.max(1,Math.round(bitmap.width*scale));
  canvas.height = Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .8));
}
async function openRecord(record, remember = true) {
  const session = await getActiveSession();
  const capture = { ...record, id: createId('capture'), sessionId: session.id };
  await saveCapture(capture);
  // The editor only depends on the capture. Keep recent thumbnail generation
  // and network folder scans off the critical path to the first usable frame.
  await window.desktop.openEditor(capture.id);
  status.textContent = capture.warning || '';
  if (remember && !recentFolder) {
    try { await saveRecentCapture({ ...capture, thumbnailBlob: await thumbnail(capture.originalBlob) }); }
    catch { status.textContent = 'Opened. Recent history could not be updated.'; }
  }
  void refreshFolderView();
}
async function openImage(image) {
  if (!image) return;
  const { dataUrl, png, ...metadata } = image;
  const originalBlob = png ? new Blob([png], { type:'image/png' }) : await (await fetch(dataUrl)).blob();
  await openRecord({ ...metadata, originalBlob, capturedAt: image.capturedAt || new Date().toISOString(), url: '', scroll: null });
}
async function run(operation) {
  if (busy) return;
  setBusy(true);
  status.textContent='';
  try { await openImage(await operation()); }
  catch (error) { status.textContent = error.message; }
  finally { setBusy(false); renderDisplays(); document.querySelector('#cancel').hidden = true; }
}
document.querySelector('#capture').addEventListener('click', () => {
  const captureDisplay = selectedId;
  run(async () => {
    const cancel = document.querySelector('#cancel');
    cancel.hidden = !delay;
    for (let remaining = delay; remaining > 0; remaining--) {
      status.textContent = 'Capturing in ' + remaining + '…';
      const canceled = await new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), 1000);
        cancelTimer = () => { clearTimeout(timer); resolve(true); };
      });
      cancelTimer = null;
      if (canceled) { status.textContent = 'Capture canceled.'; return null; }
    }
    cancel.hidden = true; status.textContent = 'Capturing…';
    return window.desktop.capture(captureDisplay, true);
  });
});
document.querySelector('#cancel').addEventListener('click', () => cancelTimer?.());
document.querySelector('#timer').addEventListener('click', () => toggleTimer());
menu.querySelectorAll('[data-delay]').forEach(button => button.addEventListener('click', () => {
  delay = Number(button.dataset.delay); renderTimer(); toggleTimer(false); document.querySelector('#timer').focus();
  setSetting('captureDelay', delay).catch(error => { status.textContent = error.message; });
}));
document.addEventListener('click', event => { if (!event.target.closest('.timer-control')) toggleTimer(false); });
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || event.defaultPrevented) return;
  if (event.key === 'Escape') { toggleTimer(false); cancelTimer?.(); return; }
  if (event.altKey || event.metaKey || event.repeat || busy) return;
  if (event.ctrlKey && ['v','o'].includes(event.key.toLowerCase())) {
    event.preventDefault();
    document.getElementById(event.key.toLowerCase()==='v'?'paste':'import').click();
    return;
  }
  if (event.ctrlKey || !menu.hidden) return;
  if (/^[1-9]$/.test(event.key) && displays[Number(event.key)-1]) {
    selectDisplay(displays[Number(event.key)-1].id);
    document.querySelector('.monitor-tile[aria-pressed=true]').focus();
  }
  if (event.key === 'Enter' && (event.target===document.body || event.target.matches('.monitor-tile'))) {
    event.preventDefault();
    document.querySelector('#capture').click();
  }
});
document.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (!busy && !document.querySelector('dialog[open]')) document.body.classList.add('dropping');
});
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) document.body.classList.remove('dropping');
});
document.addEventListener('drop', event => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length || busy || document.querySelector('dialog[open]')) return;
  void run(async () => {
    const shots = await readScreenshots(files);
    if (shots.length===1) await openRecord(shots[0]);
    else {
      for (const shot of shots) shot.name = shot.pageTitle.replace(/\.[^.]+$/, '');
      await openRecord({...shots[0], initialScreenshots:shots}, false);
    }
  });
});
document.querySelector('#import').addEventListener('click', () => run(() => window.desktop.importImage()));
document.querySelector('#paste').addEventListener('click', () => run(() => window.desktop.pasteImage()));
document.querySelector('#lists').addEventListener('click', () => window.desktop.openLists());
document.querySelector('#close').addEventListener('click', () => window.desktop.closeWindow());
document.querySelector('#minimize').addEventListener('click', () => window.desktop.minimizeWindow());
document.querySelector('#refresh').addEventListener('click', () => refresh().catch(error => { status.textContent = error.message; }));
window.desktop.onDisplaysChanged(() => refresh().catch(error => { status.textContent = error.message; }));
window.desktop.onHomeOpened(() => { refresh(true).catch(error => { status.textContent = error.message; }); void refreshFolderView(); });
async function refreshFolderView() { try { await renderRecent(); } catch (error) { status.textContent = error.message; } }
window.desktop.onFolderScreenshotsChanged(refreshFolderView);
window.addEventListener('focus', refreshFolderView);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshFolderView(); });
// Directory events can be missed on network drives or when a folder is recreated.
setInterval(() => { if (!document.hidden) void refreshFolderView(); }, 4000);
const settingsDialog = document.querySelector('#settingsDialog');
document.querySelector('#settings').addEventListener('click', async () => {
  try {
    const settings = await window.desktop.screenshotSettings();
    document.querySelector('#screenshotFolder').value = settings.folder;
    document.querySelector('#saveCapturesToFolder').checked = settings.saveCaptures;
    document.querySelector('#settingsError').textContent = '';
    settingsDialog.showModal();
  } catch (error) { status.textContent = error.message; }
});
document.querySelector('#cancelSettings').addEventListener('click', () => settingsDialog.close());
document.querySelector('#browseFolder').addEventListener('click', async () => {
  try { const folder = await window.desktop.pickScreenshotFolder(); if (folder) document.querySelector('#screenshotFolder').value = folder; }
  catch (error) { document.querySelector('#settingsError').textContent = error.message; }
});
document.querySelector('#settingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.querySelector('#saveSettings'); button.disabled = true;
  try {
    await window.desktop.saveScreenshotSettings({ folder: document.querySelector('#screenshotFolder').value, saveCaptures: document.querySelector('#saveCapturesToFolder').checked });
    settingsDialog.close(); await renderRecent(); status.textContent = 'Screenshot settings saved.';
  } catch (error) { document.querySelector('#settingsError').textContent = error.message; }
  finally { button.disabled = false; }
});
new ResizeObserver(renderDisplays).observe(layout);
async function initialize() {
  setBusy(true);
  try {
    const savedDelay = await getSetting('captureDelay'); delay = [0, 3, 5, 10].includes(savedDelay) ? savedDelay : 0; renderTimer();
    void refreshFolderView();
    await refresh(true);
  } finally { setBusy(false); renderDisplays(); }
}
initialize().catch(error => { status.textContent = error.message; });
