const DB_NAME = "annotator";
const DB_VERSION = 2;

let databasePromise;

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("Database transaction aborted."));
  });
}

export function openDatabase() {
  if (!databasePromise) {
    let blocked = false;
    const opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        if (blocked) { request.transaction.abort(); return; }
        const database = request.result;
        if (!database.objectStoreNames.contains('recentCaptures')) database.createObjectStore('recentCaptures', { keyPath: 'id' });

        if (!database.objectStoreNames.contains("captures")) {
          database.createObjectStore("captures", { keyPath: "id" });
        }

        if (!database.objectStoreNames.contains("sessions")) {
          database.createObjectStore("sessions", { keyPath: "id" });
        }

        if (!database.objectStoreNames.contains("notes")) {
          const notes = database.createObjectStore("notes", { keyPath: "id" });
          notes.createIndex("sessionId", "sessionId", { unique: false });
        }

        if (!database.objectStoreNames.contains("settings")) {
          database.createObjectStore("settings", { keyPath: "key" });
        }
      };

      request.onblocked = () => {
        blocked = true;
        reject(new Error("Close older Annotator windows and try again."));
      };
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) { database.close(); return; }
        database.onversionchange = database.onclose = () => {
          database.close();
          if (databasePromise === opening) databasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
    });
    databasePromise = opening;
    opening.catch(() => { if (databasePromise === opening) databasePromise = null; });
  }

  return databasePromise;
}

// Only await IndexedDB requests inside the callback. All dependent writes
// commit together, including session metadata and the active-list pointer.
async function transact(names, mode, operation) {
  const database = await openDatabase();
  const transaction = database.transaction(names, mode);
  const done = transactionDone(transaction);
  try {
    const result = await operation(...names.map(name => transaction.objectStore(name)));
    await done;
    return result;
  } catch (error) {
    try { transaction.abort(); } catch { /* Already aborted. */ }
    await done.catch(() => {});
    throw error;
  }
}

function useStore(name, mode, operation) {
  return transact([name], mode, operation);
}

export function createId(prefix = "item") {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function saveCapture(capture) {
  return useStore("captures", "readwrite", (store) => requestResult(store.put(capture)));
}

export async function getCapture(id) {
  return useStore("captures", "readonly", (store) => requestResult(store.get(id)));
}

export async function deleteCapture(id) {
  return useStore("captures", "readwrite", (store) => requestResult(store.delete(id)));
}

export async function saveRecentCapture(capture) {
  const database = await openDatabase();
  const transaction = database.transaction('recentCaptures', 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore('recentCaptures');
  const request = store.getAll();
  request.onsuccess = () => {
    const previous = request.result.filter(item => item.id !== capture.id);
    const addedAt = Math.max(Date.now(), ...previous.map(item => (item.addedAt || 0) + 1));
    store.put({ ...capture, addedAt });
    previous.sort((a, b) => b.addedAt - a.addedAt).slice(4).forEach(item => store.delete(item.id));
  };
  await done;
}

let recentMigration;
export async function listRecentCaptures() {
  recentMigration ||= (async () => {
    if (await getSetting('recentCapturesInitialized')) return;
    // Copy source images into history without modifying saved annotation lists.
    const [captures, notes] = await Promise.all(['captures', 'notes'].map(name => useStore(name, 'readonly', store => requestResult(store.getAll()))));
    const unique = new Map();
    [...captures, ...notes].filter(item => item.originalBlob).forEach(item => unique.set(`${item.capturedAt}|${item.pageTitle}`, item));
    const newest = [...unique.values()].sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt))).slice(0, 5).reverse();
    for (const item of newest) await saveRecentCapture({ id: item.id, originalBlob: item.originalBlob, capturedAt: item.capturedAt, pageTitle: item.pageTitle, viewport: item.viewport, devicePixelRatio: item.devicePixelRatio, url: item.url || '', scroll: item.scroll || null });
    await setSetting('recentCapturesInitialized', true);
  })();
  try { await recentMigration; } catch (error) { recentMigration = null; throw error; }
  const records = await useStore('recentCaptures', 'readonly', store => requestResult(store.getAll()));
  return records.sort((a, b) => b.addedAt - a.addedAt).slice(0, 5);
}

export async function getSetting(key) {
  const record = await useStore("settings", "readonly", (store) => requestResult(store.get(key)));
  return record?.value;
}

export async function setSetting(key, value) {
  return useStore("settings", "readwrite", (store) => requestResult(store.put({ key, value })));
}

function insertSession(sessions, settings, name) {
  const now = new Date().toISOString();
  const session = { id: createId("list"), name: name.trim() || "Untitled list", createdAt: now, updatedAt: now };
  sessions.add(session);
  settings.put({ key: "activeSessionId", value: session.id });
  return session;
}

export function createSession(name = "General") {
  return transact(["sessions", "settings"], "readwrite", (sessions, settings) =>
    insertSession(sessions, settings, name));
}

export function getSession(id) {
  return useStore("sessions", "readonly", store => requestResult(store.get(id)));
}

async function requireSession(sessions, id) {
  const session = await requestResult(sessions.get(id));
  if (!session) throw new Error("List no longer exists. Choose another list.");
  return session;
}

export function getActiveSession() {
  return transact(["sessions", "settings"], "readwrite", async (sessions, settings) => {
    const setting = await requestResult(settings.get("activeSessionId"));
    const active = setting?.value && await requestResult(sessions.get(setting.value));
    if (active) return active;
    const [recent] = await sortedSessions(sessions);
    if (!recent) return insertSession(sessions, settings, "General");
    settings.put({ key: "activeSessionId", value: recent.id });
    return recent;
  });
}

