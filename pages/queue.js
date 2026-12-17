import { decorate, icon, iconButton } from "./ui.js";
import { readScreenshots } from "../src/image-files.js";
import { startDraft, openWorkingCopy } from "../src/working-copy.js";
import {
  createSession,
  deleteNote,
  deleteSession,
  getActiveSession,
  readLibrary,
  reorderNotes,
  saveNote,
  setActiveSession,
  updateSession
} from "../src/db.js";
import { buildReviewFile } from "../src/review-file.js";
import { downloadArchive, exportList } from "../src/export.js";
import { combinedInstruction } from "../src/intent.js";
import { listEditorDrafts, deleteEditorDraft } from '../src/editor-drafts.js';
import { importAnnotatorArchive } from '../src/import-archive.js';

const elements = {
  listTabs: document.querySelector("#listTabs"),
  listTabTemplate: document.querySelector("#listTabTemplate"),
  newListButton: document.querySelector("#newListButton"),
  closeButton: document.querySelector("#closeButton"),
  listName: document.querySelector("#listName"),
  listMeta: document.querySelector("#listMeta"),
  renameButton: document.querySelector("#renameButton"),
  deleteListButton: document.querySelector("#deleteListButton"),
  completeListButton: document.querySelector("#completeListButton"),
  emptyList: document.querySelector("#emptyList"),
  emptyImages: document.querySelector("#emptyImages"),
  noteList: document.querySelector("#noteList"),
  noteTemplate: document.querySelector("#noteTemplate"),
  nameDialog: document.querySelector("#nameDialog"),
  nameForm: document.querySelector("#nameForm"),
  nameDialogTitle: document.querySelector("#nameDialogTitle"),
  nameInput: document.querySelector("#nameInput"),
  saveNameButton: document.querySelector("#saveNameButton"),
  cancelNameButton: document.querySelector("#cancelNameButton"),
  imageDialog: document.querySelector("#imageDialog"),
  dialogTitle: document.querySelector("#dialogTitle"),
  dialogImage: document.querySelector("#dialogImage"),
  closeImageButton: document.querySelector("#closeImageButton"),
  toast: document.querySelector("#toast")
};
const draftRecovery = document.querySelector('#draftRecovery'), draftList = document.querySelector('#draftList');
const openArchiveButton = document.querySelector('#openArchiveButton'), archiveFile = document.querySelector('#archiveFile');
let draftRenderVersion = 0;

let activeList;
let notes = [];
let renderVersion = 0;
let requestedId;
let exporting = false;
let toastTimer;
const search = document.querySelector("#searchNotes");
const exportButton = document.querySelector("#exportButton");
const saveReview = document.querySelector("#saveReview");
const editDialog = document.querySelector("#editDialog");
const editComment = editDialog.querySelector(".edit-comment");
const editError = document.querySelector("#editError");
let editing;
let nameMode = "create";
let objectUrls = [];
let renderedNotes = null, renderedDrafts = null;
const searchField = document.querySelector('.search-field');
searchField.prepend(icon('search'));
const previewBase = document.querySelector('#previewBase');
const tiles = document.querySelector('#tiles'), rows = document.querySelector('#rows');
function layout(mode) {
  const list = mode === 'rows';
  elements.noteList.classList.toggle('rows', list);
  rows.setAttribute('aria-pressed', String(list));
  tiles.setAttribute('aria-pressed', String(!list));
  try { localStorage.setItem('annotator:listLayout', list ? 'rows' : 'tiles'); } catch {}
}
tiles.onclick = () => layout('tiles');
rows.onclick = () => layout('rows');
try { layout(localStorage.getItem('annotator:listLayout')); } catch {}

document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || !notes.length) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    search.focus(); search.select();
  }
});

function formatDate(value, withTime = false) {
  if (!Number.isFinite(Date.parse(value))) return "Date unavailable";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {})
  }).format(new Date(value));
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("visible"), 5200);
}

function releaseObjectUrls() {
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls = [];
}

function objectUrl(blob) {
  const url = URL.createObjectURL(blob);
  objectUrls.push(url);
  return url;
}

async function closeCurrentTab() {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id) await chrome.tabs.remove(tab.id);
  else window.close();
}

function report(error) {
  showToast(error.message || "Unable to update this list.");
}

