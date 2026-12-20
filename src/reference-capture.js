export const FULL_HD_DISPLAY = Object.freeze({ name: 'Full HD', width: 1920, height: 1080 });

// Executed in the source tab's isolated world. No DOM replacement or reload:
// responsive CSS/JS reacts to the actual browser viewport, preserving the page.
export async function referencePageStep(phase, position) {
  if (position) window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
  if (phase === 'settle') {
    await new Promise(resolve => setTimeout(resolve, 250));
    await Promise.race([new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))), new Promise(resolve => setTimeout(resolve, 300))]);
    if (document.fonts) await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 500))]);
  }
  return {
    url: location.href, pageTitle: document.title || 'Untitled page',
    viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY },
    devicePixelRatio, outer: { width: outerWidth, height: outerHeight },
    screen: { left: screen.availLeft, top: screen.availTop, width: screen.availWidth,
      height: screen.availHeight, taskbar: Math.max(0, screen.height - screen.availHeight) }
  };
}

export async function captureReferenceView(tab, display = FULL_HD_DISPLAY) {
  if (!tab?.id || !tab.windowId) throw new Error('No active browser tab is available.');
  const page = async (phase, position) => {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: referencePageStep, args: [phase, position || null] });
    if (!result?.result?.viewport) throw new Error('This page does not support Full HD capture. Use the normal capture option instead.');
    return result.result;
  };
  const originalWindow = await chrome.windows.get(tab.windowId);
  const original = await page('measure'); // Check activeTab access before changing anything.
  const zoom = await chrome.tabs.getZoom(tab.id);
  let restoreBounds = originalWindow, changed = false, result, problem;
  let sourceDeactivated = false;
  const onActivated = info => { if (info.windowId === tab.windowId && info.tabId !== tab.id) sourceDeactivated = true; };
  chrome.tabs.onActivated.addListener(onActivated);
  const windowBounds = win => ({ left: win.left, top: win.top, width: win.width, height: win.height });
  try {
    const currentTab = await chrome.tabs.get(tab.id);
    if (!currentTab.active || currentTab.windowId !== tab.windowId) throw new Error('Keep the source tab active while capturing its Full HD view.');
    changed = true;
    if (originalWindow.state !== 'normal') {
      // Retain the user's normal restore rectangle as well as maximized/fullscreen state.
      await chrome.windows.update(tab.windowId, { state: 'normal' });
      restoreBounds = await chrome.windows.get(tab.windowId);
    }
    const workingHeight = Math.max(400, display.height - Math.min(100, original.screen.taskbar));
    const location = { left: Math.max(original.screen.left, Math.min(originalWindow.left, original.screen.left + original.screen.width - display.width)),
      top: Math.max(original.screen.top, Math.min(originalWindow.top, original.screen.top + original.screen.height - workingHeight)) };
    await chrome.windows.update(tab.windowId, { ...location, width: display.width, height: workingHeight });
    let measurement = await page('settle', original.scroll);
    // Chrome window bounds use desktop units; innerWidth uses page CSS pixels.
    // Compensate for normal-window borders without changing the page zoom.
    for (let attempt = 0; attempt < 3 && Math.abs(measurement.viewport.width * zoom - display.width) > 1; attempt++) {
      const current = await chrome.windows.get(tab.windowId);
      const delta = display.width - measurement.viewport.width * zoom;
      await chrome.windows.update(tab.windowId, { width: Math.round(current.width + delta) });
      measurement = await page('settle', original.scroll);
    }
    if (Math.abs(measurement.viewport.width * zoom - display.width) > 2) throw new Error('Chrome could not fit the Full HD view on this display. Try the capture from your ultrawide.');
    const currentTabBeforeCapture = await chrome.tabs.get(tab.id);
    if (sourceDeactivated || !currentTabBeforeCapture.active || currentTabBeforeCapture.windowId !== tab.windowId || measurement.url !== original.url) throw new Error('The source tab changed during capture. Try again without switching tabs.');
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const check = await page('measure');
    const currentTabAfterCapture = await chrome.tabs.get(tab.id);
    if (sourceDeactivated || !currentTabAfterCapture.active || check.url !== original.url || check.viewport.width !== measurement.viewport.width || check.viewport.height !== measurement.viewport.height) throw new Error('The page or window changed during capture. Please try again.');
    result = { dataUrl, metadata: { url: measurement.url, pageTitle: measurement.pageTitle,
      viewport: measurement.viewport, scroll: measurement.scroll, devicePixelRatio: measurement.devicePixelRatio,
      referenceDisplay: { ...display, browserZoom: zoom, capture: 'responsive-viewport' } } };
  } catch (error) { problem = error; }
  finally {
    chrome.tabs.onActivated.removeListener(onActivated);
    if (changed) {
      let restoreError;
      try {
        await chrome.windows.update(tab.windowId, { state: 'normal' });
        const target = windowBounds(restoreBounds), requested = { ...target };
        let matched = false;
        // Some desktop scale factors round a requested DIP to a different native
        // pixel. Read back/correct rather than growing a normal window per capture.
        for (let attempt = 0; attempt < 3; attempt++) {
          await chrome.windows.update(tab.windowId, requested);
          const restored = await chrome.windows.get(tab.windowId);
          if (Object.keys(target).every(key => restored[key] === target[key])) { matched = true; break; }
          for (const key of Object.keys(target)) requested[key] += target[key] - restored[key];
        }
        if (originalWindow.state !== 'normal') await chrome.windows.update(tab.windowId, { state: originalWindow.state });
        if (!matched) throw new Error('Chrome could not restore the exact original window bounds.');
      } catch (error) { restoreError = error; }
      try { const current = await page('settle'); if (current.url === original.url) await page('settle', original.scroll); }
      catch { /* The original tab may have been closed/navigated by its owner. */ }
      if (restoreError) problem = new Error(`${problem ? problem.message + ' ' : ''}The original browser window could not be restored: ${restoreError.message}`);
    }
  }
  if (problem) throw problem;
  return result;
}