export function setActiveSession(id) {
  return transact(["sessions", "settings"], "readwrite", async (sessions, settings) => {
    const session = await requireSession(sessions, id);
    settings.put({ key: "activeSessionId", value: id });
    return session;
  });
}

async function sortedSessions(store) {
  const sessions = await requestResult(store.getAll());
  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function listSessions() {
  return useStore("sessions", "readonly", sortedSessions);
}

function touch(sessions, session, changes = {}) {
  const updated = { ...session, ...changes, id: session.id, updatedAt: new Date().toISOString() };
  sessions.put(updated);
  return updated;
}

export function updateSession(id, changes) {
  return useStore("sessions", "readwrite", async sessions =>
    touch(sessions, await requireSession(sessions, id), changes));
}

const conflict = "List changed in another window. Refresh and try again.";
const sameRevision = (a, b) => a?.id === b.id && (a.revision || a.updatedAt) === (b.revision || b.updatedAt);

function writeNote(store, note) {
  const record = { ...note, revision: crypto.randomUUID(), updatedAt: new Date().toISOString() };
  store.put(record);
  return record;
}

export function saveNote(note) {
  return transact(["sessions", "notes"], "readwrite", async (sessions, store) => {
    const session = await requireSession(sessions, note.sessionId);
    const existing = note.id && await requestResult(store.get(note.id));
    if (existing ? existing.sessionId !== session.id || !sameRevision(existing, note) : note.revision || note.updatedAt) {
      throw new Error(conflict);
    }
    const sequence = existing?.sequence ?? (await requestResult(store.index("sessionId").count(session.id))) + 1;
    const record = writeNote(store, {
      ...existing, ...note, sequence, id: note.id || createId("note"),
      createdAt: existing?.createdAt || new Date().toISOString()
    });
    touch(sessions, session);
    return record;
  });
}

export function getNote(id) {
  return useStore("notes", "readonly", store => requestResult(store.get(id)));
}

async function sortedNotes(store, sessionId) {
  const notes = await requestResult(store.index("sessionId").getAll(IDBKeyRange.only(sessionId)));
  return notes.sort((a, b) => a.sequence - b.sequence || a.createdAt.localeCompare(b.createdAt));
}

export function listNotes(sessionId) {
  return useStore("notes", "readonly", store => sortedNotes(store, sessionId));
}

// Count inactive lists without loading their screenshot blobs. Return the
// visible list and its tab counts from the same consistent read.
export function readLibrary(sessionId) {
  return transact(["sessions", "notes"], "readonly", async (sessions, store) => {
    const lists = await sortedSessions(sessions);
    const active = lists.find(list => list.id === sessionId);
    const counts = await Promise.all(lists.map(list => requestResult(store.index("sessionId").count(list.id))));
    return { lists, counts, active, notes: active ? await sortedNotes(store, active.id) : [] };
  });
}

function resequence(store, ordered) {
  ordered.forEach((note, index) => {
    if (note.sequence !== index + 1) writeNote(store, { ...note, sequence: index + 1 });
  });
}

export function deleteNote(id, expected) {
  return transact(["sessions", "notes"], "readwrite", async (sessions, store) => {
    const note = await requestResult(store.get(id));
    if (!note) return;
    if (expected && !sameRevision(note, expected)) throw new Error(conflict);
    const session = await requireSession(sessions, note.sessionId);
    store.delete(id);
    resequence(store, await sortedNotes(store, note.sessionId));
    touch(sessions, session);
  });
}

function unchanged(current, expected) {
  return current.length === expected.length && current.every((note, index) => sameRevision(note, expected[index]));
}

export function reorderNotes(sessionId, orderedIds, expected) {
  return transact(["sessions", "notes"], "readwrite", async (sessions, store) => {
    const session = await requireSession(sessions, sessionId);
    const notes = await sortedNotes(store, sessionId);
    const byId = new Map(notes.map(note => [note.id, note]));
    if ((expected && !unchanged(notes, expected)) || new Set(orderedIds).size !== orderedIds.length ||
        orderedIds.length !== notes.length || orderedIds.some(id => !byId.has(id))) throw new Error(conflict);
    resequence(store, orderedIds.map(id => byId.get(id)));
    touch(sessions, session);
  });
}

export function deleteSession(id, expected) {
  return transact(["sessions", "notes", "settings"], "readwrite", async (sessions, store, settings) => {
    const notes = await sortedNotes(store, id);
    if (expected && !unchanged(notes, expected)) throw new Error(conflict);
    sessions.delete(id);
    notes.forEach(note => store.delete(note.id));
    const active = await requestResult(settings.get("activeSessionId"));
    if (active?.value === id) settings.delete("activeSessionId");
  });
}

// Never clear a later edit, reorder, or addition while packaging a snapshot.
export function clearSessionNotes(id, exported) {
  return transact(["sessions", "notes"], "readwrite", async (sessions, store) => {
    const session = await requireSession(sessions, id);
    const notes = await sortedNotes(store, id);
    if (!exported?.length || !unchanged(notes, exported)) return false;
    notes.forEach(note => store.delete(note.id));
    touch(sessions, session);
    return true;
  });
}

export function countNotes(sessionId) {
  return useStore("notes", "readonly", store => requestResult(
    sessionId ? store.index("sessionId").count(sessionId) : store.count()));
}