function renderTabs(lists, counts) {
  const tabs = lists.map((list, index) => {
    const fragment = elements.listTabTemplate.content.cloneNode(true);
    const button = fragment.querySelector(".list-tab");
    button.classList.toggle("active", list.id === activeList.id);
    button.setAttribute("aria-pressed", String(list.id === activeList.id));
    button.title = list.name;
    button.prepend(icon("folder"));
    button.querySelector(".tab-name").textContent = list.name;
    button.querySelector(".tab-count").textContent = counts[index];
    button.addEventListener("click", () => selectList(list.id).catch(report));
    return fragment;
  });
  elements.listTabs.replaceChildren(...tabs);
  const current = elements.listTabs.querySelector(".active");
  if (current) elements.listTabs.scrollLeft = current.offsetLeft - elements.listTabs.offsetLeft - 16;
}

function shotsFor(note) {
  return note.screenshots?.length ? note.screenshots : [note];
}

const previous = document.querySelector("#prevShot");
const next = document.querySelector("#nextShot");
const actual = document.querySelector("#actualSize");
const shell = document.querySelector(".dialog-image-shell");
let preview, previewUrl;

function showShot(index) {
  const shot = preview.shots[index];
  if (!shot) return;
  preview.index = index;
  const label = "Item " + preview.item + " · " + (index + 1) + " / " + preview.shots.length;
  elements.dialogTitle.textContent = label + " · " + (shot.name || shot.pageTitle || "Screenshot");
  elements.dialogTitle.title = elements.dialogTitle.textContent;
  previous.disabled = index === 0;
  next.disabled = index === preview.shots.length - 1;
  const base = shot.croppedBaseBlob || shot.baseBlob || shot.originalBlob;
  previewBase.disabled = !base;
  const pixels = preview.base && base ? base : shot.annotatedBlob || base;
  previewBase.setAttribute('aria-pressed', String(!!(preview.base && base)));
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = pixels ? URL.createObjectURL(pixels) : null;
  elements.dialogImage.src = previewUrl || "../icons/icon-128.png";
  elements.dialogImage.alt = label;
  shell.scrollTo(0, 0);
}

function setActualSize(enabled) {
  shell.classList.toggle("actual", enabled);
  actual.setAttribute("aria-pressed", String(enabled));
  actual.textContent = enabled ? "Fit" : "100%";
}

function openImagePreview(note, index) {
  preview = { item: index + 1, shots: shotsFor(note), base:false };
  document.querySelector('#previewNote').textContent = note.comment || note.generalComment || '';
  previous.hidden = next.hidden = preview.shots.length < 2;
  setActualSize(false);
  showShot(0);
  elements.imageDialog.showModal();
}

previewBase.onclick = () => {preview.base = !preview.base; showShot(preview.index);};
elements.dialogImage.ondblclick = () => actual.click();
previous.onclick = () => showShot(preview.index - 1);
next.onclick = () => showShot(preview.index + 1);
actual.onclick = () => setActualSize(!shell.classList.contains("actual"));
elements.imageDialog.addEventListener("keydown", event => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  showShot(preview.index + (event.key === "ArrowLeft" ? -1 : 1));
});
elements.imageDialog.addEventListener("close", () => {
  elements.dialogImage.removeAttribute("src");
  URL.revokeObjectURL(previewUrl);
  preview = previewUrl = null;
});

async function moveNote(index, direction) {
  const destination = index + direction;
  if (destination < 0 || destination >= notes.length) return;
  const orderedIds = notes.map((note) => note.id);
  [orderedIds[index], orderedIds[destination]] = [orderedIds[destination], orderedIds[index]];
  await reorderNotes(activeList.id, orderedIds, notes);
  await loadAll();
  await chrome.runtime.sendMessage({ type: "notes-changed" });
}

async function removeNote(note, index) {
  if (!confirm(`Delete item ${index + 1}? This cannot be undone.`)) return;
  await deleteNote(note.id, note);
  await chrome.runtime.sendMessage({ type: "notes-changed" });
  await loadAll();
  showToast("Item deleted.");
}

function editNote(note, index) {
  editing = note;
  const structured = !!note.comments?.length;
  document.querySelector("#editHeading").textContent = "Edit item " + (index + 1);
  document.querySelector("#editLabel").textContent = structured ? "Overall note · box instructions stay unchanged" : "Instruction";
  editComment.value = structured ? note.generalComment || "" : note.comment;
  editError.hidden = true;
  editDialog.showModal();
  editComment.focus();
}

