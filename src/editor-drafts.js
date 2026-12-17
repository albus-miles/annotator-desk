// Draft images and editor state live independently of saved notes and captures.
// Two stores keep recovery-list reads small even when drafts contain large Blobs.
const DB_NAME = 'annotator-editor-drafts';
let opening;
const pending = new Map();

function database() {
  if (opening) return opening;
  const promise = new Promise((resolve, reject) => {
    let request, settled = false;
    const fail = error => { if (!settled) { settled = true; reject(error); } };
    try { request = indexedDB.open(DB_NAME, 1); } catch (error) { fail(error); return; }
    request.onupgradeneeded = () => {
      if (settled) { request.transaction?.abort(); return; }
      try { for (const name of ['drafts', 'summaries']) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name, { keyPath: 'captureId' }); }
      catch (error) { request.transaction?.abort(); fail(error); }
    };
    request.onerror = () => fail(request.error || new Error('Draft storage could not be opened.'));
    request.onblocked = () => fail(new Error('Draft storage is busy. Close an older Annotator tab and try again.'));
    request.onsuccess = () => {
      const db = request.result;
      if (settled) { db.close(); return; }
      settled = true;
      db.onversionchange = () => { db.close(); if (opening === promise) opening = null; };
      resolve(db);
    };
  });
  opening = promise;
  // Reset after every rejection, including a synchronous open() exception. A
  // retry in the same editor/queue tab must not reuse a rejected cached promise.
  void promise.catch(() => { if (opening === promise) opening = null; });
  return promise;
}

function transaction(db, stores, mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode); let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Draft storage could not be updated.'));
    try { operation(tx, value => { result = value; }); } catch (error) { tx.abort(); reject(error); }
  });
}

function serialize(captureId, operation) {
  const next = (pending.get(captureId) || Promise.resolve()).catch(() => {}).then(operation);
  pending.set(captureId, next);
  void next.finally(() => { if (pending.get(captureId) === next) pending.delete(captureId); }).catch(() => {});
  return next;
}

export function saveEditorDraft(captureId, payload) {
  if (!captureId || !payload?.capture || !payload?.state) return Promise.reject(new Error('A complete screenshot draft is required.'));
  // The editable state already contains the originals and cropped images.
  // Multi-image launch data and page-capture tiles can dwarf the draft.
  const {initialScreenshots, sectionalTiles, sectionalSections, ...capture} = payload.capture;
  const record = { ...structuredClone({...payload,capture}), schemaVersion: 1, captureId, updatedAt: new Date().toISOString() };
  const screenshots = record.state.screenshots || [];
  const summary = { captureId, updatedAt: record.updatedAt,
    title: String(record.capture.pageTitle || screenshots[0]?.pageTitle || 'Untitled screenshot').slice(0, 200),
    screenshotCount: screenshots.length,
    itemCount: new Set((record.state.shapes || []).map(shape => shape.groupId)).size,
    importedFrom: record.capture.importedFrom || null };
  return serialize(captureId, async () => transaction(await database(), ['drafts', 'summaries'], 'readwrite', tx => {
    tx.objectStore('drafts').put(record); tx.objectStore('summaries').put(summary);
  }));
}

export async function getEditorDraft(captureId) {
  await pending.get(captureId);
  return transaction(await database(), ['drafts'], 'readonly', (tx, result) => {
    const request = tx.objectStore('drafts').get(captureId); request.onsuccess = () => result(request.result || null);
  });
}

export function deleteEditorDraft(captureId) {
  return serialize(captureId, async () => transaction(await database(), ['drafts', 'summaries'], 'readwrite', tx => {
    tx.objectStore('drafts').delete(captureId); tx.objectStore('summaries').delete(captureId);
  }));
}

export async function listEditorDrafts() {
  await Promise.allSettled([...pending.values()]);
  const records = await transaction(await database(), ['summaries'], 'readonly', (tx, result) => {
    const request = tx.objectStore('summaries').getAll(); request.onsuccess = () => result(request.result);
  });
  return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
