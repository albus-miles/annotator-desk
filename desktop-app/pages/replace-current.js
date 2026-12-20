import { openDatabase } from '../src/db.js';
import { listEditorDrafts, deleteEditorDraft } from '../src/editor-drafts.js';

async function captures(operation, mode = 'readonly') {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('captures', mode); let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Review cleanup failed.'));
    try { operation(tx.objectStore('captures'), value => { result = value; }); }
    catch (error) { tx.abort(); reject(error); }
  });
}

async function clearPendingReview(keepId) {
  const previous = await captures((store, result) => {
    const request = store.getAllKeys(); request.onsuccess = () => result(request.result);
  });
  if (!previous.includes(keepId)) throw new Error('The staged replacement is no longer available.');
  const removedCaptureIds = previous.filter(id => id !== keepId);
  const removedDraftIds = (await listEditorDrafts()).map(item => item.captureId).filter(id => id !== keepId);
  for (const id of removedDraftIds) await deleteEditorDraft(id);
  await captures(store => { for (const id of removedCaptureIds) store.delete(id); }, 'readwrite');
  return { removedCaptureIds, removedDraftIds };
}

// Main-process request tokens are bound to one exact editor and operation.
// Stopping and draining old writers prevents a late autosave resurrecting work.
export function registerReplacementEditor({ prepare, resume, captureId }) {
  let frozen = null;
  window.desktop.onReplaceReview(async request => {
    let result;
    try {
      if (request.operation === 'prepare') {
        if (frozen) throw new Error('This review is already being replaced.');
        frozen = request.generation;
        try { await prepare(); } catch (error) { resume(); frozen = null; throw error; }
        result = { prepared: true };
      } else if (request.operation === 'resume') {
        if (frozen === request.generation) { resume(); frozen = null; }
        result = { resumed: true };
      } else if (request.operation === 'commit' && request.captureId === captureId) {
        result = await clearPendingReview(captureId);
      } else throw new Error('Invalid replacement request.');
    } catch (error) { result = { error: String(error.message || error) }; }
    await window.desktop.replaceReviewResult(request.requestId, result);
  });
}