editDialog.querySelector(".cancel-edit").onclick = () => editDialog.close();
editDialog.querySelector("form").onsubmit = async event => {
  event.preventDefault();
  const note = editing;
  const text = editComment.value.trim();
  const structured = !!note.comments?.length;
  if (!structured && !text) { editComment.focus(); return; }
  const button = editDialog.querySelector(".save-edit");
  button.disabled = true;
  try {
    await saveNote({ ...note, comment: combinedInstruction(text, note.comments || []), generalComment: structured ? text || null : null });
    editDialog.close();
    await loadAll();
    await chrome.runtime.sendMessage({ type: "notes-changed" });
    showToast("Item updated.");
  } catch (error) {
    if (!editDialog.open) return report(error);
    editError.hidden = false;
    editError.textContent = error.message;
  } finally { button.disabled = false; }
};

function applySearch() {
  const term = search.value.trim().toLowerCase();
  let matches = 0;
  for (const card of elements.noteList.children) {
    card.hidden = !card.searchText.includes(term);
    if (!card.hidden) matches++;
    card.querySelector(".move-up").disabled = !!term || !card.previousElementSibling;
    card.querySelector(".move-down").disabled = !!term || !card.nextElementSibling;
  }
  document.querySelector("#searchBar").hidden = !notes.length;
  document.querySelector("#zipNotice").hidden = !notes.length;
  document.querySelector("#noMatches").hidden = !notes.length || matches !== 0;
  document.querySelector("#searchCount").textContent = term ? matches + " of " + notes.length : "";
  document.querySelector("#resetSearch").hidden = !term;
  // Never let a filtered subset imply that hidden items will be kept.
  elements.completeListButton.disabled = exportButton.disabled = saveReview.disabled = exporting || !notes.length || !!term;
  elements.deleteListButton.disabled = !!term || exporting;
}

search.oninput = applySearch;
document.querySelector("#resetSearch").onclick = () => { search.value = ""; applySearch(); search.focus(); };

