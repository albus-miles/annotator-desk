import { createId, getActiveSession, saveCapture } from './db.js';

const jobs = new Map();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Runs in Chrome's isolated script world; leave the original page as we found it.
export async function sectionalPageStep(phase, y = 0) {
  const key = '__annotatorSectionalCapture';
  if (phase === 'restore') {
    const state = globalThis[key];
    if (!state) return;
    clearTimeout(state.timeout);
    state.hidden.forEach(({ element, properties }) => {
      for (const [property, value, priority] of properties) {
        if (value) element.style.setProperty(property, value, priority);
        else element.style.removeProperty(property);
      }
    });
    state.style.remove();
    window.scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
    delete globalThis[key];
    return;
  }
  if (phase === 'prepare') {
    if (globalThis[key]) throw new Error('This page is already being captured.');
    const style = document.createElement('style');
    style.textContent = '* { scroll-behavior: auto !important; scroll-snap-type: none !important; animation-play-state: paused !important; caret-color: transparent !important; }';
    document.documentElement.append(style);
    globalThis[key] = { x: window.scrollX, y: window.scrollY, style, hidden: new Map() };
  }
  const state = globalThis[key];
  if (!state) throw new Error('The page changed during capture. Start Sectionalizer again.');
  // Restore even if the extension/window closes or its worker stops unexpectedly.
  clearTimeout(state.timeout);
  state.timeout = setTimeout(() => sectionalPageStep('restore'), 20000);
  if (phase === 'scroll' && y > 0) {
    for (const element of document.querySelectorAll('body *')) {
      const position = getComputedStyle(element).position;
      if ((position === 'fixed' || position === 'sticky') && !state.hidden.has(element)) {
        const properties = position === 'fixed' ? ['visibility'] : ['position', 'top', 'bottom', 'left', 'right'];
        state.hidden.set(element, { element, properties: properties.map(property => [property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]) });
        if (position === 'fixed') element.style.setProperty('visibility', 'hidden', 'important');
        else {
          // Sticky content still belongs in its normal place in the document.
          // Disable sticking instead of hiding that content from every section.
          element.style.setProperty('position', 'relative', 'important');
          for (const property of ['top', 'bottom', 'left', 'right']) element.style.setProperty(property, 'auto', 'important');
        }
      }
    }
  }
  window.scrollTo({ left: 0, top: y, behavior: 'instant' });
  await new Promise(resolve => setTimeout(resolve, 350));
  const images = [...document.images].filter(image => {
    const rect = image.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight && !image.complete;
  });
  await Promise.race([
    Promise.all(images.map(image => image.decode().catch(() => {}))),
    new Promise(resolve => setTimeout(resolve, 1500))
  ]);
  return {
    url: location.href, pageTitle: document.title || 'Untitled page',
    viewport: { width: innerWidth, height: innerHeight },
    height: Math.max(document.scrollingElement?.scrollHeight || 0, innerHeight),
    y: scrollY, devicePixelRatio
  };
}

export function cancelSectionalCapture(id) {
  const job = jobs.get(id);
  if (job) job.canceled = true;
}

export async function startSectionalCapture(tab) {
  if (!tab?.id || !tab.windowId) throw new Error('Open a webpage before starting Sectionalizer.');
  if ([...jobs.values()].some(job => job.tabId === tab.id)) throw new Error('Sectionalizer is already capturing this page.');
  const id = createId('capture');
  const job = { tabId: tab.id, canceled: false };
  // Reserve synchronously so two quick menu clicks cannot alter the same page.
  jobs.set(id, job);
  const session = await getActiveSession().catch(error => { jobs.delete(id); throw error; });
  const record = { id, sessionId: session.id, sourceWindowId: tab.windowId, sectionalStatus: 'capturing', sectionalMessage: 'Preparing the page…', capturedAt: new Date().toISOString(), pageTitle: tab.title || 'Page', url: tab.url || '' };
  let popup;
  const step = async (phase, y = 0) => {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: sectionalPageStep, args: [phase, y] });
    return result.result;
  };
  try {
    await saveCapture(record);
    popup = await chrome.windows.create({ url: chrome.runtime.getURL(`pages/sectionalizer.html?capture=${id}`), type: 'popup', width: 1100, height: 850, focused: false });
    const first = await step('prepare');
    Object.assign(record, first, { scroll: { x: 0, y: 0 } });
    const tiles = [];
    let nextY = 0, lastCapture = 0, ratio;
    for (let index = 0; index < 120; index++) {
      if (job.canceled) throw new Error('Capture canceled.');
      const metadata = await step('scroll', nextY);
      if (metadata.url !== first.url || metadata.viewport.width !== first.viewport.width || metadata.viewport.height !== first.viewport.height) throw new Error('The page or viewport changed during capture. Start Sectionalizer again.');
      if (metadata.height > 100000) throw new Error('This page is too long. Use a shorter page or a filtered view.');
      const source = await chrome.tabs.get(tab.id);
      if (!source.active) throw new Error('The source tab changed. Return to the page and start Sectionalizer again.');
      await wait(Math.max(0, 650 - (Date.now() - lastCapture)));
      if (job.canceled) throw new Error('Capture canceled.');
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      lastCapture = Date.now();
      const blob = await (await fetch(dataUrl)).blob();
      const bitmap = await createImageBitmap(blob);
      if (ratio == null) ratio = bitmap.width / first.viewport.width;
      if (Math.abs(bitmap.height - first.viewport.height * ratio) > 3 || Math.abs(bitmap.width - first.viewport.width * ratio) > 3) {
        bitmap.close(); throw new Error('Chrome returned an unexpected viewport image. Keep the page size unchanged and try again.');
      }
      tiles.push({ blob, y: Math.round(metadata.y * ratio), width: bitmap.width, height: bitmap.height });
      bitmap.close();
      const end = metadata.y + first.viewport.height;
      if (end >= metadata.height - 1) {
        Object.assign(record, { sectionalStatus: 'ready', sectionalTiles: tiles, sectionalWidth: tiles[0].width, sectionalHeight: Math.round(metadata.height * ratio), sectionalSections: [], sectionalMessage: '' });
        await saveCapture(record);
        if (popup?.id) await chrome.windows.update(popup.id, { focused: true }).catch(() => {});
        return id;
      }
      if (end <= nextY && index > 0) throw new Error('This page did not scroll. Sectionalizer needs a normally scrolling page.');
      nextY = end;
      record.sectionalMessage = `Capturing page… ${Math.min(99, Math.round(end / metadata.height * 100))}%`;
      await saveCapture(record);
    }
    throw new Error('This page is too long or keeps adding content. Use a shorter page.');
  } catch (error) {
    record.sectionalStatus = 'error';
    record.sectionalMessage = error.message || 'Could not capture this page.';
    await saveCapture(record);
    if (!popup) throw error;
  } finally {
    await step('restore').catch(() => {});
    jobs.delete(id);
  }
}
