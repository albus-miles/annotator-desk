import { getCapture, saveCapture, deleteCapture, createId } from '../src/db.js';
const captureId = new URLSearchParams(location.search).get('capture');
const $ = id => document.getElementById(id);
let capture, sections = [], start = 0, scale = 1, busy = false, finished = false, polling;
const urls = [];
let sectionUrls = [];
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; setTimeout(() => $('toast').hidden = true, 5000); }
function setBusy(value) { busy = value; $('complete').disabled = value || !capture?.sectionalTiles; $('undo').disabled = value || !sections.length; $('cancel').disabled = value; }
function layout() {
  if (!capture?.sectionalTiles) return;
  const width = Math.min(capture.sectionalWidth, Math.max(100, $('viewport').clientWidth - 40));
  scale = width / capture.sectionalWidth;
  $('remaining').style.width = `${width}px`;
  $('remaining').style.height = `${(capture.sectionalHeight - start) * scale}px`;
  $('pageImage').style.top = `${-start * scale}px`;
  $('pageImage').style.height = `${capture.sectionalHeight * scale}px`;
  [...$('pageImage').children].forEach((image, index) => {
    image.style.top = `${capture.sectionalTiles[index].y * scale}px`;
    image.style.height = `${capture.sectionalTiles[index].height * scale}px`;
  });
  $('cutLine').hidden = true;
}
function renderSections() {
  // Cuts only append or remove a tail. Keep decoded thumbnails intact.
  const list = $('sections');
  while (sectionUrls.length > sections.length) {
    URL.revokeObjectURL(sectionUrls.pop());
    list.lastElementChild.remove();
  }
  while (sectionUrls.length < sections.length) {
    const index = sectionUrls.length;
    const section = sections[index];
    const card = document.createElement('div'); card.className = 'section';
    const image = document.createElement('img'); image.alt = 'Section ' + (index+1);
    image.decoding = 'async';
    image.src = URL.createObjectURL(section.originalBlob);
    sectionUrls.push(image.src);
    const label = document.createElement('p');
    label.textContent = (index+1) + '  ·  ' + section.width + ' × ' + section.height;
    card.append(image, label); list.append(card);
  }
  $('count').textContent = sections.length;
  setBusy(busy);
}
async function saveDraft() { capture.sectionalSections = sections; await saveCapture(capture); }
async function slice(top, bottom) {
  const width = capture.sectionalWidth, height = bottom - top;
  if (height > 16000 || width * height > 64000000) throw new Error('Place another cut sooner; this section is too tall for an image.');
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  for (const tile of capture.sectionalTiles) {
    const from = Math.max(top, tile.y), to = Math.min(bottom, tile.y + tile.height);
    if (to <= from) continue;
    const bitmap = await createImageBitmap(tile.blob);
    context.drawImage(bitmap, 0, from - tile.y, width, to - from, 0, from - top, width, to - from);
    bitmap.close();
  }
  const originalBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!originalBlob) throw new Error('Could not create this section. Try a smaller section.');
  return { id: createId('section'), originalBlob, width, height, sectionTop: top, sectionBottom: bottom, pageTitle: `${capture.pageTitle} · Section ${sections.length + 1}`, url: capture.url, capturedAt: capture.capturedAt, viewport: { width, height }, scroll: { x: 0, y: top / (capture.sectionalWidth / capture.viewport.width) }, devicePixelRatio: capture.devicePixelRatio };
}
async function cut(bottom, openWhenDone = true) {
  if (bottom <= start || bottom > capture.sectionalHeight) return;
  const section = await slice(start, bottom);
  const previousStart = start;
  sections.push(section); start = bottom;
  try { await saveDraft(); } catch (error) { sections.pop(); start = previousStart; throw error; }
  renderSections(); layout(); $('viewport').scrollTop = 0;
  if (start === capture.sectionalHeight && openWhenDone) await openEditor();
}
async function openEditor() {
  if (!sections.length) return;
  const first = sections[0];
  // The section source stays saved until the editor has successfully opened.
  const result = { ...capture, originalBlob: first.originalBlob, viewport: first.viewport, initialScreenshots: sections, sectionalStatus: 'complete' };
  await saveCapture(result);
  const url = chrome.runtime.getURL(`pages/editor.html?capture=${captureId}`);
  try { await chrome.tabs.create({ url, windowId: capture.sourceWindowId }); }
  catch { await chrome.tabs.create({ url }); }
  finished = true;
  await chrome.windows.remove((await chrome.windows.getCurrent()).id);
}
// The click event rounds coordinates to whole CSS pixels. At a small zoom
// that can shift each cut by several source rows. Keep the actual pointer
// release for its matching click and use one conversion for hint and crop.
let released;
function rowAt(clientY) {
  const rect = $('remaining').getBoundingClientRect();
  return Math.min(capture.sectionalHeight, Math.max(start, start + Math.round((clientY - rect.top) / scale)));
}
$('remaining').addEventListener('pointermove', event => {
  if (busy || !capture?.sectionalTiles) return;
  const pixels = rowAt(event.clientY) - start;
  $('cutLine').style.top = pixels * scale + 'px';
  $('cutLine').firstElementChild.textContent = pixels + ' px';
  $('cutLine').hidden = !pixels;
});
$('remaining').addEventListener('pointerleave', () => $('cutLine').hidden = true);
$('remaining').addEventListener('pointerdown', () => { released = null; });
$('remaining').addEventListener('pointerup', event => {
  if (event.isPrimary && event.button === 0) released = { y:event.clientY, time:event.timeStamp, id:event.pointerId };
});
$('remaining').addEventListener('click', async event => {
  if (busy || !capture?.sectionalTiles) return;
  const matched = released && event.pointerId === released.id && event.timeStamp - released.time < 500 &&
    Math.abs(event.clientY - released.y) < 1;
  const bottom = rowAt(matched ? released.y : event.clientY);
  released = null;
  setBusy(true);
  try { await cut(bottom); } catch (error) { toast(error.message); } finally { setBusy(false); }
});
$('undo').addEventListener('click', async () => {
  if (busy || !sections.length) return;
  setBusy(true);
  try {
    const section = sections.pop(), previousStart = start; start = section.sectionTop;
    try { await saveDraft(); } catch (error) { sections.push(section); start = previousStart; throw error; }
    renderSections(); layout(); $('viewport').scrollTop = 0;
  }
  catch (error) { toast(error.message); } finally { setBusy(false); }
});
$('complete').addEventListener('click', async () => {
  if (busy) return;
  setBusy(true);
  try { if (start < capture.sectionalHeight) await cut(capture.sectionalHeight, false); await openEditor(); }
  catch (error) { toast(error.message); } finally { setBusy(false); }
});
$('cancel').addEventListener('click', async () => {
  if (busy) return;
  if (sections.length && !confirm('Discard these sections?')) return;
  await chrome.runtime.sendMessage({ type: 'cancel-sectionalizer', captureId });
  finished = true;
  if (capture?.sectionalStatus !== 'capturing') await deleteCapture(captureId);
  await chrome.windows.remove((await chrome.windows.getCurrent()).id);
});
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='z' && !event.shiftKey) {
    event.preventDefault();
    if (!busy && !event.repeat) $('undo').click();
  }
});
window.addEventListener('resize', layout);
window.addEventListener('beforeunload', event => {
  if (!finished && sections.length) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('pagehide', () => {
  clearTimeout(polling); [...urls, ...sectionUrls].forEach(url => URL.revokeObjectURL(url));
  if (!finished && capture?.sectionalStatus === 'capturing') chrome.runtime.sendMessage({ type: 'cancel-sectionalizer', captureId }).catch(() => {});
});
async function initialize() {
  capture = await getCapture(captureId);
  if (!capture) { $('status').textContent = 'This page capture is no longer available. Start Sectionalizer from the extension menu.'; return; }
  if (capture.sectionalStatus === 'capturing') {
    $('status').textContent = capture.sectionalMessage;
    $('hint').textContent = 'Keep the source tab open while the page is captured.';
    polling = setTimeout(() => initialize().catch(error => toast(error.message)), 500); return;
  }
  if (capture.sectionalStatus === 'error') { $('status').textContent = capture.sectionalMessage; $('hint').textContent = 'Return to the source page and start Sectionalizer again.'; return; }
  if (!capture.sectionalTiles?.length) throw new Error('This capture has no page images.');
  sections = capture.sectionalSections || [];
  start = sections.at(-1)?.sectionBottom || 0;
  $('pageImage').replaceChildren(...capture.sectionalTiles.map(tile => {
    const image = document.createElement('img'); image.alt = ''; image.draggable = false;
    image.src = URL.createObjectURL(tile.blob); urls.push(image.src); return image;
  }));
  $('status').hidden = true; $('remaining').style.display = 'block';
  $('hint').textContent = 'Click to cut above the line.';
  renderSections(); layout(); setBusy(false);
}
initialize().catch(error => { $('status').textContent = error.message; });