function renderNotes() {
  // Ignore repeated native notifications for the same snapshot. Do not
  // revoke loaded previews or reset focus if only another list changed.
  const key = JSON.stringify(notes.map(note => [note.id, note.revision, note.updatedAt, note.sequence]));
  if (renderedNotes === key) return;
  releaseObjectUrls();
  const cards = notes.map((note, index) => {
    const fragment = elements.noteTemplate.content.cloneNode(true);
    const card = fragment.querySelector(".note-card");
    decorate(card);
    const shots = shotsFor(note);
    const thumbnail = note.annotatedBlob || shots[0].annotatedBlob || note.originalBlob;
    const imageUrl = thumbnail ? objectUrl(thumbnail) : "../icons/icon-128.png";
    card.querySelector(".thumbnail-button").disabled = !thumbnail;
    card.searchText = [index + 1, note.comment, note.pageTitle, note.url,
      ...shots.flatMap(shot => [shot.name, shot.pageTitle, shot.url])].join(" ").toLowerCase();
    const count = card.querySelector(".shot-count");
    count.hidden = shots.length === 1;
    count.append(icon('mockup'), String(shots.length));
    const reopen = card.querySelector('.reopen-button');
    reopen.onclick = async () => {
      if (reopen.disabled) return;
      reopen.disabled = true;
      try {
        const id = await openWorkingCopy(note);
        await renderDrafts();
        await openDraft(id);
      } catch (error) { report(error); }
      finally { reopen.disabled = false; }
    };
    card.querySelector(".edit-button").onclick = () => editNote(note, index);

    card.querySelector(".note-number").textContent = String(index + 1);
    card.querySelector(".note-comment").textContent = note.comment || note.generalComment || "";
    card.querySelector(".thumbnail-button").setAttribute('aria-label','Preview item ' + (index+1) + ' · ' + shots.length + (shots.length===1?' screenshot':' screenshots'));
    const image = card.querySelector(".note-thumbnail");
    image.src = imageUrl;
    image.alt = `Annotation ${index + 1}`;
    card.querySelector(".thumbnail-button").addEventListener("click", () => {
      openImagePreview(note, index);
    });
    const link = card.querySelector(".note-link");
    if (/^https?:\/\//i.test(note.url)) link.href = note.url;
    link.textContent = note.pageTitle || note.url || "Captured page";
    link.title = link.textContent;
    card.querySelector(".note-captured").textContent = formatDate(note.capturedAt, true);

    const up = card.querySelector(".move-up");
    const down = card.querySelector(".move-down");
    up.addEventListener("click", () => moveNote(index, -1).catch(report));
    down.addEventListener("click", () => moveNote(index, 1).catch(report));
    card.querySelector(".delete-button").addEventListener("click", () => removeNote(note, index).catch(report));
    return fragment;
  });
  elements.noteList.replaceChildren(...cards);
  renderedNotes = key;
}

async function loadAll(id = requestedId || activeList?.id) {
  requestedId = id;
  const version = ++renderVersion;
  const library = await readLibrary(id);
  if (version !== renderVersion) return;
  if (!library.active) {
    const fallback = await getActiveSession();
    if (version !== renderVersion) return;
    return loadAll(fallback.id);
  }
  activeList = library.active;
  notes = library.notes;
  if (elements.listName.dataset.list !== activeList.id || !notes.length) search.value = "";
  elements.listName.dataset.list = activeList.id;
  if (document.activeElement !== elements.listName) elements.listName.value = activeList.name;
  const total = notes.reduce((sum, note) => sum + shotsFor(note).length, 0);
  elements.listMeta.textContent = notes.length + (notes.length === 1 ? " item" : " items") + " · " +
    total + (total === 1 ? " screenshot" : " screenshots") + " · " + formatDate(activeList.updatedAt, true);
  elements.emptyList.hidden = !!notes.length;
  elements.noteList.hidden = !notes.length;
  renderTabs(library.lists, library.counts);
  renderNotes();
  applySearch();
  await renderDrafts().catch(report);
}

const draftOpenRequests = new Map();
async function openDraft(captureId) {
  if (typeof captureId !== 'string' || !captureId || captureId.length > 500) throw new Error('This draft has an invalid capture identifier.');
  if (draftOpenRequests.has(captureId)) return draftOpenRequests.get(captureId);
  const operation = async () => {
    if (typeof chrome.runtime.getContexts !== 'function') throw new Error('Update Chrome to reopen drafts without granting access to other browser tabs.');
    const base = new URL(chrome.runtime.getURL('pages/editor.html'));
    const matches = context => {
      if (context.contextType !== 'TAB' || context.frameId !== 0 || !Number.isSafeInteger(context.tabId) || context.tabId < 0 || !Number.isSafeInteger(context.windowId) || context.windowId < 0) return false;
      try {
        const url = new URL(context.documentUrl);
        return url.protocol === base.protocol && url.host === base.host && url.pathname === base.pathname && url.searchParams.getAll('capture').length === 1 && url.searchParams.get('capture') === captureId;
      } catch { return false; }
    };
    const find = async () => (await chrome.runtime.getContexts({ contextTypes: ['TAB'] })).filter(matches);
    const gone = error => /No (?:tab|window) with id|Invalid (?:tab|window) ID/i.test(error?.message || '');
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = (await find())[0];
      if (!existing) break;
      try {
        const tab = await chrome.tabs.update(existing.tabId, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      } catch (error) {
        if (!gone(error)) throw new Error(`Could not activate the draft editor: ${error.message || 'Try again.'}`);
      }
    }
    const url = new URL(base); url.searchParams.set('capture', captureId);
    const created = await chrome.tabs.create({ url: url.toString() });
    // Wait for registration before releasing the per-capture lock. Otherwise a
    // second click can query before the newly created document becomes visible.
    for (let attempt = 0; attempt < 100; attempt++) {
      if ((await find()).some(context => context.tabId === created.id)) return;
      try { await chrome.tabs.get(created.id); } catch (error) { if (gone(error)) throw new Error('The draft editor was closed before it finished opening.'); throw error; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('The draft editor opened but could not be confirmed. Wait for its tab to finish loading before trying again.');
  };
  const pending = navigator.locks?.request
    ? navigator.locks.request(`annotator-open-draft:${captureId}`, operation)
    : operation();
  draftOpenRequests.set(captureId, pending);
  try { return await pending; } finally { if (draftOpenRequests.get(captureId) === pending) draftOpenRequests.delete(captureId); }
}

async function renderDrafts() {
  const version=++draftRenderVersion, drafts=await listEditorDrafts(); if(version!==draftRenderVersion)return;
  const key = JSON.stringify(drafts);
  if (renderedDrafts === key) return;
  draftRecovery.hidden=!drafts.length;
  document.querySelector('#draftCount').textContent=String(drafts.length);
  draftList.replaceChildren(...drafts.map(draft=>{
    const row=document.createElement('article');row.className='draft-row';row.dataset.captureId=draft.captureId;
    const text=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span');
    title.textContent=draft.title;meta.textContent=`${draft.screenshotCount} screenshot${draft.screenshotCount===1?'':'s'} · ${draft.itemCount} item${draft.itemCount===1?'':'s'} · ${formatDate(draft.updatedAt,true)}`;
    text.append(title,meta);
    const open=document.createElement('button');
    open.type='button';open.className='draft-open';
    open.setAttribute('aria-label','Open draft: '+draft.title);
    open.title=draft.title;
    open.append(icon('edit'),text);
    open.onclick=()=>openDraft(draft.captureId).catch(report);
    const remove=iconButton(document.createElement('button'),'trash','Discard draft');
    remove.type='button';remove.classList.add('danger');
    remove.setAttribute('aria-label',`Discard draft: ${draft.title}`);remove.addEventListener('click',async()=>{
      if(!confirm('Discard this recovery copy? Saved list items and exported ZIPs are untouched. An open editor may save a new draft.'))return;
      try{await deleteEditorDraft(draft.captureId);await renderDrafts();showToast('Recovery copy discarded.');}catch(error){showToast(error.message||'Could not discard this draft.');}
    });
    row.append(open,remove);return row;
  }));
  renderedDrafts = key;
}

openArchiveButton.addEventListener('click',()=>archiveFile.click());
archiveFile.addEventListener('change',async()=>{
  const [file]=archiveFile.files;archiveFile.value='';if(!file)return;
  openArchiveButton.disabled=true;openArchiveButton.querySelector('span').textContent='Opening…';
  try{
    const result=await importAnnotatorArchive(file,{filename:file.name});
    await loadAll(result.listId);await chrome.runtime.sendMessage({type:'notes-changed'});
    showToast(`Opened ${result.itemCount} editable item${result.itemCount===1?'':'s'} in a new list.`);await openDraft(result.captureId);
  }catch(error){showToast(error.message||'Could not reopen this Annotator ZIP.');}
  finally{openArchiveButton.disabled=false;openArchiveButton.querySelector('span').textContent='Open ZIP';}
});
window.addEventListener('focus',()=>renderDrafts().catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)renderDrafts().catch(()=>{});});

async function selectList(id) {
  await setActiveSession(id);
  await loadAll(id);
  await chrome.runtime.sendMessage({ type: "notes-changed" });
}

function openNameDialog(mode) {
  nameMode = mode;
  const renaming = mode === "rename";
  elements.nameDialogTitle.textContent = renaming ? "Rename list" : "New list";
  elements.saveNameButton.textContent = renaming ? "Rename" : "Create";
  elements.nameInput.value = renaming ? activeList.name : "";
  elements.nameDialog.showModal();
  elements.nameInput.focus();
  elements.nameInput.select();
}

async function saveName(event) {
  event.preventDefault();
  const name = elements.nameInput.value.trim();
  if (!name) {
    elements.nameInput.focus();
    return;
  }
  if (elements.saveNameButton.disabled) return;
  elements.saveNameButton.disabled = true;
  try {
    const list = nameMode === "create" ? await createSession(name) : await updateSession(activeList.id, { name });
    elements.nameDialog.close();
    await loadAll(list.id);
  } finally { elements.saveNameButton.disabled = false; }
  await chrome.runtime.sendMessage({ type: "notes-changed" });
  showToast(nameMode === "create" ? "List created." : "List renamed.");
}

async function renameFromInput() {
  if (!activeList) return;
  const name = elements.listName.value.trim();
  if (!name || name === activeList.name) {
    elements.listName.value = activeList.name;
    return;
  }
  const id = activeList.id;
  const updated = await updateSession(id, { name });
  if (activeList.id === id) {
    activeList = updated;
    const tab = elements.listTabs.querySelector(".active");
    tab.title = tab.querySelector(".tab-name").textContent = name;
  }
  showToast("List renamed.");
}

async function removeList() {
  if (!confirm(`Delete "${activeList.name}" and all of its items? This cannot be undone.`)) return;
  await deleteSession(activeList.id, notes);
  await loadAll((await getActiveSession()).id);
  await chrome.runtime.sendMessage({ type: "notes-changed" });
  showToast("List deleted.");
}

async function exportCurrent(complete) {
  if (exporting || !notes.length || search.value.trim()) return;
  const list = activeList;
  const snapshot = notes;
  const button = complete ? elements.completeListButton : exportButton;
  exporting = true;
  button.querySelector("span").textContent = "Building…";
  applySearch();
  try {
    await exportList(list, snapshot, complete ? text => navigator.clipboard.writeText(text) : null);
    if (complete) await chrome.runtime.sendMessage({ type: "notes-changed" }).catch(() => {});
    showToast(complete ? "ZIP saved and summary copied. Cleared " + list.name + "." : "ZIP saved. All items kept.");
  } catch (error) { report(error); }
  finally {
    exporting = false;
    button.querySelector("span").textContent = complete ? "Complete" : "Export ZIP";
    await loadAll().catch(report);
  }
}

saveReview.onclick = async () => {
  if (exporting || !notes.length || search.value.trim()) return;
  const list = activeList;
  const snapshot = notes;
  exporting = true;
  saveReview.querySelector('span').textContent = 'Saving…';
  applySearch();
  try {
    const file = await buildReviewFile(list,snapshot);
    const path = await downloadArchive(file,'Annotator Desk/Review-'+Date.now()+'.html');
    if (path) showToast('Review saved. Open the HTML file in a browser.');
  } catch(error) { report(error); }
  finally {
    exporting = false;
    saveReview.querySelector('span').textContent = 'Save review';
    applySearch();
  }
};

exportButton.onclick = () => exportCurrent(false);
elements.newListButton.addEventListener("click", () => openNameDialog("create"));
elements.renameButton.addEventListener("click", () => openNameDialog("rename"));
elements.nameForm.addEventListener("submit", event => saveName(event).catch(error => { elements.nameDialog.close(); report(error); }));
elements.cancelNameButton.addEventListener("click", () => elements.nameDialog.close());
elements.listName.addEventListener("blur", () => renameFromInput().catch(report));
elements.listName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    elements.listName.blur();
  }
});
elements.deleteListButton.addEventListener("click", () => removeList().catch(report));
elements.completeListButton.addEventListener("click", () => exportCurrent(true));
elements.closeButton.addEventListener("click", closeCurrentTab);
const imageFiles = document.querySelector('#imageFiles');
const openImages = document.querySelector('#openImages');
async function openImageFiles(files) {
  if (!files.length || openImages.disabled || !activeList) return;
  const sessionId = activeList.id;
  openImages.disabled = elements.emptyImages.disabled = true;
  try {
    const screenshots = await readScreenshots(files);
    const captureId = await startDraft(sessionId, screenshots);
    await renderDrafts();
    await openDraft(captureId);
  } catch (error) {report(error);}
  finally {openImages.disabled = elements.emptyImages.disabled = false;}
}
openImages.onclick = elements.emptyImages.onclick = () => imageFiles.click();
imageFiles.onchange = () => {
  const files = [...imageFiles.files];
  imageFiles.value = '';
  void openImageFiles(files);
};
document.addEventListener('paste', event => {
  if (document.querySelector('dialog[open]') || event.target.closest('input, textarea')) return;
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (files.length) {event.preventDefault();void openImageFiles(files);}
});
document.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (!document.querySelector('dialog[open]')) document.body.classList.add('file-drop');
});
document.addEventListener('dragleave',event => {if (!event.relatedTarget) document.body.classList.remove('file-drop');});
document.addEventListener('drop',event => {
  document.body.classList.remove('file-drop');
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (!document.querySelector('dialog[open]')) void openImageFiles([...event.dataTransfer.files]);
});
elements.closeImageButton.addEventListener("click", () => elements.imageDialog.close());
elements.imageDialog.addEventListener("click", (event) => {
  if (event.target === elements.imageDialog) elements.imageDialog.close();
});

async function initialize() {
  await loadAll((await getActiveSession()).id);
}

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "notes-changed" && activeList) void loadAll().catch(report);
});

initialize().catch((error) => showToast(error.message || "Could not load lists."));
