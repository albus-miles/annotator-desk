import { getActiveSession, saveCapture, createId } from '../src/db.js';

const requestId = new URLSearchParams(location.search).get('request');
try {
  const batch = await window.desktop.claimOpenFiles(requestId);
  const screenshots = [];
  for (const image of batch.images) {
    const { dataUrl, ...metadata } = image;
    screenshots.push({ ...metadata, id: createId('screenshot'), originalBlob: await (await fetch(dataUrl)).blob() });
  }
  const session = await getActiveSession();
  await saveCapture({ ...screenshots[0], id: batch.captureId, sessionId: session.id,
    initialScreenshots: screenshots, initialActiveScreenshotId: screenshots[0].id });
  await window.desktop.finishOpenFiles(requestId, null);
} catch (error) {
  document.querySelector('#status').textContent = error.message || 'The screenshots could not be opened.';
  await window.desktop.finishOpenFiles(requestId, String(error.message || error)).catch(() => {});
}
