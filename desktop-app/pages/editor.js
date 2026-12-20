import {
  createSession,
  deleteCapture,
  getCapture,
  getActiveSession,
  listNotes,
  listSessions,
  saveNote,
  setActiveSession
} from "../src/db.js";
import { contextPng, instructionText, copyContextImage, downloadContext } from '../src/context-card.js';
import { connectContextControls } from '../src/context-controls.js';
import { exportList } from "../src/export.js";
import { intentInstruction, combinedInstruction } from "../src/intent.js";
import {icon, iconButton} from './ui.js';
import {createWorkspaceControls} from './workspace-controls.js';
import { duplicateInstruction } from '../src/duplicate.js';
import { collectCards, placeCards, renumberCard } from './card-list.js';
import { readScreenshots } from '../src/image-files.js';
import { renderAnnotationImage, moveConnectorPairs } from '../src/annotation-render.js';
import { createImageSource } from './image-source.js';
import { createCanvasView } from './editor-view.js';
import { createAnnotationOverlay } from './annotation-overlay.js';
import { normalizeGrid, gridStops, moveGridStop } from '../src/grid.js';
import { resizeBox, scaleBox, setBoxDimension } from '../src/box-geometry.js';
import { createMeasurementTool } from './measurement-tool.js';
import { saveEditorDraft, getEditorDraft, deleteEditorDraft } from '../src/editor-drafts.js';
import { appendGridLabelControls } from './grid-label-controls.js';
import { createAlignmentControls } from './alignment-controls.js';
import { snapRectangle, rectanglesBounds } from '../src/alignment.js';
import { appendQuickInstruction } from '../src/quick-instructions.js';
import { appendQuickInstructionControls } from './quick-instruction-controls.js';
import { reorderItemShapes } from '../src/item-order.js';
import { createItemOrderControls } from './item-order-controls.js';
import { createScreenshotNameDialog, screenshotDisplayLabel } from './screenshot-name-controls.js';
import { openMockup, openReview, getReviewExport } from '../src/design-sessions.js';

const params = new URLSearchParams(location.search);
const captureId = params.get("capture");
const error = params.get("error");

const elements = {
  app: document.querySelector("#editorApp"),
  canvas: document.querySelector("#annotationCanvas"),
  canvasLoading: document.querySelector("#canvasLoading"),
  screenshotTabs: document.querySelector("#screenshotTabs"),
  screenshotStrip: document.querySelector("#screenshotStrip"),
  screenshotPasteMenu: document.querySelector("#screenshotPasteMenu"),
  copyScreenshotButton: document.querySelector("#copyScreenshotButton"),
  copyAnnotatedButton: document.querySelector('#copyAnnotatedButton'),
  renameScreenshotButton: document.querySelector('#renameScreenshotButton'),
  pasteScreenshotButton: document.querySelector("#pasteScreenshotButton"),
  addScreenshotButton: document.querySelector("#addScreenshotButton"),
  screenshotFiles: document.querySelector("#screenshotFiles"),
  addToListButton: document.querySelector("#addToListButton"),
  completeButton: document.querySelector("#completeButton"),
  discardButton: document.querySelector("#discardButton"),
  activeListSelect: document.querySelector("#activeListSelect"),
  manageListsButton: document.querySelector("#manageListsButton"),
  undoButton: document.querySelector("#undoButton"),
  redoButton: document.querySelector("#redoButton"),
  moveHint: document.querySelector("#moveHint"),
  moveQuickActions: document.querySelector("#moveQuickActions"),
  exactSizeButton: document.querySelector("#exactSizeButton"),
  deleteSelectedButton: document.querySelector("#deleteSelectedButton"),
  clearButton: document.querySelector("#clearButton"),
  groupButton: document.querySelector("#groupButton"),
  cropActions: document.querySelector("#cropActions"),
  applyCropButton: document.querySelector("#applyCropButton"),
  cancelCropButton: document.querySelector("#cancelCropButton"),
  generalCommentCard: document.querySelector("#generalCommentCard"),
  generalComment: document.querySelector("#generalComment"),
  generalCommentCount: document.querySelector("#generalCommentCount"),
  regionList: document.querySelector("#regionList"),
  regionTemplate: document.querySelector("#regionTemplate"),
  captureTime: document.querySelector("#captureTime"),
  pageTitle: document.querySelector("#pageTitle"),
  pageUrl: document.querySelector("#pageUrl"),
  addDialog: document.querySelector("#addDialog"),
  addForm: document.querySelector("#addForm"),
  addListSelect: document.querySelector("#addListSelect"),
  cancelAddButton: document.querySelector("#cancelAddButton"),
  nextActionOverlay: document.querySelector("#nextActionOverlay"),
  savedListName: document.querySelector("#savedListName"),
  completeSavedListButton: document.querySelector("#completeSavedListButton"),
  newListAndCloseButton: document.querySelector("#newListAndCloseButton"),
  sameListAndCloseButton: document.querySelector("#sameListAndCloseButton"),
  closeAfterSaveButton: document.querySelector("#closeAfterSaveButton"),
  newListDialog: document.querySelector("#newListDialog"),
  newListForm: document.querySelector("#newListForm"),
  newListName: document.querySelector("#newListName"),
  cancelNewListButton: document.querySelector("#cancelNewListButton"),
  errorState: document.querySelector("#errorState"),
  errorMessage: document.querySelector("#errorMessage"),
  errorQueueButton: document.querySelector("#errorQueueButton"),
  toast: document.querySelector("#toast")
};

const context = elements.canvas.getContext("2d");
const baseCanvas = document.createElement("canvas");
const imageSource = createImageSource(baseCanvas, elements.canvas, () => { rasterRevision++; });
const drawBlobToBase = imageSource.draw;

let capture;
let lists = [];
let targetList;
let savedList;
let savedNote;
let currentBaseBlob;
let screenshots = [];
let activeScreenshotId;
let loadingScreenshot = false;
let workflowBusy = false;
let editorTabId;
let allowClose = false;
window.addEventListener('beforeunload', event => {
  if (!allowClose && !savedNote && capture && (shapes.length || moveDraft || screenshots.length !== 1 || generalComment.trim() || currentBaseBlob !== capture.originalBlob)) {
    event.preventDefault(); event.returnValue = false;
  }
});
const attachedCaptureIds = new Set();
const thumbnailUrls = new Map();
let currentTool = "rectangle";
let currentTreatment = "outline";
let shapes = [];
let comments = {};
let regionOptions = {};
let repeatDraft = null;
let moveOptions = {};
let generalComment = "";
let selectedShapeIndices = new Set();
let cropRect = null;
let interaction = null;
let nextGroupId = 1;
let history = [];
let historyIndex = -1;
let restoringHistory = false;
let pendingFocusGroupId = null;
let moveStep = "source";
let moveDraft = null;
let draftReady = false, draftStopped = false, draftTimer, draftRevision=0, draftWriteChain = Promise.resolve(), renderingScreenshot = false;
let snapGuides = [];
const canvasView = createCanvasView({
  stage: document.querySelector('#canvasStage'), frame: document.querySelector('#canvasFrame'), canvas: elements.canvas,
  getId: () => activeScreenshotId, getDPR: () => activeScreenshot()?.devicePixelRatio || 1,
  isBusy: () => loadingScreenshot || workflowBusy || !!interaction || restoringHistory || renderingScreenshot,
  isRendering:()=>renderingScreenshot,
  onChange: () => {if(!renderingScreenshot)renderCanvas();}
});
let redrawTarget = null;
let draggedRegionGroup = null;
let screenshotDrag = null;
let screenshotMenuTargetId = null;
const openBoxControls = new Set();
const openQuickGroups=new Set();
let screenshotTabModel = [];
let renderedCards = new Map();
let onlyCurrent = false, generalVisible = false;
const noteCount = document.querySelector('#noteCount');
const filterControl = document.querySelector('#currentOnly');
const openGrids = new Set();
let rasterRevision = 0, paintedRaster = '';
let pointerRenderFrame = 0;
const annotationOverlay = createAnnotationOverlay(document.querySelector('#canvasFrame'), elements.canvas);
let measurementPreviousTool = 'rectangle';
const measurementTool = createMeasurementTool({ canvas: elements.canvas, stage: document.querySelector('#canvasStage'),
  panel: document.querySelector('#measurementPanel'), getId: () => activeScreenshotId,
  onChange: () => { if (currentTool === 'measure') { syncToolbar(); renderCanvas(); } },
  onCopy: message => showToast(message), onExit: () => selectTool(measurementPreviousTool) });
const alignmentControls = createAlignmentControls({container:document.querySelector('#alignmentHost'),
  getSelection:()=>[...selectedShapeIndices].filter(index=>shapes[index]&&onActiveScreenshot(shapes[index])).map(index=>shapes[index]),
  getBounds:()=>({width:baseCanvas.width,height:baseCanvas.height}),
  onCommit:result=>{
    if(result.error){showToast(result.error);return;}
    if(!result.changed||interaction||workflowBusy||renderingScreenshot||currentTool==='measure')return;
    const indices=[...selectedShapeIndices].filter(index=>shapes[index]&&onActiveScreenshot(shapes[index]));
    indices.forEach((index,i)=>{shapes[index]={...shapes[index],...result.rectangles[i]};});
    pushHistory();renderUi();
  },onSnapChange:()=>{snapGuides=[];renderCanvas();},initialSnap:false});
function duplicateCard(groupId) {
  if (regionLinkBusy() || renderingScreenshot || cropRect || currentTool === 'measure') return;
  if (!groupId) { showToast('Select a box to duplicate.'); return; }
  try {
    const copy = duplicateInstruction({shapes, comments, options: regionOptions, screenshots, groupId, nextGroupId});
    nextGroupId = copy.nextGroupId;
    const first = shapes.length;
    shapes.push(...copy.copies);
    Object.assign(comments,copy.copiedComments);
    Object.assign(regionOptions,copy.copiedOptions);
    selectedShapeIndices = new Set(copy.copies.flatMap((shape, index) => onActiveScreenshot(shape) ? [first+index] : []));
    currentTool = 'select';
    elements.canvas.dataset.tool = currentTool;
    pushHistory();
    renderUi();
    const card = revealCard(copy.changeId);
    card?.scrollIntoView({block:'nearest'});
    if (!selectedShapeIndices.size) void focusLinkedTarget(copy.changeId,copy.copies[0].screenshotId);
    showToast('Duplicated as note ' + groupNumber(copy.changeId) + '.');
  } catch (error) { showToast(error.message); }
}

function reorderCard(sourceGroupId, targetGroupId, placement) {
  const result = reorderItemShapes(shapes, regionOptions, sourceGroupId, targetGroupId, placement);
  if (!result.changed) return;
  const selected = new Set([...selectedShapeIndices].map(index => shapes[index]));
  shapes = result.shapes;
  selectedShapeIndices = new Set(shapes.flatMap((shape,index) => selected.has(shape) ? [index] : []));
  pushHistory();
  renderUi();
}
const itemOrderControls=createItemOrderControls({container:elements.regionList,isBusy:()=>!!regionLinkBusy()||renderingScreenshot,
  onReorder:({sourceGroupId,targetGroupId,placement})=>reorderCard(sourceGroupId,targetGroupId,placement)
});
const screenshotNameDialog=createScreenshotNameDialog({onCommit:(id,name)=>{
  if(loadingScreenshot||workflowBusy||renderingScreenshot||restoringHistory||interaction||savedNote)throw new Error('Wait for the current operation to finish.');
  const shot=screenshots.find(shot=>shot.id===id);if(!shot)throw new Error('That screenshot is no longer available.');
  if((shot.name||'')===name)return;shot.name=name;pushHistory();renderUi();
}});

let nudgeEntry;
const workspace = createWorkspaceControls({
  busy: () => !draftReady || !!(savedNote || interaction || restoringHistory || loadingScreenshot || renderingScreenshot || workflowBusy),
  setTool: selectTool, group: groupSelectedBoxes,
  duplicate: () => duplicateCard(shapes[selectedShapeIndices.values().next().value]?.groupId),
  changeShot: direction => {
    const index = screenshots.findIndex(shot => shot.id === activeScreenshotId);
    const shot = screenshots[index + direction];
    if (shot && !cropRect) void switchScreenshot(shot.id);
  },
  dropped: files => {
    const images = files.filter(file => ['image/png','image/jpeg','image/webp','image/bmp'].includes(file.type));
    if (images.length) void addScreenshots(images);
    else showToast('Drop a PNG, JPEG or WebP image.');
  },
  focusCard: event => {
    if (currentTool !== 'select' || regionLinkBusy() || cropRect) return;
    const shape = shapes[shapeIndexAtPoint(pointFromEvent(event))];
    if (shape) revealCard(shape.groupId)?.querySelector('textarea')?.focus();
  },
  nudge: (x, y, step, repeating) => {
    if (currentTool !== 'select' || !selectedShapeIndices.size || regionLinkBusy() || cropRect) return false;
    const {dx,dy} = constrainedTranslation(selectionBounds(), x*step, y*step);
    if (!dx && !dy) return true;
    for (const index of selectedShapeIndices) {
      const shape = shapes[index];
      shapes[index] = { ...shape, x:shape.x+dx, y:shape.y+dy };
    }
    workspace.previewMarks(false);
    if (repeating && nudgeEntry && history[historyIndex] === nudgeEntry) history[historyIndex] = snapshotState();
    else pushHistory();
    nudgeEntry = history[historyIndex];
    renderUi();
    return true;
  }
});

function revealCard(groupId) {
  workspace.showPanel();
  if (cardForGroup(groupId)?.hidden) {
    onlyCurrent = false;
    renderRegionPanel();
  }
  return cardForGroup(groupId);
}

filterControl.onclick = () => { onlyCurrent = !onlyCurrent; renderRegionPanel(); };
document.querySelector('#showGeneral').onclick = () => {
  generalVisible = true;
  elements.generalCommentCard.hidden = false;
  elements.generalComment.focus();
};
function reviewItems(){return regionComments().map(item=>{
  const boxes=shapes.filter(shape=>shape.groupId===item.groupId);
  return{...item,instruction:intentInstruction(item),boxes,sourceImages:[...new Set(boxes.map(shape=>shape.screenshotId))].map(id=>{const shot=screenshots.find(shot=>shot.id===id);return{id,width:shot?.width,height:shot?.height};})};
});}
async function openDesign(kind){
  if(regionLinkBusy()||renderingScreenshot||cropRect){showToast('Finish the current capture, Move, crop or target first.');return;}
  if(!activeScreenshot()){showToast('Add a screenshot first.');return;}
  renderingScreenshot=true;elements.app.inert=true;
  try{
    for(const shot of screenshots)if(!shot.width||!shot.height){const bitmap=await createImageBitmap(shot.baseBlob||shot.originalBlob);shot.width=bitmap.width;shot.height=bitmap.height;bitmap.close();}
    const payload=structuredClone({captureId,editorTabId,...(kind==='mockup'?{screenshot:activeScreenshot()}:{screenshots,items:reviewItems()})});
    await flushDraft(true);setWorkflowBusy(true);if(kind==='mockup')await openMockup(payload);
    else await openReview(payload);
  }catch(error){showToast(error.message||'Could not open the design workspace.');}
  finally{renderingScreenshot=false;setWorkflowBusy(false);renderUi();}
}

function seedElementSelection(shot){
  const rect=shot.initialSelection;if(!rect)return;
  if(![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)||rect.width<=0||rect.height<=0)return;
  const x=Math.max(0,rect.x),y=Math.max(0,rect.y),right=Math.min(shot.width,rect.x+rect.width),bottom=Math.min(shot.height,rect.y+rect.height);
  if(right<=x||bottom<=y)return;
  const groupId=`region-${nextGroupId++}`;shapes.push({type:'region',x,y,width:right-x,height:bottom-y,screenshotId:shot.id,groupId,treatment:'outline'});
  comments[groupId]='';regionOptions[groupId]={changeId:groupId};selectedShapeIndices=new Set([shapes.length-1]);pendingFocusGroupId=groupId;
}

function draftStatus(message, error=false) {
  const output = document.querySelector('#draftStatus');
  if (output.textContent === message && output.disabled === !error) return;
  output.textContent = message;
  output.disabled = !error;
  output.dataset.state = message.startsWith('Saving') ? 'saving' : error ? 'error' : 'ready';
  output.title = error ? 'Retry saving this draft' : 'Unfinished annotations are saved locally';
}

let queuedRevision = -1;
function scheduleDraftSave() {
  if (!draftReady || draftStopped || savedNote || workflowBusy || renderingScreenshot) return;
  draftRevision++;
  clearTimeout(draftTimer);
  draftStatus('Saving draft…');
  draftTimer = setTimeout(flushDraft, 250);
}

function flushDraft(allowRender=false) {
  clearTimeout(draftTimer);
  if (!draftReady || draftStopped || savedNote || queuedRevision === draftRevision) return draftWriteChain;
  if (interaction || loadingScreenshot || restoringHistory || workflowBusy || (renderingScreenshot && !allowRender)) {
    draftTimer = setTimeout(flushDraft,250);
    return draftWriteChain;
  }
  const revision = queuedRevision = draftRevision;
  // Register the snapshot now, before another page can read an older revision.
  // The draft store already serializes writes for each capture.
  const payload = { capture, state:snapshotState(), generalComment, targetListId:targetList?.id,
    views:canvasView.snapshot(), cropRect:structuredClone(cropRect) };
  draftWriteChain = saveEditorDraft(captureId,payload).then(() => {
    if (revision === draftRevision) draftStatus('Draft saved');
  }).catch(() => {
    if (revision === queuedRevision) {
      queuedRevision = -1;
      draftStatus('Draft save failed — retry',true);
    }
  });
  return draftWriteChain;
}
async function clearEditorDraft(){draftStopped=true;clearTimeout(draftTimer);await draftWriteChain;try{await deleteEditorDraft(captureId);}catch(error){draftStopped=false;throw error;}}
function focusSelection(){const rect=selectionBounds();if(rect)canvasView.focus(rect);scheduleDraftSave();}
function snapped(rect,mode,extra={}){
  if(!alignmentControls.enabled||currentTool==='measure'||currentTool==='crop')return rect;
  const references=shapes.filter((shape,index)=>onActiveScreenshot(shape)&&!selectedShapeIndices.has(index));
  const result=snapRectangle(rect,references,{width:baseCanvas.width,height:baseCanvas.height},{mode,tolerance:7*canvasPixelScale(),...extra});
  snapGuides=result.guides;return result.rect;
}

function activeScreenshot() {
  return screenshots.find((shot) => shot.id === activeScreenshotId);
}

function onActiveScreenshot(shape) {
  return shape.screenshotId === activeScreenshotId;
}

function screenshotLabel(id) {
  return screenshotDisplayLabel(screenshots.findIndex((shot) => shot.id === id) + 1,screenshots.find(shot=>shot.id===id)?.name);
}

function screenshotReorderBusy() {
  return loadingScreenshot || workflowBusy || restoringHistory || interaction || savedNote || cropRect;
}

function clearScreenshotDropMarker() {
  elements.screenshotTabs.querySelectorAll('[data-drop-side]').forEach(tab => delete tab.dataset.dropSide);
}

function finishScreenshotDrag() {
  clearInterval(screenshotDrag?.scrollTimer);
  screenshotDrag = null;
  clearScreenshotDropMarker();
  elements.screenshotTabs.querySelectorAll('.screenshot-dragging').forEach(tab => tab.classList.remove('screenshot-dragging'));
}

function reorderScreenshot(id, insertionIndex) {
  if (screenshotReorderBusy()) return;
  const from = screenshots.findIndex(shot => shot.id === id);
  if (from < 0) return;
  const to = Math.max(0, Math.min(screenshots.length - 1, insertionIndex - (from < insertionIndex ? 1 : 0)));
  if (from === to) return;
  const [shot] = screenshots.splice(from, 1);
  screenshots.splice(to, 0, shot);
  pushHistory();
  renderUi();
  const tab = [...elements.screenshotTabs.children].find(tab => tab.dataset.screenshotId === id)?.querySelector('[role="tab"]');
  tab?.focus({ preventScroll: true });
  tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  showToast(`Moved to ${screenshotLabel(id)}. Undo restores the previous order.`);
}

function updateScreenshotDrop(clientX) {
  if (!screenshotDrag) return;
  clearScreenshotDropMarker();
  const tabs = [...elements.screenshotTabs.children];
  let index = tabs.findIndex(tab => clientX < tab.getBoundingClientRect().left + tab.getBoundingClientRect().width / 2);
  if (index < 0) index = tabs.length;
  screenshotDrag.insertionIndex = index;
  const marker = tabs[Math.min(index, tabs.length - 1)];
  if (marker) marker.dataset.dropSide = index === tabs.length ? 'after' : 'before';
}

function scrollScreenshotDrag() {
  if (!screenshotDrag) return;
  const bounds = elements.screenshotTabs.getBoundingClientRect();
  const x = screenshotDrag.clientX;
  const now = performance.now();
  const delta = Math.min(100, Math.max(10, now - (screenshotDrag.lastScroll || now-20)));
  screenshotDrag.lastScroll = now;
  const speed = (x < bounds.left + 42 ? -1 : x > bounds.right - 42 ? 1 : 0) * delta;
  if (speed) {
    const previous = elements.screenshotTabs.scrollLeft;
    elements.screenshotTabs.scrollLeft += speed;
    if (previous !== elements.screenshotTabs.scrollLeft) updateScreenshotDrop(x);
  }
}

function renderScreenshotTabs() {
  const model = screenshots.map(shot => ({ id: shot.id, label: screenshotLabel(shot.id), title: shot.pageTitle,
    blob: shot.originalBlob, draggable: screenshots.length > 1 && !savedNote }));
  if (model.length === screenshotTabModel.length && model.every((item, index) =>
    Object.keys(item).every(key => item[key] === screenshotTabModel[index][key]))) {
    // Keep loaded thumbnails, focus and horizontal scroll when only selection or
    // the drawing tool changes. Replacing these nodes made the strip flicker.
    for (const wrapper of elements.screenshotTabs.children) {
      wrapper.querySelector('.screenshot-tab').setAttribute('aria-selected', String(wrapper.dataset.screenshotId === activeScreenshotId));
    }
    return;
  }
  screenshotTabModel = model;
  const scrollLeft = elements.screenshotTabs.scrollLeft;
  for (const [id, url] of thumbnailUrls) {
    if (!screenshots.some((shot) => shot.id === id)) {
      URL.revokeObjectURL(url);
      thumbnailUrls.delete(id);
    }
  }
  elements.screenshotTabs.replaceChildren(...screenshots.map((shot) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "screenshot-tab";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(shot.id === activeScreenshotId));
    button.setAttribute("aria-label", screenshotLabel(shot.id));
    button.title = `${shot.pageTitle || screenshotLabel(shot.id)} — drag to reorder; Alt + Left/Right to move`;
    button.draggable = screenshots.length > 1 && !savedNote;
    if (!thumbnailUrls.has(shot.id)) thumbnailUrls.set(shot.id, URL.createObjectURL(shot.originalBlob));
    const image = document.createElement("img");
    image.src = thumbnailUrls.get(shot.id);
    image.alt = "";
    image.draggable = false;
    const label = document.createElement("span");
    label.className = "shot-name";
    label.textContent = shot.name || shot.pageTitle || "Screenshot";
    const number = document.createElement('span');
    number.className = 'shot-index';
    number.textContent = String(screenshots.indexOf(shot) + 1);
    button.append(image, number, label);
    button.addEventListener("click", () => switchScreenshot(shot.id));
    const wrapper = document.createElement("div");
    wrapper.className = "screenshot-tab-wrap";
    wrapper.dataset.screenshotId = shot.id;
    button.addEventListener('dragstart', event => {
      if (screenshotReorderBusy() || screenshots.length < 2) { event.preventDefault(); return; }
      finishScreenshotDrag();
      screenshotDrag = { id: shot.id, insertionIndex: screenshots.indexOf(shot), clientX: event.clientX };
      event.dataTransfer.setData('application/x-annotator-screenshot', shot.id);
      event.dataTransfer.effectAllowed = 'move';
      wrapper.classList.add('screenshot-dragging');
      screenshotDrag.scrollTimer = setInterval(scrollScreenshotDrag, 20);
    });
    button.addEventListener('dragend', finishScreenshotDrag);
    button.addEventListener('keydown', event => {
      if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const index = screenshots.findIndex(item => item.id === shot.id);
      reorderScreenshot(shot.id, index + (event.key === 'ArrowLeft' ? -1 : 2));
    });
    const trash = document.createElement("button");
    trash.type = "button";
    trash.className = "screenshot-trash";
    trash.setAttribute("aria-label", "Remove " + screenshotLabel(shot.id));
    trash.title = "Remove screenshot and its annotations (Undo available)";
    trash.append(icon('close'));
    trash.addEventListener("click", () => removeScreenshot(shot.id));
    wrapper.append(button, trash);
    return wrapper;
  }));
  elements.screenshotTabs.scrollLeft = scrollLeft;
}

async function removeScreenshot(id) {
  if(renderingScreenshot)return;
  if (loadingScreenshot || workflowBusy || restoringHistory || interaction || savedNote) return;
  loadingScreenshot = true;
  elements.app.inert = true;
  try {
    const removed = new Set(shapes.filter(shape => shape.screenshotId === id).map(shape => shape.groupId));
    shapes = shapes.filter(shape => !removed.has(shape.groupId));
    screenshots = screenshots.filter(shot => shot.id !== id);
    pruneUnusedComments();
    repeatDraft = null;
    moveDraft = null;
    moveStep = "source";
    redrawTarget = null;
    selectedShapeIndices = new Set();
    cropRect = null;
    elements.cropActions.hidden = true;
    currentTool = "select";
    if (id === activeScreenshotId) {
      activeScreenshotId = screenshots[0]?.id;
      currentBaseBlob = activeScreenshot()?.baseBlob;
      if (currentBaseBlob) await drawBlobToBase(currentBaseBlob);
      else { imageSource.clear(); baseCanvas.width = 1; baseCanvas.height = 1; elements.canvas.hidden = true; }
    }
    setCaptureContext();
    pushHistory();
    renderUi();
    showToast("Screenshot and its linked annotations removed. Ctrl+Z to undo.");
  } finally {
    loadingScreenshot = false;
    elements.app.inert = false;
  }
}

async function switchScreenshot(id) {
  if(renderingScreenshot)return false;
  if (loadingScreenshot || workflowBusy || interaction || savedNote) return false;
  const shot = screenshots.find((item) => item.id === id);
  if (!shot) return false;
  if (id === activeScreenshotId) return true;
  workspace.previewMarks(false);
  loadingScreenshot = true;
  elements.app.inert = true;
  try {
    await drawBlobToBase(shot.baseBlob);
    activeScreenshotId = id;
    currentBaseBlob = shot.baseBlob;
    shot.width = baseCanvas.width; shot.height = baseCanvas.height;
    elements.canvas.hidden = false;
    selectedShapeIndices = new Set();
    cropRect = null;
    elements.cropActions.hidden = true;
    if (redrawTarget) {
      redrawTarget = null;
      if (currentTool === 'measure') measurementPreviousTool = 'select';
      else currentTool = "select";
      elements.canvas.dataset.tool = currentTool;
    }
    setCaptureContext();
    renderUi();
    elements.screenshotTabs.querySelector('[aria-selected="true"]')?.scrollIntoView({ block:'nearest',inline:'nearest' });
    return true;
  } finally {
    loadingScreenshot = false;
    elements.app.inert = false;
  }
}

async function addScreenshots(files) {
  if (!files.length || renderingScreenshot) return;
  if (loadingScreenshot || workflowBusy || savedNote || interaction || restoringHistory) return;
  loadingScreenshot = true;
  elements.app.inert = true;
  let added;
  try {
    added = await readScreenshots(files, error => showToast(error.message));
    screenshots.push(...added);
  } catch (error) {
    showToast(error.message);
    return;
  } finally {
    loadingScreenshot = false;
    elements.app.inert = false;
    elements.screenshotFiles.value = "";
  }
  if (added.length) {
    await switchScreenshot(added[added.length - 1].id);
    pushHistory();
  }
}

function announceActiveEditor() {
  if (!capture || savedNote || document.visibilityState !== "visible") return;
  window.desktop.editorActive({ captureId: capture.id, screenshotCount: screenshots.length, ready: draftReady && elements.canvasLoading.hidden && !elements.canvas.hidden }).catch(() => {});
}

async function appendStoredCapture(id) {
  if(renderingScreenshot)return false;
  if (!capture || savedNote || loadingScreenshot || workflowBusy || restoringHistory || interaction ||
      document.querySelector('dialog[open]')) return false;
  if (screenshots.some((shot) => shot.id === id)) return true;
  loadingScreenshot = true;
  elements.app.inert = true;
  let shot;
  try {
    const incoming = await getCapture(id);
    // A batch imported on capture home belongs in its own editor. Appending
    // only its first image would silently discard the rest.
    if (!incoming?.originalBlob || incoming.initialScreenshots?.length > 1) return false;
    if(incoming.initialSelection&&(moveDraft||repeatDraft||redrawTarget))return false;
    if(incoming.imageRole==='proposed'){
      const source=screenshots.find(shot=>shot.id===incoming.sourceScreenshotId);if(!source||!incoming.sourceImageHash)return false;
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await(source.baseBlob||source.originalBlob).arrayBuffer()))].map(value=>value.toString(16).padStart(2,'0')).join('');
      if(hash!==incoming.sourceImageHash)return false;
    }
    const bitmap = await createImageBitmap(incoming.originalBlob);
    shot = { ...incoming, baseBlob: incoming.originalBlob, width: bitmap.width, height: bitmap.height };
    bitmap.close();
    screenshots.push(shot);
    attachedCaptureIds.add(id);
  } finally {
    loadingScreenshot = false;
    elements.app.inert = false;
  }
  await switchScreenshot(shot.id);
  if(shot.initialSelection){selectTool('rectangle',{convert:false});seedElementSelection(shot);}
  pushHistory();
  renderUi();
  showToast(`${screenshotLabel(shot.id)} added from ${shot.pageTitle || "another page"}.`);
  return true;
}

function closeScreenshotMenu(restoreFocus = false) {
  const targetId = screenshotMenuTargetId;
  elements.screenshotPasteMenu.hidden = true;
  screenshotMenuTargetId = null;
  if (restoreFocus) {
    const target = [...elements.screenshotTabs.children].find(tab => tab.dataset.screenshotId === targetId)?.querySelector('[role="tab"]');
    (target || elements.screenshotStrip).focus({ preventScroll: true });
  }
}

async function clipboardScreenshotPng(blob) {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close();
  return canvasToBlob(canvas);
}

async function copyScreenshotFromMenu() {
  const shot = screenshots.find(shot => shot.id === screenshotMenuTargetId); closeScreenshotMenu();
  if (!shot) { showToast('That screenshot is no longer available.'); return; }
  try { await window.desktop.copyImage(await (await clipboardScreenshotPng(shot.baseBlob || shot.originalBlob)).arrayBuffer()); showToast(`${screenshotLabel(shot.id)} copied.`); }
  catch (error) { showToast(error.message || 'Could not copy the screenshot.'); }
}

function annotationNumbers() {
  return new Map(orderedGroupIds().map((id, index) => [id, index+1]));
}

async function exportScreenshot(shot, numbers = annotationNumbers()) {
  const regions = shapes.filter(shape => shape.screenshotId === shot.id);
  const bitmap = await imageSource.use(shot.baseBlob || shot.originalBlob, image =>
    renderAnnotationImage(image, regions, regionOptions, numbers));
  try {
    const annotatedBlob = await canvasToBlob(bitmap);
    return { annotatedBlob, width:bitmap.width, height:bitmap.height };
  } finally {
    bitmap.width = bitmap.height = 1;
  }
}

async function annotatedScreenshotBlob(shot) {
  if (!shot || renderingScreenshot || workflowBusy || restoringHistory || loadingScreenshot || interaction) {
    throw new Error('Finish the current operation first.');
  }
  renderingScreenshot = true;
  elements.app.inert = true;
  try {
    await flushDraft(true);
    return (await exportScreenshot(shot)).annotatedBlob;
  } finally {
    renderingScreenshot = false;
    elements.app.inert = false;
  }
}

async function transferContext(mode, data) {
  if (mode === 'text') {
    await window.desktop.copyText(instructionText(data));
    return true;
  }
  const bytes=await (await contextPng(data)).arrayBuffer();
  if (mode==='save') return Boolean(await window.desktop.saveImage(bytes));
  await window.desktop.copyImage(bytes);
  return true;
}

async function sendContext(mode) {
  if (savedNote || restoringHistory || interaction || renderingScreenshot || workflowBusy) return;
  if (cropRect || redrawTarget) {showToast('Finish the crop or redraw first.');return;}
  const validated = validateAnnotation();
  if (!validated) return;
  const numbers = annotationNumbers();
  const screens = screenshots.map(shot => ({
    width:shot.width, height:shot.height,
    render:() => imageSource.use(shot.baseBlob || shot.originalBlob, image =>
      renderAnnotationImage(image, shapes.filter(s=>s.screenshotId===shot.id),regionOptions,numbers))
  }));
  const rows=validated.regions.map(region=>{
    const options=region.options;
    const target=screenshots.findIndex(s=>s.id===options.destinationScreenshotId)+1;
    const text=intentInstruction(region.type==='navigate'
      ? {...region, options:{...options, destinationLabel:'screen S'+target}} : region);
    const boxes=shapes.filter(s=>s.groupId===region.groupId)
      .map(s=>({...s,screen:screenshots.findIndex(shot=>shot.id===s.screenshotId)+1}));
    return {number:region.number,text,boxes,link:options.changeId};
  });
  if (screens.some(s=>!s.width||!s.height)) {
    showToast('Open each screenshot once to finish loading it.');return;
  }
  const focused=document.activeElement;
  renderingScreenshot=true;
  elements.app.inert=true;
  try {
    const saved=await transferContext(mode,{screens,rows,overall:validated.wholeImageComment});
    if (saved) showToast(mode==='text'?'Instructions copied.':mode==='save'?'Context PNG saved.':'Context copied. Paste it in your coding chat.');
  } catch(error) {
    showToast(error.message || 'Could not copy. Save the context PNG instead.');
  } finally {
    renderingScreenshot=false;
    elements.app.inert=false;
    if (focused?.isConnected) focused.focus({preventScroll:true});
    void flushDraft();
  }
}
connectContextControls(sendContext);

async function copyAnnotatedFromMenu() {
  const shot = screenshots.find(shot => shot.id === screenshotMenuTargetId); closeScreenshotMenu(); if (!shot) return;
  try { await window.desktop.copyImage(await (await annotatedScreenshotBlob(shot)).arrayBuffer()); showToast('Annotated screenshot copied.'); }
  catch (error) { showToast(error.message || 'Could not copy the annotated screenshot.'); }
}

async function pasteScreenshotFromClipboard() {
  closeScreenshotMenu();
  try { const image = await window.desktop.pasteImage(); await addScreenshots([await (await fetch(image.dataUrl)).blob()]); }
  catch (error) { showToast(error.message || 'Clipboard image unavailable.'); }
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  window.setTimeout(() => elements.toast.classList.remove("visible"), 2200);
}

function canvasToBlob(canvas, type = "image/png", quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not create screenshot image."))),
      type,
      quality
    );
  });
}

function annotationScale() {
  return Math.max(1, Math.min(baseCanvas.width, baseCanvas.height) / 720);
}

function normalizeRect(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  };
}

function isUsefulRect(rect) {
  return rect.width >= 8 * annotationScale() && rect.height >= 8 * annotationScale();
}

function orderedGroupIds(sourceShapes = shapes) {
  return [...new Set(sourceShapes.map(shape => shape.groupId))];
}

function groupNumber(groupId, sourceShapes = shapes) {
  const ids = orderedGroupIds(sourceShapes);
  const index = ids.indexOf(groupId);
  return index >= 0 ? index + 1 : ids.length + 1;
}

function renderCanvas() {
  cancelAnimationFrame(pointerRenderFrame);
  pointerRenderFrame = 0;
  if (!baseCanvas.width) return;
  const regions = currentTool === 'measure' ? [] : shapes.filter(shape => onActiveScreenshot(shape) && !(currentTool === 'move' && moveDraft?.groupId === shape.groupId));
  const selection = currentTool !== 'measure' ? [...selectedShapeIndices].map(index => shapes[index]).filter(shape => shape && onActiveScreenshot(shape)) : [];
  if (moveDraft && currentTool === 'move' && onActiveScreenshot(moveDraft)) {
    const draft = { ...moveDraft, groupId: moveDraft.groupId || `move-draft-${moveStep}`, moveRole: 'source', treatment: 'outline' };
    regions.push(draft);
    selection.push(draft);
  }
  if (interaction?.preview && currentTool !== 'measure') regions.push(interaction.preview);
  // Only the screenshot's blur treatment is rasterized in the live canvas.
  // Borders, numbers, grids, arrows and handles are rendered as vectors.
  // Raster work is independent of the SVG geometry. Ordinary drawing/zooming
  // must not copy millions of unchanged screenshot pixels for every event.
  const liveBlur = regions.filter(shape => shape.treatment === 'blur');
  const liveKey = JSON.stringify([rasterRevision, liveBlur]);
  if (paintedRaster !== liveKey) {
    context.clearRect(0, 0, elements.canvas.width, elements.canvas.height);
    context.drawImage(baseCanvas, 0, 0);
  }
  if (paintedRaster !== liveKey) for (const shape of liveBlur) {
    context.save(); context.beginPath(); context.rect(shape.x, shape.y, shape.width, shape.height); context.clip();
    context.filter = `blur(${Math.round(12 * annotationScale())}px)`; context.drawImage(baseCanvas, 0, 0);
    context.filter = 'none'; context.fillStyle = 'rgba(20,24,35,0.16)'; context.fillRect(shape.x, shape.y, shape.width, shape.height); context.restore();
  }
  paintedRaster = liveKey;
  const numbers = annotationNumbers();
  annotationOverlay.render({ regions, selection, pairs: moveConnectorPairs(regions), crop: currentTool === 'measure' ? null : cropRect,
    options: regionOptions, number: id => numbers.get(id) || numbers.size + 1, activeDivider: interaction?.mode === 'grid-divider' ? interaction.target : null,
    measurement: currentTool === 'measure' ? measurementTool.rect : null,
    gap: currentTool==='measure'?measurementTool.gap:null,guides:currentTool==='measure'?[]:snapGuides });
}

function selectedGroups() {
  return orderedGroupIds(
    [...selectedShapeIndices]
      .sort((a, b) => a - b)
      .map((index) => shapes[index])
      .filter(Boolean)
  );
}

function syncToolbar() {
  const extra = [...document.querySelectorAll('#moreTools [data-tool]')].find(node => node.dataset.tool === currentTool);
  document.querySelector('#moreTools > summary').classList.toggle('active', !!extra);
  alignmentControls.element.hidden=currentTool==='measure';alignmentControls.refresh();
  const measuring = currentTool === 'measure';
  elements.undoButton.disabled = measuring ? !measurementTool.canUndo : historyIndex <= 0;
  elements.redoButton.disabled = measuring ? !measurementTool.canRedo : historyIndex >= history.length - 1;
  elements.clearButton.disabled = measuring ? !(measurementTool.rect||measurementTool.gap) : shapes.length === 0;
  elements.deleteSelectedButton.disabled = measuring ? !(measurementTool.rect||measurementTool.gap) : selectedShapeIndices.size === 0;
  elements.groupButton.disabled =
    measuring || selectedShapeIndices.size < 2 || selectedGroups().length < 2 ||
    [...selectedShapeIndices].some((index) => !onActiveScreenshot(shapes[index]) || shapes[index].moveRole || shapes[index].action);

  document.querySelectorAll("button[data-tool]").forEach((button) => {
    const active = button.dataset.tool === currentTool;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  document.querySelectorAll("[data-treatment]").forEach((button) => {
    button.disabled = measuring;
    const active =
      currentTool === "rectangle" && button.dataset.treatment === currentTreatment;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  const moveOptionsVisible = currentTool === "move" && moveStep === "destination" && moveDraft;
  elements.moveQuickActions.hidden = !moveOptionsVisible;
  document.querySelector("#moveSizing").value = moveOptions.sizing || "default";
  document.querySelector("#movePlacement").value = moveOptions.placement || "inside";
  document.querySelector("#cancelRepeatButton").hidden = !repeatDraft;

  if (currentTool === "move") {
    elements.moveHint.hidden = false;
    const destinationHint = ["above", "below"].includes(moveOptions.placement)
      ? `Mark the item it should go ${moveOptions.placement}`
      : "Now draw where that item should go";
    elements.moveHint.textContent = moveStep === "source"
      ? "Draw the item’s current location"
      : `${destinationHint}${moveDraft && !onActiveScreenshot(moveDraft) ? ` (from ${screenshotLabel(moveDraft.screenshotId)})` : ""}`;
  } else if (currentTool === "redraw") {
    elements.moveHint.hidden = false;
    elements.moveHint.textContent = `Redraw the ${redrawTarget?.role || "selected"} box; press Escape to cancel`;
  } else if (currentTool === "remove") {
    elements.moveHint.hidden = false;
    elements.moveHint.textContent = "Mark what to remove";
  } else {
    elements.moveHint.hidden = true;
  }
  if (repeatDraft) {
    elements.moveHint.hidden = false;
    elements.moveHint.textContent = currentTool === "move"
      ? (moveStep === "source" ? "Apply elsewhere: draw another source" : "Apply elsewhere: draw its destination")
      : "Apply elsewhere: draw another target";
  } else if (["add", "replace", "behavior", "keep",'navigate'].includes(currentTool)) {
    elements.moveHint.hidden = false;
    elements.moveHint.textContent = { add: "Draw where to add content", replace: "Draw the content to replace", behavior: "Draw the item whose behavior should change", keep: "Draw the area to keep unchanged",navigate:'Mark a control, then choose its destination' }[currentTool];
  }
  elements.canvas.dataset.moveStep = moveStep;
  if (measuring) { elements.moveHint.hidden = true; elements.moveQuickActions.hidden = true; document.querySelector('#cancelRepeatButton').hidden = true; }
}

function syncHistoryComment(groupId, text) {
  const changeId = regionOptions[groupId]?.changeId || groupId;
  history.forEach((state) => {
    if (
      (state.regionOptions?.[groupId]?.changeId || groupId) === changeId &&
      (Object.prototype.hasOwnProperty.call(state.comments, groupId) ||
      state.shapes.some((shape) => shape.groupId === groupId))
    ) {
      state.comments[groupId] = text;
    }
  });
}

function linkedGroups(groupId) {
  const changeId = regionOptions[groupId]?.changeId || groupId;
  return orderedGroupIds().filter(id => (regionOptions[id]?.changeId || id) === changeId);
}

function regionLinkBusy() {
  return loadingScreenshot || workflowBusy || restoringHistory || savedNote || interaction || moveDraft || repeatDraft || redrawTarget;
}

function canDragRegion(groupId) {
  return !regionLinkBusy() && regionHasNoText(groupId);
}

function regionHasNoText(groupId) {
  return linkedGroups(groupId).every(id => !(comments[id] || '').trim() && !normalizeGrid(regionOptions[id]?.grid));
}

function regionKind(groupId) {
  const shape = shapes.find(shape => shape.groupId === groupId);
  return shape?.moveRole ? 'move' : shape?.action || 'region';
}

function canLinkRegions(sourceId, targetId) {
  return orderedGroupIds().includes(sourceId) && orderedGroupIds().includes(targetId) &&
    canDragRegion(sourceId) && !linkedGroups(targetId).includes(sourceId) &&
    regionKind(sourceId) === regionKind(targetId);
}

function finishRegionDrag() {
  draggedRegionGroup = null;
  elements.regionList.querySelectorAll('.dragging-region, .region-drop-target').forEach(card => {
    card.classList.remove('dragging-region', 'region-drop-target');
    delete card.dataset.dropLabel;
  });
}

function linkExistingRegions(sourceId, targetId) {
  if (!canLinkRegions(sourceId, targetId)) return false;
  const sourceGroups = linkedGroups(sourceId);
  const sourceNumber = groupNumber(sourceId), targetNumber = groupNumber(targetId);
  const targetOptions = { ...regionOptions[targetId], changeId: regionOptions[targetId]?.changeId || targetId };
  const targetText = comments[targetId] || '';
  for (const id of sourceGroups) {
    regionOptions[id] = structuredClone(targetOptions);
    comments[id] = targetText;
  }
  selectedShapeIndices = new Set(shapes.flatMap((shape, index) => sourceGroups.includes(shape.groupId) && onActiveScreenshot(shape) ? [index] : []));
  finishRegionDrag();
  pushHistory();
  renderUi();
  showToast(`Box ${sourceNumber} added to box ${targetNumber}'s linked targets. Undo restores it.`);
  return true;
}

function wireRegionDrag(card, groupId) {
  const eligible = regionHasNoText(groupId);
  const handle = document.createElement('button');
  handle.type = 'button'; handle.className = 'redraw-button region-drag-handle';
  handle.append(icon('link')); handle.disabled = !eligible;
  handle.draggable = eligible;
  handle.setAttribute('aria-label', `Drag box ${groupNumber(groupId)} to link its instruction`);
  handle.title = eligible ? 'Drag this empty box onto another annotation card to share its instruction.' : 'Clear this box’s own text and grid before linking it to a different instruction.';
  card.querySelector('.region-heading').append(handle);
  card.draggable = eligible;
  card.addEventListener('dragstart', event => {
    if (event.target.closest('textarea, input') && !regionHasNoText(groupId)) return;
    if (!canDragRegion(groupId) || event.target.closest('textarea, input, select, .linked-target-link, .box-controls, .grid-controls, .item-order-handle, .quick-instructions')) { event.preventDefault(); return; }
    draggedRegionGroup = groupId;
    event.dataTransfer.effectAllowed = 'link';
    event.dataTransfer.setData('application/x-annotator-region', groupId);
    event.dataTransfer.setDragImage(card, 25, 20);
    card.classList.add('dragging-region');
  });
  card.addEventListener('dragover', event => {
    if (!draggedRegionGroup) return;
    // Never let an internal card drag paste text into a textarea instead.
    event.preventDefault();
    const accepts = canLinkRegions(draggedRegionGroup, groupId);
    event.dataTransfer.dropEffect = accepts ? 'link' : 'none';
    card.classList.toggle('region-drop-target', accepts);
    card.dataset.dropLabel = `Share box ${groupNumber(groupId)}'s instruction`;
  });
  card.addEventListener('dragleave', event => {
    if (!card.contains(event.relatedTarget)) card.classList.remove('region-drop-target');
  });
  card.addEventListener('drop', event => {
    if (!draggedRegionGroup) return;
    event.preventDefault(); event.stopPropagation();
    const sourceId = draggedRegionGroup;
    if (event.dataTransfer.getData('application/x-annotator-region') !== sourceId || !linkExistingRegions(sourceId, groupId)) {
      finishRegionDrag();
      showToast('Link an empty box to another box of the same tool type. Existing text is kept.');
    }
  });
  card.addEventListener('dragend', finishRegionDrag);
}

function cardForGroup(groupId) {
  const primary = linkedGroups(groupId)[0] || groupId;
  return elements.regionList.querySelector(`[data-group-id="${CSS.escape(primary)}"]`);
}

async function focusLinkedTarget(groupId, screenshotId) {
  if (!await switchScreenshot(screenshotId)) return;
  if (repeatDraft || moveDraft) return;
  selectTool("select");
  selectedShapeIndices = new Set(shapes.flatMap((shape, index) =>
    shape.groupId === groupId && onActiveScreenshot(shape) ? [index] : []));
  renderUi();
  focusSelection();
}

function appendLinkedTargets(card, groups) {
  const targets = document.createElement("div");
  targets.className = "linked-targets";
  for (const groupId of groups) {
    const row = document.createElement("div");
    row.className = "linked-target-row";
    const groupShapes = shapes.filter(shape => shape.groupId === groupId);
    const number = groupNumber(groupId);
    const source = groupShapes.find(shape => shape.moveRole === "source");
    const refs = source ? groupShapes.filter(shape => shape.moveRole) :
      [...new Set(groupShapes.map(shape => shape.screenshotId))].map(screenshotId => ({ screenshotId }));
    for (const ref of refs) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "redraw-button linked-target-link";
      link.dataset.targetGroup = groupId;
      const role = ref.moveRole ? ` · ${ref.moveRole === "source" ? "Source" : "Destination"}` : "";
      link.textContent = `Box ${number}${role} · ${screenshotLabel(ref.screenshotId)}`;
      link.classList.toggle("active", groupShapes.some(shape => shape.screenshotId === ref.screenshotId && selectedShapeIndices.has(shapes.indexOf(shape))));
      link.addEventListener("click", () => focusLinkedTarget(groupId, ref.screenshotId));
      row.append(link);
      if (ref.moveRole) {
        const redraw = document.createElement("button");
        redraw.type = "button";
        redraw.className = "redraw-button";
        redraw.textContent = "Redraw";
        redraw.setAttribute("aria-label", `Redraw ${ref.moveRole} for box ${number}`);
        redraw.addEventListener("click", () => startRedraw(groupId, ref.moveRole));
        row.append(redraw);
      }
    }
    targets.append(row);
  }
  card.querySelector(".region-heading").after(targets);
}

function recordIntent(groupId) {
  if (repeatDraft) {
    regionOptions[groupId] = structuredClone(repeatDraft.options);
    comments[groupId] = repeatDraft.text;
    for (const id of linkedGroups(groupId)) regionOptions[id] = structuredClone(repeatDraft.options);
    repeatDraft = null;
  } else {
    regionOptions[groupId] = { changeId: groupId, ...(currentTool === "move" ? { sizing: moveOptions.sizing, placement: moveOptions.placement } : {}) };
  }
}

function startRepeat(groupId) {
  const shape = shapes.find(shape => shape.groupId === groupId);
  selectTool(shape.moveRole ? "move" : shape.action || "rectangle", { convert: false });
  repeatDraft = { options: structuredClone(regionOptions[groupId] || { changeId: groupId }), text: comments[groupId] || "" };
  moveOptions = structuredClone(repeatDraft.options);
  renderUi();
}

function appendIntentControls(card, groupId, type) {
  const options = regionOptions[groupId] || {};
  const controls = document.createElement("div");
  controls.className = "intent-controls";
  const repeat = document.createElement("button");
  repeat.className = "redraw-button"; repeat.type = "button";
  iconButton(repeat, 'repeat', 'Apply elsewhere', 'Apply this instruction to another box');
  repeat.classList.add('apply-elsewhere');
  repeat.addEventListener("click", () => startRepeat(groupId));
  card.querySelector(".card-tools").append(repeat);
  const setOption = (key, value) => {
    for (const id of linkedGroups(groupId)) regionOptions[id] = { ...regionOptions[id], [key]: value };
    pushHistory();
  };
  function select(label, key, choices, fallback) {
    const field = document.createElement("label"); field.textContent = label;
    const input = document.createElement("select"); input.setAttribute("aria-label", label);
    for (const [value, name] of choices) input.add(new Option(name, value));
    input.value = options[key] || fallback;
    input.addEventListener("change", () => { setOption(key, input.value); renderRegionPanel(); });
    field.append(input); controls.append(field);
  }
  if (type === "move") {
    select("Size", "sizing", [["default","As drawn"],["fit","Fit to destination"],["exact","Keep original size"],["half","Half height"]], "default");
    select("Placement", "placement", [["inside","Inside destination"],["below","Below marked item"],["above","Above marked item"],["right","Align right"],["left","Align left"]], "inside");
  }
  if (type === "behavior") {
    select("Behavior", "behavior", [["toggle","On click: toggle on/off"],["click-show","On click: show…"],["click-hide","On click: hide…"],["show","Show only when…"],["hide","Hide when…"],["disabled","Disabled until…"]], "toggle");
    if (options.behavior && options.behavior !== "toggle") {
      const condition = document.createElement("input");
      const isTarget = options.behavior.startsWith("click-");
      condition.maxLength = 1000; condition.placeholder = isTarget ? "What should appear or disappear?" : "e.g. an image is added";
      condition.setAttribute("aria-label", isTarget ? "Target" : "Condition"); condition.value = options.condition || "";
      condition.addEventListener("change", () => setOption("condition", condition.value));
      controls.append(condition);
    }
  }
  const count = linkedGroups(groupId).length;
  if (count > 1) controls.dataset.linked = count;
  card.append(controls);
  if(['region','move'].includes(type)){
    const quick=appendQuickInstructionControls(card,{number:groupNumber(groupId),onApply:key=>{
    if(regionLinkBusy()||renderingScreenshot)return;
    try{const next=appendQuickInstruction(comments[groupId],key);if(next===comments[groupId])return;
      for(const id of linkedGroups(groupId))comments[id]=next;pushHistory();pendingFocusGroupId=groupId;renderUi();
      const field=cardForGroup(groupId)?.querySelector('textarea');field?.setSelectionRange(next.length,next.length);
    }catch(error){showToast(error.message);}
    }});
    iconButton(quick.querySelector('summary'), 'behavior', 'Quick instruction');
    card.querySelector('.card-tools').append(quick);
    quick.open=openQuickGroups.has(groupId);quick.addEventListener('toggle',()=>{ if(quick.isConnected) quick.open?openQuickGroups.add(groupId):openQuickGroups.delete(groupId); });
  }
  if(type==='navigate')appendFlowControls(card,groupId);
  if (['region', 'add', 'replace', 'move'].includes(type)) appendGridControls(card, groupId);
  appendBoxControls(card, groupId);
}

function appendFlowControls(card,groupId){
  const control=document.createElement('div');control.className='flow-target';
  const label=document.createElement('label');label.textContent='Opens screenshot';
  const select=document.createElement('select');select.setAttribute('aria-label',`Destination screen for box ${groupNumber(groupId)}`);
  select.add(new Option('Choose destination…',''));
  const sources=new Set(shapes.filter(shape=>linkedGroups(groupId).includes(shape.groupId)).map(shape=>shape.screenshotId));
  for(const shot of screenshots)if(!sources.has(shot.id))select.add(new Option(screenshotLabel(shot.id),shot.id));
  select.value=regionOptions[groupId]?.destinationScreenshotId||'';
  select.addEventListener('change',()=>{for(const id of linkedGroups(groupId))regionOptions[id]={...regionOptions[id],destinationScreenshotId:select.value};pushHistory();renderUi();});
  label.append(select);control.append(label);
  const target=screenshots.find(shot=>shot.id===select.value);
  if(target){
    const show=document.createElement('button');show.className='redraw-button';show.type='button';show.textContent='Show destination';
    show.addEventListener('click',async()=>{if(await switchScreenshot(target.id))canvasView.focus({x:0,y:0,width:baseCanvas.width,height:baseCanvas.height});});control.append(show);
    const preview=document.createElement('img');preview.alt=`Click marked control → ${screenshotLabel(target.id)}`;preview.src=thumbnailUrls.get(target.id);control.append(preview);
  }
  card.append(control);
}

function appendGridControls(card, groupId) {
  let grid = normalizeGrid(regionOptions[groupId]?.grid) || { columns: 1, rows: 1 };
  const controls = document.createElement('div'); controls.className = 'grid-controls';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.dataset.gridToggle = '';
  iconButton(toggle, 'grid', 'Grid for box ' + groupNumber(groupId), 'Grid rows and columns');
  const tools = card.querySelector('.card-tools');
  function setExpanded(value) {
    controls.hidden = !value;
    toggle.setAttribute('aria-expanded', String(value));
    toggle.classList.toggle('has-grid', !!normalizeGrid(regionOptions[groupId]?.grid));
  }
  setExpanded(openGrids.has(groupId) || !!normalizeGrid(regionOptions[groupId]?.grid));
  toggle.onclick = () => {
    if (controls.hidden) openGrids.add(groupId); else openGrids.delete(groupId);
    setExpanded(controls.hidden);
    if (!controls.hidden && !controls.isConnected) populate();
    if (!controls.hidden) controls.querySelector('input').focus();
  };
  tools.append(toggle);
  const quick = document.createElement('button'); quick.type = 'button'; quick.className = 'redraw-button'; quick.textContent = '4 columns';
  quick.setAttribute('aria-label', `Split box ${groupNumber(groupId)} into 4 columns`);
  quick.dataset.columns = '';
  iconButton(quick, 'columns', quick.getAttribute('aria-label'), 'Split into four equal columns');
  quick.addEventListener('click', () => {
    const next = normalizeGrid({ ...grid, columns:4, rows:1, columnStops:undefined, rowStops:undefined });
    if (JSON.stringify(next) === JSON.stringify(normalizeGrid(grid))) {
      setExpanded(true);
      return;
    }
    for (const id of linkedGroups(groupId)) regionOptions[id] = { ...regionOptions[id], grid:next };
    pushHistory();
    renderUi();
  });
  tools.append(quick);
  if (controls.hidden) return;
  populate();
  function populate() {
    const defaultPlaceholder = card.querySelector('textarea').placeholder;
    const apply = (value, rebuild = true) => {
      const next = normalizeGrid(value);
      if (JSON.stringify(next) === JSON.stringify(normalizeGrid(grid))) return;
      for (const id of linkedGroups(groupId)) {
        regionOptions[id] = { ...regionOptions[id], grid: next };
      }
      grid = next || { columns: 1, rows: 1 };
      pushHistory();
      if (rebuild) renderUi();
      else {
        clear.hidden = !next;
        equal.hidden = !next;
        updateProportions();labelControls.update(next); setExpanded(true);
        card.querySelector('textarea').placeholder = next ? 'Optional grid note…' : defaultPlaceholder;
        const draggable = canDragRegion(groupId);
        card.draggable = draggable;
        const handle = card.querySelector('.region-drag-handle');
        if (handle) { handle.draggable = draggable; handle.disabled = !draggable; }
        renderCanvas();
      }
    };
    for (const key of ['columns', 'rows']) {
      const label = document.createElement('label'); label.textContent = key === 'columns' ? 'Columns' : 'Rows';
      const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = '24'; input.step = '1'; input.value = String(grid[key]);
      input.setAttribute('aria-label', `${label.textContent} for box ${groupNumber(groupId)}`);
      input.addEventListener('change', () => {
        const value = Number(input.value);
        if (!Number.isInteger(value) || value < 1 || value > 24) { input.value = String(grid[key]); showToast('Use 1–24 columns or rows.'); return; }
        if (value !== grid[key]) apply({ ...grid, [key]: value }, false);
      });
      label.append(input); controls.append(label);
    }
    const equal = document.createElement('button'); equal.type = 'button'; equal.className = 'redraw-button'; equal.textContent = 'Equal spacing';
    equal.hidden = !normalizeGrid(regionOptions[groupId]?.grid);
    equal.addEventListener('click', () => apply({ ...grid, columnStops:undefined,rowStops:undefined })); controls.append(equal);
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'redraw-button'; clear.textContent = 'Clear grid';
    clear.hidden = !normalizeGrid(regionOptions[groupId]?.grid);
    clear.addEventListener('click', () => { openGrids.delete(groupId); apply(null); }); controls.append(clear);
    if (!clear.hidden) {
      card.querySelector('textarea').placeholder = 'Optional grid note…';
    }
    card.append(controls);
    const hint = document.createElement('div'); hint.className = 'grid-proportions';
    function updateProportions() {
      const widths = axis => { const stops = [0, ...gridStops(grid, axis), 1]; return stops.slice(1).map((stop, i) => `${Math.round((stop - stops[i]) * 1000) / 10}%`).join(' / '); };
      hint.textContent = [grid.columnStops ? `Columns: ${widths('column')}` : '', grid.rowStops ? `Rows: ${widths('row')}` : ''].filter(Boolean).join(' · ');
      hint.hidden = !(grid.columnStops || grid.rowStops);
    }
    updateProportions(); card.append(hint);
    const labelControls=appendGridLabelControls(card,{grid,groupNumber:groupNumber(groupId),onChange:next=>apply(next,false)});
    controls.title = 'Drag an interior line on the screenshot to adjust its proportions. Hold Shift to draw across a divider.';
  }
}

function appendBoxControls(card, groupId) {
  const ids = linkedGroups(groupId);
  const indices = shapes.flatMap((shape, index) => ids.includes(shape.groupId) ? [index] : []);
  let index = indices.find(index => selectedShapeIndices.has(index) && onActiveScreenshot(shapes[index]) && shapes[index].moveRole === 'destination');
  index ??= indices.find(index => selectedShapeIndices.has(index) && onActiveScreenshot(shapes[index]));
  if (index === undefined) index = indices.find(index => onActiveScreenshot(shapes[index]) && shapes[index].moveRole !== 'source') ?? indices[0];
  if (index === undefined) return;
  let shape = shapes[index];
  const details = document.createElement('details'); details.className = 'box-controls'; details.open = openBoxControls.has(groupId);
  const summary = document.createElement('summary');
  const sizeText = document.createElement('span');
  summary.append(icon(shape.boxConstraints?.sizeLocked ? 'lock' : 'settings'), sizeText);
  const showSize = () => {
    sizeText.textContent = Math.round(shape.width) + ' × ' + Math.round(shape.height);
    summary.setAttribute('aria-label', 'Size and locks for box ' + groupNumber(groupId) + ' · ' + sizeText.textContent);
    summary.title = 'Size and locks';
  };
  showSize();
  details.append(summary);
  card.querySelector('.card-tools').prepend(details);
  // A closed size inspector needs no fields, menus or event listeners.
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    if (details.open) {
      openBoxControls.add(groupId);
      if (details.childElementCount === 1) populate();
    } else openBoxControls.delete(groupId);
  });
  if (details.open) populate();
  function populate() {
    // A closed single-box inspector can outlive a reorder or image switch.
    if (indices.length === 1) index = shapes.findIndex(box => box.groupId === groupId);
    shape = shapes[index];
    if (!shape) return;
    const width = baseCanvas.width, height = baseCanvas.height;
    if (!onActiveScreenshot(shape)) {
      const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'redraw-button'; edit.textContent = `Edit on ${screenshotLabel(shape.screenshotId)}`;
      edit.addEventListener('click', async () => { if (await switchScreenshot(shape.screenshotId)) { selectedShapeIndices = new Set([index]); renderUi(); } });
      details.append(edit); return;
    }
    if (indices.length > 1) {
      const choose = document.createElement('select'); choose.setAttribute('aria-label', `Box to resize for item ${groupNumber(groupId)}`);
      for (const candidate of indices) {
        const target = shapes[candidate];
        choose.add(new Option(`Box ${groupNumber(target.groupId)}${target.moveRole ? ' · ' + target.moveRole : ''} · ${screenshotLabel(target.screenshotId)}`, String(candidate)));
      }
      choose.value = String(index);
      choose.addEventListener('change', async () => {
        const target = Number(choose.value);
        if (await switchScreenshot(shapes[target].screenshotId)) { selectedShapeIndices = new Set([target]); renderUi(); }
      });
      details.append(choose);
    }
    const dimensionInputs = new Map();
    const applyRect = rect => {
      if (loadingScreenshot || restoringHistory || workflowBusy || interaction || savedNote) return;
      if (['x', 'y', 'width', 'height'].every(key => Math.abs(rect[key] - shape[key]) < .001)) return;
      const sizeChanged = shape.width !== rect.width || shape.height !== rect.height;
      shape = { ...shape, ...rect }; shapes[index] = shape;
      if (moveDraft?.groupId === shape.groupId && shape.moveRole !== 'destination') moveDraft = { ...moveDraft, ...rect };
      if (sizeChanged && shape.moveRole && ['exact', 'half'].includes(regionOptions[shape.groupId]?.sizing)) {
        for (const id of linkedGroups(shape.groupId)) regionOptions[id].sizing = 'default';
      }
      selectedShapeIndices = onActiveScreenshot(shape) ? new Set([index]) : selectedShapeIndices;
      pushHistory();
      showSize();
      for (const [key, input] of dimensionInputs) input.value = String(Math.round(shape[key] * 10) / 10);
      dimensionInputs.get('width').max = String(width - shape.x);
      dimensionInputs.get('height').max = String(height - shape.y);
      const sizing = card.querySelector('[aria-label="Size"]'); if (sizing && shape.moveRole) sizing.value = regionOptions[shape.groupId]?.sizing || 'default';
      scale.value = '100'; renderCanvas();
    };
    const position = document.createElement('div');
    position.className = 'box-size-row';
    for (const key of ['x','y']) {
      const label = document.createElement('label');
      label.textContent = key.toUpperCase();
      const input = document.createElement('input');
      input.type = 'number'; input.min = '0'; input.step = '1';
      input.value = String(Math.round(shape[key]*10)/10);
      input.setAttribute('aria-label', key.toUpperCase() + ' position for box ' + groupNumber(shape.groupId) + (shape.moveRole?' '+shape.moveRole:''));
      dimensionInputs.set(key,input);
      input.addEventListener('change', () => {
        const max = key === 'x' ? width-shape.width : height-shape.height;
        const value = input.valueAsNumber;
        if (Number.isFinite(value)) applyRect({ ...shape, [key]:Math.max(0,Math.min(max,value)) });
        input.value = String(Math.round(shape[key]*10)/10);
      });
      label.append(input); position.append(label);
    }
    details.append(position);
    const dimensions = document.createElement('div'); dimensions.className = 'box-size-row';
    for (const [key, title] of [['width', 'Width'], ['height', 'Height']]) {
      const label = document.createElement('label'); label.textContent = title;
      const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = String(key === 'width' ? width - shape.x : height - shape.y);
      input.step = '1'; input.value = String(Math.round(shape[key] * 10) / 10); input.disabled = !!shape.boxConstraints?.sizeLocked;
      input.setAttribute('aria-label', `${title} for box ${groupNumber(shape.groupId)}${shape.moveRole ? ' ' + shape.moveRole : ''}`);
      dimensionInputs.set(key, input);
      input.addEventListener('change', () => {
        const value = Number(input.value);
        if (!(value >= 1)) { input.value = String(Math.round(shape[key])); return; }
        applyRect(setBoxDimension(shape, key, value, { width, height }));
      });
      label.append(input); dimensions.append(label);
    }
    details.append(dimensions);
    const locks = document.createElement('div'); locks.className = 'box-lock-row';
    for (const [key, title] of [['aspectLocked', 'Lock proportions'], ['sizeLocked', 'Lock size']]) {
      const label = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.checked = !!shape.boxConstraints?.[key];
      input.setAttribute('aria-label', `${title} for box ${groupNumber(shape.groupId)}${shape.moveRole ? ' ' + shape.moveRole : ''}`);
      input.addEventListener('change', () => {
        if (loadingScreenshot || restoringHistory || workflowBusy || interaction || savedNote) { input.checked = !!shape.boxConstraints?.[key]; return; }
        shapes[index] = { ...shape, boxConstraints: { ...shape.boxConstraints, [key]: input.checked } };
        if (moveDraft?.groupId === shape.groupId && shape.moveRole !== 'destination') moveDraft.boxConstraints = { ...shapes[index].boxConstraints };
        pushHistory(); renderUi();
      });
      label.append(input, document.createTextNode(title)); locks.append(label);
    }
    details.append(locks);
    const scaleRow = document.createElement('div'); scaleRow.className = 'box-size-row';
    const label = document.createElement('label'); label.textContent = 'Scale %';
    const scale = document.createElement('input'); scale.type = 'number'; scale.min = '1'; scale.max = '1000'; scale.step = '1'; scale.value = '100'; scale.disabled = !!shape.boxConstraints?.sizeLocked;
    scale.setAttribute('aria-label', `Scale percent for box ${groupNumber(shape.groupId)}${shape.moveRole ? ' ' + shape.moveRole : ''}`); label.append(scale); scaleRow.append(label);
    const apply = document.createElement('button'); apply.type = 'button'; apply.className = 'redraw-button'; apply.textContent = 'Apply scale'; apply.disabled = scale.disabled;
    const resize = () => { const percent = Number(scale.value); if (percent >= 1 && percent <= 1000) applyRect(scaleBox(shape, percent / 100, { width, height })); else showToast('Use 1–1000%. Scaling is anchored at the top-left and fits inside the screenshot.'); };
    apply.addEventListener('click', resize); scale.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); resize(); } });
    scaleRow.append(apply); details.append(scaleRow);
    details.title = 'Dimensions use screenshot pixels. Scale is relative to the current size, anchored at the top-left. Lock size still allows moving the box.';
  }
}

function renderRegionPanel() {
  const panelScroll = document.querySelector('.panel-scroll');
  const scrollTop = panelScroll.scrollTop;
  const measuring = currentTool === 'measure';
  const contextCount=document.querySelector('#contextCount');
  contextCount.hidden=screenshots.length<2;
  const caption=screenshots.length+' screens';
  if (contextCount.textContent!==caption)contextCount.textContent=caption;
  document.querySelector('#noteTools').hidden = measuring;
  document.querySelector('#panelEmpty').hidden = true;
  document.querySelector('#measurementPanel').hidden = !measuring;
  document.querySelector('.panel-footer').hidden = measuring;
  elements.regionList.hidden = measuring;
  if (measuring) { elements.generalCommentCard.hidden = true; measurementTool.render(); return; }
  const rows = collectCards(shapes, regionOptions);
  document.querySelector('#originalNotice').hidden = !(shapes.some(shape=>shape.treatment==='blur') ||
    screenshots.some(shot=>shot.baseBlob && shot.originalBlob !== shot.baseBlob));
  elements.generalCommentCard.hidden = rows.length > 0 && !generalVisible && !generalComment.trim();
  if (screenshots.length < 2) onlyCurrent = false;
  filterControl.disabled = screenshots.length < 2;
  filterControl.setAttribute('aria-pressed', String(onlyCurrent));
  filterControl.title = onlyCurrent ? 'Show all screenshots' : 'Show only this screenshot';
  if (elements.generalComment.value !== generalComment) elements.generalComment.value = generalComment;
  const length = String(generalComment.length);
  if (elements.generalCommentCount.textContent !== length) elements.generalCommentCount.textContent = length;
  elements.generalComment.parentElement.classList.toggle("near-limit", generalComment.length >= 1800);

  const screenKey = JSON.stringify(screenshots.map(shot => [shot.id, shot.name]));
  const nextCards = new Map();
  const cards = rows.map(row => {
    const { groupId, linked, boxIndices, numbers } = row;
    const index = numbers[0] - 1;
    const allSelected = boxIndices.some(i => selectedShapeIndices.has(i));
    const previous = renderedCards.get(groupId);
    const key = JSON.stringify([screenKey, linked, boxIndices.map(i => shapes[i]),
      linked.map(id => regionOptions[id]), boxIndices.length > 1 ? boxIndices.filter(i => selectedShapeIndices.has(i)) : null]);
    const position = JSON.stringify([activeScreenshotId, numbers, boxIndices]);
    if (previous?.key === key && previous.field.value === (comments[groupId] || "")) {
      const unchanged = position === previous.position;
      const reusable = !unchanged && boxIndices.length === 1 && !previous.card.querySelector('.grid-controls, .box-controls > :not(summary), .flow-target');
      if (unchanged || reusable) {
        if (!unchanged) {
          if (previous.number !== index + 1) renumberCard(previous.card,index+1);
          previous.indices[0] = boxIndices[0];
          previous.number = index + 1;
          previous.position = position;
        }
        previous.card.classList.toggle('selected', allSelected);
        nextCards.set(groupId, previous);
        return previous.card;
      }
    }
    const card = createRegionCard({groupId, linked, boxIndices, index, allSelected});
    nextCards.set(groupId, { card,key,position,number:index+1,indices:boxIndices,field:card.querySelector('textarea') });
    return card;
  });
  renderedCards = nextCards;
  let visible = 0;
  cards.forEach((card, index) => {
    const hide = onlyCurrent && !rows[index].boxIndices.some(i => onActiveScreenshot(shapes[i]));
    if (card.hidden !== hide) card.hidden = hide;
    if (!hide) visible++;
  });
  const count = onlyCurrent ? visible + ' / ' + cards.length : String(cards.length);
  if (noteCount.textContent !== count) noteCount.textContent = count;
  document.querySelector('#panelEmpty').hidden = visible > 0;
  document.querySelector('#startBox').hidden = !!cards.length;
  document.querySelector('#showAll').hidden = !cards.length;
  placeCards(elements.regionList, cards);
  if (panelScroll.scrollTop !== scrollTop) panelScroll.scrollTop = scrollTop;

  if (pendingFocusGroupId) {
    workspace.showPanel();
    const card = cardForGroup(pendingFocusGroupId);
    const field = card?.querySelector(shapes.some(shape => shape.groupId === pendingFocusGroupId && shape.action === 'navigate') ? '.flow-target select' : 'textarea');
    pendingFocusGroupId = null;
    field?.focus();
  }
}

function createRegionCard({groupId, linked, boxIndices, index, allSelected}) {
  const card = elements.regionTemplate.content.firstElementChild.cloneNode(true);
  const textarea = card.querySelector("textarea");
  const characterCount = card.querySelector(".character-count");
  const heading = card.querySelector(".move-kind");
  const actions = card.querySelector(".region-actions");
  const moveSource = boxIndices.map(i => shapes[i]).find(shape => shape.groupId === groupId && shape.moveRole === 'source');
  const moveDestination = boxIndices.map(i => shapes[i]).find(shape => shape.groupId === groupId && shape.moveRole === 'destination');
  const isRemoval = boxIndices.some((shapeIndex) => shapes[shapeIndex].action === "remove");
  const intentType = moveSource ? "move" : shapes[boxIndices[0]]?.action || "region";

  card.dataset.groupId = groupId;
  card.dataset.kind = intentType;
  wireRegionDrag(card, groupId);
  const order = itemOrderControls.attach(card,{groupId,number:index+1});
  iconButton(order, 'order', 'Reorder item ' + (index + 1), 'Drag to reorder · Alt + ↑ / ↓');
  order.addEventListener('keydown', event => {
    if (!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key) || regionLinkBusy()) return;
    event.preventDefault();
    const direction = event.key === 'ArrowUp' ? -1 : 1;
    const visible = [...elements.regionList.children].filter(item => !item.hidden);
    const target = visible[visible.indexOf(card)+direction];
    if (!target) return;
    reorderCard(groupId, target.dataset.groupId, direction < 0 ? 'before' : 'after');
    cardForGroup(groupId)?.querySelector('.item-order-handle')?.focus();
  });
  const show=document.createElement('button');show.type='button';show.className='redraw-button show-box';show.textContent='⌖';show.setAttribute('aria-label',`Show box ${index+1}`);show.title=`Focus box ${index+1}`;
  iconButton(show,'focus',show.getAttribute('aria-label'), show.title);
  show.addEventListener('click',()=>focusLinkedTarget(groupId,shapes[boxIndices.find(i=>onActiveScreenshot(shapes[i]))??boxIndices[0]].screenshotId));
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'duplicate-note';
  iconButton(copy, 'copy', 'Duplicate note ' + (index+1), 'Duplicate note and boxes (Ctrl+D)');
  copy.onclick = () => duplicateCard(groupId);
  card.querySelector('.region-heading').append(copy,show);
  card.classList.toggle("selected", allSelected);
  card.querySelector(".region-number").textContent = String(index + 1);
  card.querySelector(".region-number").title = linked.length > 1 ? linked.length + ' linked boxes' : 'Box ' + (index + 1);
  const tools = document.createElement('div');
  tools.className = 'card-tools';
  card.append(tools);
  textarea.value = comments[groupId] || "";
  textarea.setAttribute("aria-label", `Comment for box ${index + 1}`);
  textarea.placeholder = moveSource && moveDestination || isRemoval || intentType==='navigate'
    ? "Optional details…"
    : "Describe what should change…";
  if (["keep", "behavior"].includes(intentType)) textarea.placeholder = "Optional details…";
  if (["add", "replace"].includes(intentType)) textarea.placeholder = intentType === "add" ? "What should be added here?" : "Replace with…";
  characterCount.textContent = String(textarea.value.length);
  textarea.parentElement.classList.toggle("near-limit", textarea.value.length >= 1800);
  appendIntentControls(card, groupId, intentType);
  if (["keep", "add", "replace", "behavior"].includes(intentType)) {
    heading.hidden = false;
    heading.textContent = { keep: "Keep unchanged", add: "Add content", replace: "Replace content", behavior: "Behavior" }[intentType];
  }
  if(intentType==='navigate'){heading.hidden=false;heading.textContent='Screen flow';}

  if (moveSource && moveDestination) {
    heading.hidden = false;
    heading.textContent = "Move pair";
    actions.hidden = linked.length > 1;
    actions.querySelectorAll("[data-redraw-role]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        startRedraw(groupId, button.dataset.redrawRole);
      });
    });
  } else if (isRemoval) {
    heading.hidden = false;
    heading.textContent = "Remove item";
  }

  if (linked.length > 1) {
    appendLinkedTargets(card, linked);
  } else if (screenshots.length > 1) {
    const links = document.createElement("div");
    links.className = "region-screenshots";
    const groupShots = [...new Set(boxIndices.map((i) => shapes[i].screenshotId))];
    for (const id of groupShots) {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "redraw-button";
      const role = moveSource && moveDestination && moveSource.screenshotId !== moveDestination.screenshotId
        ? (id === moveSource.screenshotId ? "Source · " : "Destination · ") : "";
      link.setAttribute('aria-label', role + screenshotLabel(id));
      link.title = role + screenshotLabel(id);
      const full = document.createElement('span');
      full.className = 'visually-hidden';
      full.textContent = screenshotLabel(id);
      const caption = document.createElement('span');
      const shot = screenshots.find(item => item.id === id);
      caption.textContent = role + (shot?.name || '#' + (screenshots.indexOf(shot)+1));
      link.append(icon('image'), caption, full);
      link.addEventListener("click", (event) => {
        event.stopPropagation();
        focusLinkedTarget(groupId,id);
      });
      links.append(link);
    }
    if (groupShots.length === 1) heading.after(links);
    else card.querySelector(".region-heading").after(links);
  }

  card.addEventListener("click", async (event) => {
    if (event.target.closest("textarea, button, input, select, .intent-controls, .box-controls, .grid-controls, .grid-proportions, .grid-label-controls, .quick-instructions, .flow-target")) return;
    if (regionLinkBusy() || cropRect) return;
    const visible = boxIndices.filter((i) => onActiveScreenshot(shapes[i]));
    if (!visible.length && !(await switchScreenshot(shapes[boxIndices[0]].screenshotId))) return;
    selectedShapeIndices = new Set(boxIndices.filter((i) => onActiveScreenshot(shapes[i])));
    currentTool = "select";
    moveDraft = null;
    moveStep = "source";
    elements.canvas.dataset.tool = currentTool;
    currentTreatment = shapes[boxIndices[0]]?.treatment || currentTreatment;
    renderUi();
    focusSelection();
  });

  textarea.addEventListener("focus", () => {
    selectedShapeIndices = new Set(boxIndices.filter((i) => onActiveScreenshot(shapes[i])));
    currentTreatment = shapes[boxIndices[0]]?.treatment || currentTreatment;
    for (const other of elements.regionList.querySelectorAll('.selected')) {
      if (other !== card) other.classList.remove('selected');
    }
    card.classList.add('selected');
    syncToolbar();
    renderCanvas();
  });

  textarea.addEventListener("input", () => {
    for (const id of linked) {
      comments[id] = textarea.value;
      syncHistoryComment(id, textarea.value);
    }
    characterCount.textContent = String(textarea.value.length);
    textarea.parentElement.classList.toggle("near-limit", textarea.value.length >= 1800);
    textarea.removeAttribute("aria-invalid");
    // Updating eligibility must not replace the focused textarea while typing.
    const eligible = linked.every(id => !(comments[id] || '').trim() && !normalizeGrid(regionOptions[id]?.grid));
    card.draggable = eligible;
    const handle = card.querySelector('.region-drag-handle');
    handle.disabled = !eligible; handle.draggable = eligible;
    scheduleDraftSave();
  });

  textarea.addEventListener("keydown", (event) => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      textarea.blur();
    }
  });

  if (!actions.hidden) {
    card.querySelector('.region-heading').after(actions);
    for (const button of actions.children) {
      const label = button.textContent;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.replaceChildren(icon('edit'), button.dataset.redrawRole === 'source' ? 'Source' : 'Destination');
    }
  }
  return card;
}

function renderUi() {
  canvasView.apply();
  const dimensions = document.querySelector('#imageSize');
  const size = screenshots.length ? baseCanvas.width + ' × ' + baseCanvas.height : '';
  if (dimensions.textContent !== size) dimensions.textContent = size;
  document.querySelector("#emptyScreenshots").hidden = screenshots.length > 0;
  renderScreenshotTabs();
  syncToolbar();
  renderRegionPanel();
  renderCanvas();
  scheduleDraftSave();
}

function snapshotState() {
  return {
    screenshots: screenshots.map((shot) => ({ ...shot })),
    activeScreenshotId,
    shapes: structuredClone(shapes),
    comments: structuredClone(comments),
    regionOptions: structuredClone(regionOptions),
    moveDraft: structuredClone(moveDraft),
    moveOptions: structuredClone(moveOptions),
    repeatDraft: structuredClone(repeatDraft),
    selectedShapeIndices: [...selectedShapeIndices],
    currentTool: currentTool === 'measure' ? measurementPreviousTool : currentTool,
    currentTreatment,
    nextGroupId
  };
}

function pushHistory() {
  if (restoringHistory) return;
  history = history.slice(0, historyIndex + 1);
  history.push(snapshotState());
  historyIndex = history.length - 1;
  syncToolbar();
  scheduleDraftSave();
}

async function restoreState(state) {
  restoringHistory = true;
  screenshots = state.screenshots.map((shot) => ({ ...shot }));
  activeScreenshotId = state.activeScreenshotId;
  currentBaseBlob = activeScreenshot()?.baseBlob;
  moveDraft = structuredClone(state.moveDraft || null);
  moveOptions = structuredClone(state.moveOptions || {});
  moveStep = moveDraft ? "destination" : "source";
  currentTool = moveDraft ? "move" : state.currentTool || "select";
  redrawTarget = null;
  if (currentTool === "redraw") currentTool = "select";
  shapes = structuredClone(state.shapes);
  comments = structuredClone(state.comments);
  regionOptions = structuredClone(state.regionOptions || {});
  currentTreatment=state.currentTreatment||'outline';
  repeatDraft = structuredClone(state.repeatDraft || null);
  nextGroupId = state.nextGroupId;
  selectedShapeIndices = new Set(state.selectedShapeIndices || []);
  cropRect = null;
  interaction = null;
  elements.cropActions.hidden = true;
  if (currentBaseBlob) {
    await drawBlobToBase(currentBaseBlob);
    Object.assign(activeScreenshot(), {width:baseCanvas.width,height:baseCanvas.height});
  } else { imageSource.clear(); baseCanvas.width = 1; baseCanvas.height = 1; }
  elements.canvas.hidden = !currentBaseBlob;
  setCaptureContext();
  restoringHistory = false;
  renderUi();
  // Undo/Redo can pass through an earlier saved shape order in less than
  // the typing debounce. Commit the final order even on an immediate reload.
  if (draftReady) void flushDraft();
}

async function undo() {
  if(renderingScreenshot)return;
  if (currentTool === 'measure') { interaction = null; measurementTool.undo(); return; }
  if (historyIndex <= 0 || restoringHistory || loadingScreenshot || workflowBusy) return;
  historyIndex -= 1;
  await restoreState(history[historyIndex]);
}

async function redo() {
  if(renderingScreenshot)return;
  if (currentTool === 'measure') { interaction = null; measurementTool.redo(); return; }
  if (historyIndex >= history.length - 1 || restoringHistory || loadingScreenshot || workflowBusy) return;
  historyIndex += 1;
  await restoreState(history[historyIndex]);
}

function pointFromEvent(event) {
  const bounds = elements.canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * elements.canvas.width,
    y: ((event.clientY - bounds.top) / bounds.height) * elements.canvas.height
  };
}

function drawingRect(start, end) {
  const rect = normalizeRect(start, end);
  const x = Math.max(0, Math.min(baseCanvas.width, rect.x));
  const y = Math.max(0, Math.min(baseCanvas.height, rect.y));
  const right = Math.max(0, Math.min(baseCanvas.width, rect.x + rect.width));
  const bottom = Math.max(0, Math.min(baseCanvas.height, rect.y + rect.height));
  return { x, y, width: right - x, height: bottom - y };
}

function canvasPixelScale() {
  return elements.canvas.width / Math.max(1, elements.canvas.getBoundingClientRect().width);
}

function resizeHandles(shape) {
  const x = shape.x, y = shape.y, right = x + shape.width, bottom = y + shape.height;
  const midX = (x + right) / 2, midY = (y + bottom) / 2;
  return [
    ["nw", x, y, "nwse-resize"], ["ne", right, y, "nesw-resize"],
    ["sw", x, bottom, "nesw-resize"], ["se", right, bottom, "nwse-resize"],
    ["n", midX, y, "ns-resize"], ["s", midX, bottom, "ns-resize"],
    ["w", x, midY, "ew-resize"], ["e", right, midY, "ew-resize"]
  ].map(([name, x, y, cursor]) => ({ name, x, y, cursor }));
}

function resizeHandleAtPoint(point) {
  if (cropRect || currentTool === "crop" || currentTool === "redraw" || loadingScreenshot || restoringHistory || workflowBusy) return null;
  const tolerance = 12 * canvasPixelScale();
  const candidates = currentTool === "move" && moveDraft && onActiveScreenshot(moveDraft)
    ? [{ shape: moveDraft, draft: true }]
    : [...selectedShapeIndices].reverse().filter(index => shapes[index] && onActiveScreenshot(shapes[index])).map(index => ({ shape: shapes[index], index }));
  let best = null;
  for (const candidate of candidates) {
    for (const handle of resizeHandles(candidate.shape)) {
      const distance = Math.hypot(handle.x - point.x, handle.y - point.y);
      if (distance <= tolerance && (!best || distance < best.distance)) best = { ...candidate, ...handle, distance,
        locked: !!candidate.shape.boxConstraints?.sizeLocked, cursor: candidate.shape.boxConstraints?.sizeLocked ? 'not-allowed' : handle.cursor };
    }
  }
  return best;
}

function resizedRect(original, handle, dx, dy) {
  const min = Math.min(6 * canvasPixelScale(), original.width, original.height);
  return resizeBox(original, handle, dx, dy, { width: baseCanvas.width, height: baseCanvas.height }, min);
}

function gridDividerAtPoint(point) {
  if (cropRect || moveDraft || repeatDraft || currentTool === 'crop' || currentTool === 'redraw' || loadingScreenshot || workflowBusy || restoringHistory) return null;
  const tolerance = 7 * canvasPixelScale();
  if (!shapes.some(shape => regionOptions[shape.groupId]?.grid)) return null;
  const indices = [...new Set([...selectedShapeIndices].reverse().concat(shapes.map((_, index) => index).reverse()))];
  for (const index of indices) {
    const shape = shapes[index];
    if (!shape || !onActiveScreenshot(shape) || shape.moveRole === 'source') continue;
    const grid = normalizeGrid(regionOptions[shape.groupId]?.grid);
    if (!grid) continue;
    let best = null;
    for (const axis of ['column', 'row']) {
      if (axis === 'column' && (point.y < shape.y + tolerance || point.y > shape.y + shape.height - tolerance)) continue;
      if (axis === 'row' && (point.x < shape.x + tolerance || point.x > shape.x + shape.width - tolerance)) continue;
      const positions = gridStops(grid, axis);
      for (const [stopIndex, stop] of positions.entries()) {
        const distance = axis === 'column' ? Math.abs(point.x - shape.x - stop * shape.width) : Math.abs(point.y - shape.y - stop * shape.height);
        if (distance <= tolerance && (!best || distance < best.distance)) best = { index, groupId: shape.groupId, axis, stopIndex, distance, rect: { ...shape }, cursor: axis === 'column' ? 'col-resize' : 'row-resize' };
      }
    }
    if (best) return best;
  }
  return null;
}

function shapeContainsPoint(shape, point) {
  const padding = 8 * annotationScale();
  return (
    point.x >= shape.x - padding &&
    point.x <= shape.x + shape.width + padding &&
    point.y >= shape.y - padding &&
    point.y <= shape.y + shape.height + padding
  );
}

function shapeIndexAtPoint(point) {
  for (let index = shapes.length - 1; index >= 0; index -= 1) {
    if (onActiveScreenshot(shapes[index]) && shapeContainsPoint(shapes[index], point)) return index;
  }
  return -1;
}

function selectionBounds(indices = selectedShapeIndices) {
  const selected = [...indices].map((index) => shapes[index]).filter(Boolean);
  if (!selected.length) return null;
  const left = Math.min(...selected.map((shape) => shape.x));
  const top = Math.min(...selected.map((shape) => shape.y));
  const right = Math.max(...selected.map((shape) => shape.x + shape.width));
  const bottom = Math.max(...selected.map((shape) => shape.y + shape.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function constrainedTranslation(bounds, dx, dy) {
  return {
    dx: Math.max(-bounds.x, Math.min(dx, elements.canvas.width - bounds.x - bounds.width)),
    dy: Math.max(-bounds.y, Math.min(dy, elements.canvas.height - bounds.y - bounds.height))
  };
}

function selectTool(tool, { convert = true } = {}) {
  if (renderingScreenshot || workflowBusy || restoringHistory || loadingScreenshot || savedNote) return;
  workspace.previewMarks(false);
  if (tool === 'measure') workspace.showPanel();
  if (tool === 'measure') {
    if (currentTool === 'measure') return;
    measurementPreviousTool = currentTool; currentTool = tool; interaction = null;
    document.querySelector('#moreTools').open = false; elements.cropActions.hidden = true;
    elements.canvas.dataset.tool = tool; elements.canvas.style.cursor = ''; renderUi(); return;
  }
  if (currentTool === 'measure') {
    measurementTool.cancel(); interaction = null; currentTool = measurementPreviousTool;
    if (tool === currentTool) { elements.canvas.dataset.tool = tool; elements.cropActions.hidden = !cropRect; renderUi(); return; }
  }
  const previousTool = currentTool;
  const pending = moveDraft;
  const selected = [...selectedShapeIndices];
  const candidate = selected.length === 1 ? shapes[selected[0]] : null;
  const useBox = convert && tool === "move" && previousTool === "rectangle" && candidate &&
    selected[0] === shapes.length - 1 && onActiveScreenshot(candidate) && !candidate.action && !candidate.moveRole &&
    shapes.filter(shape => shape.groupId === candidate.groupId).length === 1;
  const useSource = convert && tool === "rectangle" && previousTool === "move" && pending;
  repeatDraft = null;
  document.querySelector("#moreTools").open = false;
  currentTool = tool;
  if (tool === "move") {
    moveOptions = {};
    moveStep = "source";
    moveDraft = null;
  } else moveDraft = null;
  redrawTarget = null;
  if (tool !== "select") selectedShapeIndices = new Set();
  cropRect = null;
  interaction = null;
  elements.cropActions.hidden = true;
  elements.canvas.dataset.tool = tool;
  elements.canvas.dataset.dragging = "false";
  elements.canvas.style.cursor = "";
  if (useBox) {
    moveDraft = structuredClone(candidate);
    moveStep = "destination";
    pushHistory();
  } else if (useSource) {
    let index = shapes.findIndex(shape => shape.groupId === pending.groupId);
    if (index < 0) {
      const groupId = `region-${nextGroupId++}`;
      shapes.push({ type: "region", ...pending, groupId, treatment: currentTreatment });
      comments[groupId] = "";
      recordIntent(groupId);
      index = shapes.length - 1;
    }
    selectedShapeIndices = new Set([index]);
    pushHistory();
  }
  renderUi();
}

function commitMoveDestination(rect) {
  let sourceIndex = moveDraft.groupId ? shapes.findIndex(shape => shape.groupId === moveDraft.groupId) : -1;
  const existing = sourceIndex >= 0;
  const groupId = existing ? moveDraft.groupId : `region-${nextGroupId++}`;
  const source = { type: "region", ...moveDraft, groupId, moveRole: "source", treatment: "outline" };
  if (existing) {
    shapes[sourceIndex] = source;
    // Converting one linked Box must not turn the other Box targets into Move items.
    regionOptions[groupId] = { ...regionOptions[groupId], changeId: `${groupId}-move`, sizing: moveOptions.sizing, placement: moveOptions.placement };
  } else {
    sourceIndex = shapes.length;
    shapes.push(source);
    comments[groupId] = "";
    recordIntent(groupId);
  }
  shapes.push({ type: "region", ...rect, screenshotId: activeScreenshotId, groupId, moveRole: "destination", treatment: "outline" });
  selectedShapeIndices = new Set([sourceIndex, shapes.length - 1].filter(index => onActiveScreenshot(shapes[index])));
  moveDraft = null;
  moveStep = "source";
}

function createExactSizeDestination(sizing = "exact") {
  if (currentTool !== "move" || moveStep !== "destination" || !moveDraft) return;
  const destinationHeight = moveDraft.height * (sizing === "half" ? 0.5 : 1);
  moveOptions.sizing = sizing;
  if (repeatDraft) repeatDraft.options.sizing = sizing;
  if (moveDraft.width > baseCanvas.width || destinationHeight > baseCanvas.height) {
    showToast("The source is larger than this screenshot. Draw a destination to fit instead.");
    return;
  }
  const destination = {
    width: moveDraft.width,
    x: Math.min(moveDraft.x, baseCanvas.width - moveDraft.width),
    y: Math.min(moveDraft.y, baseCanvas.height - destinationHeight),
    height: destinationHeight
  };
  commitMoveDestination(destination);
  selectedShapeIndices = new Set([shapes.length - 1]);
  moveDraft = null;
  moveStep = "source";
  currentTool = "select";
  elements.canvas.dataset.tool = currentTool;
  pushHistory();
  renderUi();
  showToast(`${sizing === "half" ? "Half-height" : "Exact-size"} destination created. Drag the blue box to its new position.`);
}

async function startRedraw(groupId, role) {
  const index = shapes.findIndex((shape) => shape.groupId === groupId && shape.moveRole === role);
  if (index < 0) return;
  if (shapes[index].boxConstraints?.sizeLocked) { showToast('Unlock size before redrawing this box.'); return; }
  if (!(await switchScreenshot(shapes[index].screenshotId))) return;
  currentTool = "redraw";
  redrawTarget = { groupId, role, index };
  selectedShapeIndices = new Set([index]);
  moveDraft = null;
  cropRect = null;
  interaction = null;
  elements.cropActions.hidden = true;
  elements.canvas.dataset.tool = currentTool;
  showToast(`Redraw the ${role} box, then release.`);
  renderUi();
}

function applyTreatment(treatment) {
  if (currentTool === 'measure') return;
  currentTreatment = treatment;
  let changed = false;
  selectedShapeIndices.forEach((index) => {
    if (shapes[index] && !shapes[index].action && !shapes[index].moveRole && shapes[index].treatment !== treatment) {
      shapes[index].treatment = treatment;
      changed = true;
    }
  });
  if (changed) pushHistory();
  renderUi();
}

function onPointerDown(event) {
  if (event.button !== 0 || interaction) return;
  if (![elements.canvas, canvasViewFrame].includes(event.target)) return;
  if (!activeScreenshot()) return;
  if (!baseCanvas.width || (cropRect && currentTool !== 'measure') || loadingScreenshot || workflowBusy || restoringHistory) return;
  event.preventDefault();
  canvasViewFrame.setPointerCapture(event.pointerId);
  const point = pointFromEvent(event);
  if (currentTool === 'measure') { interaction = { mode: 'measure', pointerId: event.pointerId }; measurementTool.pointerDown(point, event.shiftKey); return; }
  const handle = event.shiftKey ? null : resizeHandleAtPoint(point);
  if (handle) {
    if (handle.locked) { showToast('Size is locked. Unlock it under Size & locks to resize.'); return; }
    const original = structuredClone(handle.draft ? moveDraft : shapes[handle.index]);
    interaction = { mode: "resize", pointerId: event.pointerId, start: point, handle, original, moved: false };
    if (!handle.draft) selectedShapeIndices = new Set([handle.index]);
    elements.canvas.style.cursor = handle.cursor;
    renderCanvas();
    return;
  }

  const divider = event.shiftKey ? null : gridDividerAtPoint(point);
  if (divider) {
    const originalOptions = new Map(linkedGroups(divider.groupId).map(id => [id, structuredClone(regionOptions[id])]));
    interaction = { mode: 'grid-divider', pointerId: event.pointerId, target: divider, originalGrid: normalizeGrid(regionOptions[divider.groupId]?.grid), originalOptions, moved: false };
    selectedShapeIndices = new Set([divider.index]); elements.canvas.style.cursor = divider.cursor; renderCanvas(); return;
  }

  if (currentTool === "move") {
    interaction = {
      mode: moveStep === "source" ? "draw-move-source" : "draw-move-destination",
      pointerId: event.pointerId,
      start: point,
      preview: null
    };
    return;
  }

  if (currentTool === "redraw") {
    interaction = { mode: "redraw", pointerId: event.pointerId, start: point, preview: null };
    return;
  }

  if (currentTool === "select") {
    const hitIndex = shapeIndexAtPoint(point);
    if (event.shiftKey) {
      if (hitIndex >= 0) {
        if (selectedShapeIndices.has(hitIndex)) selectedShapeIndices.delete(hitIndex);
        else selectedShapeIndices.add(hitIndex);
      }
      interaction = null;
      renderUi();
      return;
    }

    if (hitIndex < 0) {
      selectedShapeIndices = new Set();
      interaction = null;
      renderUi();
      return;
    }

    if (!selectedShapeIndices.has(hitIndex)) selectedShapeIndices = new Set([hitIndex]);
    if (!document.querySelector('#notesPanel').inert) {
      cardForGroup(shapes[hitIndex].groupId)?.scrollIntoView({block:'nearest'});
    }
    currentTreatment = shapes[hitIndex].treatment || "outline";
    interaction = {
      mode: "move",
      pointerId: event.pointerId,
      start: point,
      bounds: selectionBounds(),
      originals: new Map(
        [...selectedShapeIndices].map((index) => [index, structuredClone(shapes[index])])
      ),
      moved: false
    };
    elements.canvas.dataset.dragging = "true";
    renderUi();
    return;
  }

  selectedShapeIndices = new Set();
  interaction = { mode: "draw", pointerId: event.pointerId, start: point, preview: null };
}

function schedulePointerRender() {
  if (!pointerRenderFrame) pointerRenderFrame = requestAnimationFrame(() => { pointerRenderFrame = 0; renderCanvas(); });
}

function onPointerMove(event) {
  if (!interaction) {
    const point = pointFromEvent(event);
    if (currentTool === 'measure') { measurementTool.hover(point);elements.canvas.style.cursor = measurementTool.cursor(point); return; }
    elements.canvas.style.cursor = resizeHandleAtPoint(point)?.cursor ||
      (!event.shiftKey && gridDividerAtPoint(point)?.cursor) ||
      (currentTool === "select" && shapeIndexAtPoint(point) >= 0 ? "grab" : "");
    return;
  }
  if (interaction.pointerId !== event.pointerId) return;
  const end = pointFromEvent(event);
  if (interaction.mode === 'measure') { measurementTool.pointerMove(end); return; }
  if (interaction.mode === 'grid-divider') {
    const { target, originalGrid } = interaction;
    const position = target.axis === 'column' ? (end.x - target.rect.x) / target.rect.width : (end.y - target.rect.y) / target.rect.height;
    const grid = moveGridStop(originalGrid, target.axis, target.stopIndex, position);
    for (const [id, options] of interaction.originalOptions) regionOptions[id] = { ...options, grid };
    interaction.moved = JSON.stringify(grid) !== JSON.stringify(originalGrid);
    schedulePointerRender(); return;
  }
  if (interaction.mode === "resize") {
    const rect = snapped(resizedRect(interaction.original, interaction.handle.name, end.x - interaction.start.x, end.y - interaction.start.y),'resize',{handle:interaction.handle.name,original:interaction.original});
    const resized = { ...interaction.original, ...rect };
    if (interaction.handle.draft) {
      moveDraft = resized;
      if (moveDraft.groupId) {
        const index = shapes.findIndex(shape => shape.groupId === moveDraft.groupId);
        if (index >= 0) shapes[index] = { ...shapes[index], ...rect };
      }
    } else shapes[interaction.handle.index] = resized;
    interaction.moved = ["x", "y", "width", "height"].some(key => Math.abs(rect[key] - interaction.original[key]) > 0.01);
    schedulePointerRender();
    return;
  }

  if (interaction.mode === "move") {
    let movement = constrainedTranslation(
      interaction.bounds,
      end.x - interaction.start.x,
      end.y - interaction.start.y
    );
    const proposed={...interaction.bounds,x:interaction.bounds.x+movement.dx,y:interaction.bounds.y+movement.dy};
    const result=snapped(proposed,'move');movement={dx:result.x-interaction.bounds.x,dy:result.y-interaction.bounds.y};
    interaction.originals.forEach((shape, index) => {
      shapes[index] = {
        ...shape,
        x: shape.x + movement.dx,
        y: shape.y + movement.dy
      };
    });
    interaction.moved = Math.abs(movement.dx) >= 1 || Math.abs(movement.dy) >= 1;
    schedulePointerRender();
    return;
  }

  const handle=(end.y<interaction.start.y?'n':'s')+(end.x<interaction.start.x?'w':'e');
  const rect = snapped(drawingRect(interaction.start, end),'draw',{handle});
  if (interaction.mode === "redraw") {
    const target = shapes[redrawTarget?.index];
    interaction.preview = target ? {
      type: "region", ...rect, groupId: target.groupId,
      moveRole: target.moveRole, treatment: target.treatment || "outline"
    } : null;
  } else if (currentTool === "crop") {
    cropRect = rect;
    interaction.preview = null;
  } else {
    interaction.preview = {
      type: "region",
      ...rect,
      screenshotId: activeScreenshotId,
      action: ["remove", "add", "replace", "behavior", "keep",'navigate'].includes(currentTool) ? currentTool : undefined,
      groupId: `region-${nextGroupId}`,
      treatment: currentTool !== "rectangle" ? "outline" : currentTreatment,
      moveRole: interaction.mode === "draw-move-destination" ? "destination" :
        interaction.mode === "draw-move-source" ? "source" : undefined
    };
  }
  schedulePointerRender();
}

function onPointerUp(event) {
  if (!interaction || interaction.pointerId !== event.pointerId) return;
  if (interaction.mode === 'measure') { interaction = null; measurementTool.pointerUp(pointFromEvent(event)); return; }

  if (interaction.mode === 'grid-divider') {
    onPointerMove(event); const { moved } = interaction; interaction = null;
    if (moved) pushHistory(); renderUi(); return;
  }

  if (interaction.mode === "resize") {
    onPointerMove(event);
    const { moved, handle, original } = interaction;
    interaction = null;
    if (moved) {
      if (handle.draft) {
        if (["exact", "half"].includes(moveOptions.sizing)) moveOptions.sizing = "default";
      } else if (original.moveRole && ["exact", "half"].includes(regionOptions[original.groupId]?.sizing)) {
        for (const id of linkedGroups(original.groupId)) regionOptions[id].sizing = "default";
      }
      pushHistory();
    }
    renderUi();
    return;
  }

  if (interaction.mode === "move") {
    // A fast release can arrive after a coalesced or missing pointermove.
    // Use the release coordinates without snapping a stationary click.
    const end = pointFromEvent(event);
    if (end.x !== interaction.start.x || end.y !== interaction.start.y) {
      onPointerMove(event);
    } else interaction.moved = false;
    const moved = interaction.moved;
    if (!moved) interaction.originals.forEach((shape, index) => { shapes[index] = shape; });
    interaction = null;
    elements.canvas.dataset.dragging = "false";
    if (moved) pushHistory();
    renderUi();
    return;
  }

  const end=pointFromEvent(event),handle=(end.y<interaction.start.y?'n':'s')+(end.x<interaction.start.x?'w':'e');
  const rect = snapped(drawingRect(interaction.start, end),'draw',{handle});
  if (interaction.mode === "redraw") {
    const target = shapes[redrawTarget?.index];
    if (target && isUsefulRect(rect)) {
      shapes[redrawTarget.index] = { ...target, ...rect };
      pushHistory();
      selectedShapeIndices = new Set([redrawTarget.index]);
      showToast(`${redrawTarget.role === "source" ? "Source" : "Destination"} box redrawn.`);
    }
    redrawTarget = null;
    currentTool = "select";
    interaction = null;
    elements.canvas.dataset.tool = currentTool;
    elements.canvas.dataset.dragging = "false";
    renderUi();
    return;
  }

  if (currentTool === "move") {
    if (!isUsefulRect(rect)) {
      interaction = null;
      elements.canvas.dataset.dragging = "false";
      renderCanvas();
      return;
    }
    if (moveStep === "source") {
      moveDraft = { ...rect, screenshotId: activeScreenshotId };
      moveStep = "destination";
      pushHistory();
      if (innerWidth < 570) showToast("Draw the destination.");
    } else {
      commitMoveDestination(rect);
      pushHistory();
    }
    interaction = null;
    elements.canvas.dataset.dragging = "false";
    renderUi();
    return;
  }

  if (currentTool === "crop") {
    cropRect = isUsefulRect(rect) ? rect : null;
    elements.cropActions.hidden = !cropRect;
  } else if (isUsefulRect(rect)) {
    const groupId = `region-${nextGroupId}`;
    nextGroupId += 1;
    shapes.push({
      type: "region",
      ...rect,
      screenshotId: activeScreenshotId,
      action: ["remove", "add", "replace", "behavior", "keep",'navigate'].includes(currentTool) ? currentTool : undefined,
      groupId,
      treatment: currentTool !== "rectangle" ? "outline" : currentTreatment
    });
    comments[groupId] = "";
    const repeating = !!repeatDraft;
    recordIntent(groupId);
    selectedShapeIndices = new Set([shapes.length - 1]);
    if (!["remove", "keep", "behavior"].includes(currentTool) && !repeating) pendingFocusGroupId = groupId;
    pushHistory();
  }

  interaction = null;
  elements.canvas.dataset.dragging = "false";
  renderUi();
}

function cancelCrop() {
  cropRect = null;
  interaction = null;
  elements.canvas.dataset.dragging = "false";
  elements.cropActions.hidden = true;
  renderCanvas();
}

function pruneUnusedComments() {
  const used = new Set(orderedGroupIds());
  Object.keys(comments).forEach((groupId) => {
    if (!used.has(groupId)) delete comments[groupId];
  });
  for (const id of Object.keys(regionOptions)) if (!used.has(id)) delete regionOptions[id];
}

function deleteSelectedAnnotations() {
  if(renderingScreenshot)return;
  if (currentTool === 'measure') { interaction = null; measurementTool.clear(); return; }
  if (!selectedShapeIndices.size) return;
  const moveGroups = new Set([...selectedShapeIndices].filter((i) => shapes[i]?.moveRole).map((i) => shapes[i].groupId));
  shapes = shapes.filter((shape, index) => !selectedShapeIndices.has(index) && !moveGroups.has(shape.groupId));
  selectedShapeIndices = new Set();
  pruneUnusedComments();
  pushHistory();
  renderUi();
}

function clearAnnotations() {
  if(renderingScreenshot)return;
  if (currentTool === 'measure') { interaction = null; measurementTool.clear(); return; }
  if (!shapes.length) return;
  shapes = [];
  comments = {};
  regionOptions = {};
  repeatDraft = null;
  moveDraft = null;
  moveStep = "source";
  selectedShapeIndices = new Set();
  nextGroupId = 1;
  pushHistory();
  renderUi();
}

function groupSelectedBoxes() {
  if (elements.groupButton.disabled) return;
  const groupIds = selectedGroups();
  if (groupIds.length < 2) return;
  const primaryGroupId = groupIds[0];
  const combinedText = groupIds
    .map((groupId) => (comments[groupId] || "").trim())
    .filter((text, index, values) => text && values.indexOf(text) === index)
    .join("\n\n");

  selectedShapeIndices.forEach((index) => {
    if (shapes[index]) shapes[index].groupId = primaryGroupId;
  });
  comments[primaryGroupId] = combinedText;
  groupIds.slice(1).forEach((groupId) => delete comments[groupId]);
  pendingFocusGroupId = primaryGroupId;
  pushHistory();
  renderUi();
}

function rectIntersects(shape, crop) {
  return !(
    shape.x + shape.width < crop.x ||
    shape.x > crop.x + crop.width ||
    shape.y + shape.height < crop.y ||
    shape.y > crop.y + crop.height
  );
}

function adjustShapesForCrop(crop) {
  const removedGroups = new Set(shapes.filter((shape) => onActiveScreenshot(shape) && shape.moveRole && !rectIntersects(shape, crop)).map((shape) => shape.groupId));
  return shapes
    .filter((shape) => !removedGroups.has(shape.groupId) && (!onActiveScreenshot(shape) || rectIntersects(shape, crop)))
    .map((shape) => {
      if (!onActiveScreenshot(shape)) return shape;
      const x = Math.max(shape.x, crop.x);
      const y = Math.max(shape.y, crop.y);
      const right = Math.min(shape.x + shape.width, crop.x + crop.width);
      const bottom = Math.min(shape.y + shape.height, crop.y + crop.height);
      return {
        ...shape,
        x: x - crop.x,
        y: y - crop.y,
        width: Math.max(0, right - x),
        height: Math.max(0, bottom - y)
      };
    });
}

async function applyCrop() {
  if (!cropRect||renderingScreenshot||loadingScreenshot||workflowBusy||interaction) return;
  const crop = {
    x: Math.max(0, Math.round(cropRect.x)),
    y: Math.max(0, Math.round(cropRect.y)),
    width: Math.min(baseCanvas.width - Math.round(cropRect.x), Math.round(cropRect.width)),
    height: Math.min(baseCanvas.height - Math.round(cropRect.y), Math.round(cropRect.height))
  };

  const croppedCanvas = document.createElement("canvas");
  croppedCanvas.width = crop.width;
  croppedCanvas.height = crop.height;
  croppedCanvas
    .getContext("2d")
    .drawImage(baseCanvas, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);

  const newShapes=adjustShapesForCrop(crop),originalBase=currentBaseBlob;
  renderingScreenshot=true;elements.app.inert=true;
  try{
    await flushDraft(true);
    const blob=await canvasToBlob(croppedCanvas);await drawBlobToBase(blob);
    shapes=newShapes;pruneUnusedComments();selectedShapeIndices=new Set();currentBaseBlob=blob;
    Object.assign(activeScreenshot(),{baseBlob:blob,width:crop.width,height:crop.height});
    cropRect=null;elements.cropActions.hidden=true;currentTool='select';elements.canvas.dataset.tool=currentTool;pushHistory();
  }catch{await drawBlobToBase(originalBase);showToast('Could not apply this crop. Your original image and boxes are kept.');}
  finally{renderingScreenshot=false;elements.app.inert=false;renderUi();}
}

function setCaptureContext() {
  if (!screenshots.length) {
    elements.pageTitle.textContent = "No screenshot selected";
    elements.pageUrl.textContent = "";
    elements.pageUrl.href = "#";
    elements.captureTime.textContent = "";
    return;
  }
  const shot = activeScreenshot() || capture;
  elements.captureTime.textContent = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(shot.capturedAt));
  elements.pageTitle.textContent = shot.pageTitle || "Untitled screenshot";
  elements.pageTitle.title = shot.pageTitle || "";
  elements.pageUrl.textContent = shot.url || "";
  if (/^https?:\/\//i.test(shot.url)) elements.pageUrl.href = shot.url;
  else elements.pageUrl.removeAttribute("href");
}

async function openQueue() {
  await window.desktop.openLists();
}

function listOptions(selectedId) {
  return lists.map((list) => {
    const option = document.createElement("option");
    option.value = list.id;
    option.textContent = list.name;
    option.selected = list.id === selectedId;
    return option;
  });
}

async function refreshLists(selectedId = targetList?.id) {
  lists = await listSessions();
  if (!lists.length) {
    targetList = await getActiveSession();
    lists = [targetList];
  } else {
    targetList =
      lists.find((list) => list.id === selectedId) ||
      lists.find((list) => list.id === targetList?.id) ||
      (await getActiveSession());
  }
  elements.activeListSelect.replaceChildren(...listOptions(targetList.id));
  elements.addListSelect.replaceChildren(...listOptions(targetList.id));
}

async function chooseList(id) {
  targetList = await setActiveSession(id);
  await refreshLists(id);
  await window.desktop.notesChanged();
  scheduleDraftSave();
}

async function closeCurrentTab() { allowClose = true; await window.desktop.closeWindow(); }

function regionComments() {
  return orderedGroupIds().map((groupId, index) => {
    const groupShapes = shapes.filter((shape) => shape.groupId === groupId);
    const source = groupShapes.find((shape) => shape.moveRole === "source");
    const destination = groupShapes.find((shape) => shape.moveRole === "destination");
    const move = source && destination
      ? { source: structuredClone(source), destination: structuredClone(destination) }
      : null;
    return {
      number: index + 1,
      groupId,
      text: (comments[groupId] || "").trim(),
      boxCount: groupShapes.length,
      type: move ? "move" : groupShapes[0]?.action || "region",
      options: {...structuredClone(regionOptions[groupId] || {}),...(groupShapes[0]?.action==='navigate'&&screenshots.some(shot=>shot.id===regionOptions[groupId]?.destinationScreenshotId)?{destinationLabel:screenshotLabel(regionOptions[groupId].destinationScreenshotId)}:{})},
      move
    };
  });
}

function missingInput(region) {
  const { type, options, text, groupId } = region;
  if (type === "navigate") {
    const id = options.destinationScreenshotId;
    return !screenshots.some(shot => shot.id === id) || shapes.some(shape => shape.groupId === groupId && shape.screenshotId === id);
  }
  if (type === "behavior") return !!options.behavior && options.behavior !== "toggle" && !options.condition?.trim();
  return !text && (type === "add" || type === "replace" || (type === "region" && !normalizeGrid(options.grid)));
}

const finder = document.querySelector("#boxFinder");
const query = document.querySelector("#boxQuery");
const onlyIncomplete = document.querySelector("#onlyIncomplete");
const results = document.querySelector("#boxResults");
let finderRows = [];

function renderMatches() {
  const term = query.value.trim().toLowerCase();
  const number = /^#?\d+$/.test(term) ? Number(term.replace("#", "")) : null;
  const matches = finderRows.filter(row => (!onlyIncomplete.checked || row.missing) &&
    (number === null ? row.search.includes(term) : row.region.number === number));
  document.querySelector("#finderCount").textContent = matches.length + " of " + finderRows.length + (finderRows.length === 1 ? " box" : " boxes");
  results.replaceChildren(...matches.map(({ region, shot, missing, description, label }) => {
    const button = document.createElement("button");
    const index = document.createElement("strong");
    index.textContent = "#" + region.number;
    const instruction = document.createElement("span");
    instruction.textContent = description;
    const detail = document.createElement("small");
    detail.textContent = (missing ? "Needs input · " : "") + label;
    detail.classList.toggle("missing", missing);
    button.title = description + " · " + detail.textContent;
    button.append(index, instruction, detail);
    button.onclick = async () => {
      finder.close();
      await focusLinkedTarget(region.groupId, shot);
      const card = revealCard(region.groupId);
      card?.scrollIntoView({ block: "nearest" });
      const field = region.type === "navigate" ? ".flow-target select" :
        region.type === "behavior" && missing ? ".intent-controls input" : "textarea";
      (card?.querySelector(field) || card?.querySelector("textarea"))?.focus({ preventScroll: true });
    };
    return button;
  }));
  if (!matches.length) results.textContent = !finderRows.length ? "Draw a box to start." :
    onlyIncomplete.checked && !term ? "All boxes have the required details." : "No matching boxes.";
  results.scrollTop = 0;
}

function openFinder() {
  if (!draftReady || savedNote || workflowBusy || loadingScreenshot || restoringHistory || renderingScreenshot ||
      interaction || document.querySelector("dialog[open]")) return;
  if (moveDraft || repeatDraft || cropRect || redrawTarget || currentTool === "measure") {
    showToast("Finish the current tool or press Escape before finding a box.");
    return;
  }
  finderRows = regionComments().map(region => {
    const ids = [...new Set(shapes.filter(shape => shape.groupId === region.groupId).map(shape => shape.screenshotId))];
    const label = ids.map(screenshotLabel).join(" · ");
    const description = intentInstruction(region) || "Add a description";
    return { region, shot: ids.includes(activeScreenshotId) ? activeScreenshotId : ids[0],
      missing: missingInput(region), description, label, search: [description, region.type, label].join(" ").toLowerCase() };
  });
  query.value = "";
  onlyIncomplete.checked = false;
  renderMatches();
  finder.showModal();
  query.focus();
}

document.querySelector("#findBox").onclick = openFinder;
document.querySelector("#closeFinder").onclick = () => finder.close();
query.oninput = onlyIncomplete.onchange = renderMatches;
finder.addEventListener("keydown", event => {
  if (event.target === query && event.key === "Enter") {
    event.preventDefault();
    results.querySelector("button")?.click();
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const row = event.target.closest("#boxResults button");
    if (event.key === "ArrowDown") (row ? row.nextElementSibling : results.querySelector("button"))?.focus();
    else (row?.previousElementSibling || query).focus();
  }
});

function validateAnnotation() {
  if(renderingScreenshot)return null;
  if (currentTool === 'measure') { showToast('Return to annotations before saving. Measurements stay out of exports.'); return null; }
  if (loadingScreenshot || workflowBusy) return null;
  if (!screenshots.length) { showToast("Add a screenshot first."); return null; }
  if (repeatDraft) { showToast("Place the additional target or cancel Apply elsewhere."); return null; }
  if (moveDraft) {
    showToast("Place the Move destination first, or press Escape to cancel the source.");
    return null;
  }
  const regions = regionComments();
  const incompleteFlow = regions.find(region => region.type === "navigate" && missingInput(region));
  if(incompleteFlow){showToast(`Choose a different destination screenshot for screen flow ${incompleteFlow.number}.`);revealCard(incompleteFlow.groupId)?.querySelector('.flow-target select')?.focus();return null;}
  const wholeImageComment = generalComment.trim();
  if (!wholeImageComment && !regions.length) {
    workspace.showPanel();
    elements.generalComment.setAttribute("aria-invalid", "true");
    elements.generalComment.focus();
    showToast("Add a comment or draw a box first.");
    return null;
  }

  const firstEmpty = regions.find(missingInput);
  if (firstEmpty) {
    const field = revealCard(firstEmpty.groupId)?.querySelector(firstEmpty.type === "behavior" ? ".intent-controls input" : "textarea");
    field?.setAttribute("aria-invalid", "true");
    field?.focus();
    showToast(`Add ${firstEmpty.type === "behavior" ? "a condition" : "a description"} for box ${firstEmpty.number}.`);
    return null;
  }
  return { regions, wholeImageComment };
}

function setWorkflowBusy(busy, label = "Working…") {
  workflowBusy = busy;
  elements.app.inert = busy || !!savedNote;
  elements.nextActionOverlay.inert = busy;
  elements.addToListButton.disabled = busy;
  elements.completeButton.disabled = busy;
  elements.completeSavedListButton.disabled = busy;
  if (busy) elements.completeButton.textContent = label;
  else elements.completeButton.textContent = "Complete";
}

async function saveAnnotationToList(list) {
  if (savedNote) return savedNote;
  const validated = validateAnnotation();
  if (!validated) return null;
  const { regions, wholeImageComment } = validated;
  setWorkflowBusy(true, "Adding…");
  try {
    cancelCrop();
    const images = [];
    const numbers = annotationNumbers();
    for (const shot of screenshots) {
      const result = await exportScreenshot(shot,numbers);
      shot.width=result.width;
      shot.height=result.height;
      images.push({ ...shot, croppedBaseBlob:shot.baseBlob, annotatedBlob:result.annotatedBlob });
    }
    const annotatedBlob = images[0].annotatedBlob;
    const combinedComment = combinedInstruction(wholeImageComment, regions);
    const reviewExport=await getReviewExport(captureId,reviewItems()),review=structuredClone(reviewExport.decisions),evidenceIds=new Map();
    const frozenEvidence=(reviewExport.evidence||[]).map(shot=>{const id=`review-snapshot-${crypto.randomUUID()}`;evidenceIds.set(shot.id,id);return{...shot,id,sourceScreenshotId:shot.id};});
    if(review)for(const decision of Object.values(review))for(const key of ['originalScreenshotId','updatedScreenshotId'])if(evidenceIds.has(decision[key]))decision[key]=evidenceIds.get(decision[key]);
    const reviewEvidence=[...new Map([...(capture.importedReviewEvidence||[]),...frozenEvidence].map(shot=>[shot.id,shot])).values()];
    savedNote = await saveNote({
      sessionId: list.id,
      comment: combinedComment,
      generalComment: wholeImageComment || null,
      comments: regions,
      url: images[0].url,
      pageTitle: images[0].pageTitle,
      capturedAt: images[0].capturedAt,
      viewport: images[0].viewport,
      scroll: images[0].scroll,
      devicePixelRatio: images[0].devicePixelRatio,
      referenceDisplay: images[0].referenceDisplay || null,
      originalBlob: images[0].originalBlob,
      croppedBaseBlob: images[0].croppedBaseBlob,
      annotatedBlob,
      screenshots: images,
      annotations: structuredClone(shapes),review,reviewEvidence,
      importedReviews:capture.importedReviews||null
    });
    try{await clearEditorDraft();}catch{draftStopped=true;draftStatus('Annotation saved; recovery cleanup failed',true);}

    savedList = list;
    // A failed notification or capture cleanup cannot undo a committed save.
    const cleanup = await Promise.allSettled([...attachedCaptureIds].map(id => deleteCapture(id)));
    if (cleanup.some(result => result.status === 'rejected')) showToast("Saved. Temporary screenshot cleanup failed.");
    await window.desktop.notesChanged().catch(() => {});
    return savedNote;
  } catch (saveError) {
    renderCanvas();
    showToast(saveError.message || "Could not add this annotation.");
    return null;
  } finally {
    setWorkflowBusy(false);
  }
}

async function completeList(list) {
  setWorkflowBusy(true, "Building…");
  const originalLabel = elements.completeSavedListButton.textContent;
  elements.completeSavedListButton.textContent = "Building package…";
  try {
    const notesForList = await listNotes(list.id);
    await exportList(list, notesForList, text => window.desktop.copyText(text));
    await window.desktop.notesChanged().catch(() => {});
    await closeCurrentTab();
  } catch (completionError) {
    showSavedActions(completionError.message || "Could not complete this list.");
  } finally {
    setWorkflowBusy(false);
    elements.completeSavedListButton.textContent = originalLabel;
  }
}

function openAddDialog() {
  if (!validateAnnotation()) return;
  elements.addListSelect.replaceChildren(...listOptions(targetList.id));
  elements.addDialog.showModal();
}

async function addFromDialog(event) {
  event.preventDefault();
  if (workflowBusy || elements.addForm.dataset.pending) return;
  elements.addForm.dataset.pending = "true";
  try { await chooseList(elements.addListSelect.value); }
  catch (error) { elements.addDialog.close(); showToast(error.message); await refreshLists(); return; }
  finally { delete elements.addForm.dataset.pending; }
  const note = await saveAnnotationToList(targetList);
  if (!note) return;
  elements.addDialog.close();
  showSavedActions();
}

function showSavedActions(message = "What do you want to do next?") {
  elements.savedListName.textContent = savedList.name;
  elements.nextActionOverlay.querySelector("p").textContent = message;
  elements.nextActionOverlay.hidden = false;
  requestAnimationFrame(() => elements.completeSavedListButton.focus());
}

async function completeCurrent() {
  if (workflowBusy || savedNote || interaction || restoringHistory || document.querySelector('dialog[open]')) return;
  const note = await saveAnnotationToList(targetList);
  if (note) await completeList(savedList);
}

async function completeSaved() {
  if (savedList && !workflowBusy) await completeList(savedList);
}

async function closeWithSameList() {
  if (savedList) await chooseList(savedList.id);
  await closeCurrentTab();
}

function openNewListDialog() {
  elements.newListName.value = "";
  elements.newListDialog.showModal();
  elements.newListName.focus();
}

async function createListAndClose(event) {
  event.preventDefault();
  const name = elements.newListName.value.trim();
  if (!name) {
    elements.newListName.focus();
    return;
  }
  await createSession(name);
  await window.desktop.notesChanged();
  await closeCurrentTab();
}

const discardDialog = document.querySelector('#discardDialog');
function askDiscard() {
  if (renderingScreenshot || workflowBusy || loadingScreenshot || savedNote || interaction || restoringHistory) return;
  if (!shapes.length && !moveDraft && !cropRect && !generalComment.trim() && screenshots.length === 1 &&
      currentBaseBlob === capture.originalBlob && historyIndex === 0 && !capture.importedFrom) {
    void discardCapture();
    return;
  }
  const count = renderedCards.size;
  document.querySelector('#discardDetails').textContent =
    screenshots.length + (screenshots.length === 1 ? ' screenshot' : ' screenshots') + ' · ' +
    count + (count === 1 ? ' note' : ' notes') + '. Saved items and source files stay intact.';
  discardDialog.showModal();
}

async function discardCapture() {
  if (workflowBusy || savedNote) return;
  discardDialog.close();
  setWorkflowBusy(true,'Discarding…');
  try {
    await clearEditorDraft();
    await Promise.all([...attachedCaptureIds].map(id => deleteCapture(id)));
    await closeCurrentTab();
  } catch {
    draftStopped = false;
    setWorkflowBusy(false);
    scheduleDraftSave();
    showToast('Could not discard. Your draft is still open.');
  }
}

document.querySelector('#confirmDiscard').addEventListener('click', discardCapture);

function showError(message) {
  elements.app.hidden = true;
  elements.errorMessage.textContent = message;
  elements.errorState.hidden = false;
}

async function initialize() {
  if (error) {
    showError(error);
    return;
  }
  if (!captureId) {
    showError("This annotation tab does not contain a screenshot capture.");
    return;
  }

  try {
    let draft=null;
    try{draft=await getEditorDraft(captureId);}catch{
      showError('Your saved draft could not be read. It has not been replaced. Retry recovery to continue safely.');
      document.querySelector('#errorState h1').textContent='Draft recovery unavailable';document.querySelector('#errorState .error-hint').hidden=true;document.querySelector('#retryDraftButton').hidden=false;return;
    }
    capture = await getCapture(captureId) || draft?.capture;
    if (!capture) {
      showError("This screenshot is no longer available. It may already have been saved or discarded.");
      return;
    }
    editorTabId = await window.desktop.currentWindowId();
    attachedCaptureIds.add(capture.id);
    await refreshLists(draft?.targetListId||capture.sessionId);
    await chooseList(targetList.id);

    if(draft?.state){
      generalComment=String(draft.generalComment||'');canvasView.restore(draft.views);
      await restoreState(draft.state);cropRect=draft.cropRect||null;elements.cropActions.hidden=!cropRect;
      for(const shot of screenshots)attachedCaptureIds.add(shot.id);
    }else{
      screenshots=capture.initialScreenshots?.length?capture.initialScreenshots.map(shot=>({...shot,baseBlob:shot.baseBlob||shot.originalBlob})):[{...capture,baseBlob:capture.originalBlob}];
      const initial=screenshots.find(shot=>shot.id===capture.initialActiveScreenshotId)||screenshots[0];
      currentBaseBlob=initial.baseBlob;await drawBlobToBase(currentBaseBlob);activeScreenshotId=initial.id;
      initial.width=baseCanvas.width;initial.height=baseCanvas.height;seedElementSelection(initial);setCaptureContext();
    }
    history=[snapshotState()];historyIndex=0;
    elements.canvasLoading.hidden = true;
    elements.canvas.hidden = false;
    elements.canvas.dataset.tool = currentTool;
    elements.canvas.hidden=!screenshots.length;draftReady=true;renderUi();
    elements.generalComment.focus();
    announceActiveEditor();
  } catch (initializeError) {
    showError(initializeError.message || "The screenshot could not be loaded.");
  }
}

document.querySelectorAll("button[data-tool]").forEach((button) => {
  button.addEventListener("click", () => selectTool(button.dataset.tool));
});
document.querySelectorAll("[data-treatment]").forEach((button) => {
  button.addEventListener("click", () => applyTreatment(button.dataset.treatment));
});

const canvasViewFrame = document.querySelector('#canvasFrame');
canvasViewFrame.addEventListener("pointerdown", onPointerDown);
canvasViewFrame.addEventListener("pointermove", onPointerMove);
canvasViewFrame.addEventListener("pointerup", event=>{onPointerUp(event);snapGuides=[];renderCanvas();});
canvasViewFrame.addEventListener("pointercancel", () => {
  snapGuides=[];
  if (interaction?.mode === 'measure') measurementTool.cancel();
  if (interaction?.mode === 'grid-divider') {
    for (const [id, options] of interaction.originalOptions) regionOptions[id] = options;
  }
  if (interaction?.mode === "resize") {
    const { handle, original } = interaction;
    if (handle.draft) {
      moveDraft = original;
      const index = shapes.findIndex(shape => shape.groupId === original.groupId);
      if (index >= 0) shapes[index] = structuredClone(original);
    } else shapes[handle.index] = original;
  }
  if (interaction?.mode === "move") {
    interaction.originals.forEach((shape, index) => {
      shapes[index] = shape;
    });
  }
  interaction = null;
  elements.canvas.dataset.dragging = "false";
  elements.canvas.style.cursor = "";
  renderUi();
});
elements.undoButton.addEventListener("click", undo);
elements.redoButton.addEventListener("click", redo);
elements.deleteSelectedButton.addEventListener("click", deleteSelectedAnnotations);
elements.clearButton.addEventListener("click", clearAnnotations);
elements.groupButton.addEventListener("click", groupSelectedBoxes);
elements.applyCropButton.addEventListener("click", applyCrop);
elements.cancelCropButton.addEventListener("click", cancelCrop);
elements.exactSizeButton.addEventListener("click", () => createExactSizeDestination("exact"));
document.querySelector("#halfHeightButton").addEventListener("click", () => createExactSizeDestination("half"));
document.querySelector("#cancelRepeatButton").addEventListener("click", () => selectTool("select"));
for (const [id, key] of [["moveSizing", "sizing"], ["movePlacement", "placement"]]) {
  document.querySelector("#" + id).addEventListener("change", (event) => {
    moveOptions[key] = event.target.value;
    if (repeatDraft) repeatDraft.options[key] = event.target.value;
    syncToolbar();
  });
}
elements.addScreenshotButton.addEventListener("click", () => elements.screenshotFiles.click());
elements.screenshotFiles.addEventListener("change", () => addScreenshots([...elements.screenshotFiles.files]));
elements.screenshotStrip.addEventListener("click", (event) => {
  if (!event.target.closest("button, input")) elements.screenshotStrip.focus();
});

function onScreenshotDragOver(event) {
  if (!screenshotDrag || screenshotReorderBusy()) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  screenshotDrag.clientX = event.clientX;
  updateScreenshotDrop(event.clientX);
}
elements.screenshotTabs.addEventListener('dragenter', onScreenshotDragOver);
elements.screenshotTabs.addEventListener('dragover', onScreenshotDragOver);
elements.screenshotTabs.addEventListener('drop', event => {
  if (!screenshotDrag) return;
  event.preventDefault();
  const { id } = screenshotDrag;
  updateScreenshotDrop(event.clientX);
  const { insertionIndex } = screenshotDrag;
  const matches = event.dataTransfer.getData('application/x-annotator-screenshot') === id;
  finishScreenshotDrag();
  if (matches) reorderScreenshot(id, insertionIndex);
});
document.addEventListener('dragover', event => {
  if (!screenshotDrag || elements.screenshotTabs.contains(event.target)) return;
  const bounds = elements.screenshotTabs.getBoundingClientRect();
  if (event.clientY >= bounds.top && event.clientY <= bounds.bottom &&
      event.clientX >= bounds.left-12 && event.clientX <= bounds.right+12) {
    onScreenshotDragOver(event);
    return;
  }
  screenshotDrag.clientX = NaN;
  clearScreenshotDropMarker();
});
elements.screenshotStrip.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const target = event.target.closest('.screenshot-tab-wrap');
  screenshotMenuTargetId = target?.dataset.screenshotId || null;
  const shot = screenshots.find(shot => shot.id === screenshotMenuTargetId);
  const bounds = (target || elements.screenshotStrip).getBoundingClientRect();
  const menu = elements.screenshotPasteMenu;
  elements.copyScreenshotButton.hidden = !shot;
  elements.copyAnnotatedButton.hidden=!shot;
  elements.renameScreenshotButton.hidden=!shot;
  elements.copyScreenshotButton.disabled = loadingScreenshot || workflowBusy || restoringHistory || !!interaction;
  elements.copyAnnotatedButton.disabled=elements.copyScreenshotButton.disabled;
  elements.renameScreenshotButton.disabled=elements.copyScreenshotButton.disabled||!!savedNote;
  menu.hidden = false;
  const size = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(event.clientX || bounds.left + 12, window.innerWidth - size.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(event.clientY || bounds.bottom, window.innerHeight - size.height - 8))}px`;
  (shot && !elements.copyScreenshotButton.disabled ? elements.copyScreenshotButton : elements.pasteScreenshotButton).focus();
});
elements.copyScreenshotButton.addEventListener('click', copyScreenshotFromMenu);
elements.copyAnnotatedButton.addEventListener('click',copyAnnotatedFromMenu);
elements.renameScreenshotButton.addEventListener('click',()=>{const shot=screenshots.find(shot=>shot.id===screenshotMenuTargetId);closeScreenshotMenu();if(shot)screenshotNameDialog.open({id:shot.id,number:screenshots.indexOf(shot)+1,name:shot.name||'',pageTitle:shot.pageTitle});});
document.querySelector('#openMockupButton').addEventListener('click',()=>openDesign('mockup'));
document.querySelector('#openReviewButton').addEventListener('click',()=>openDesign('review'));
elements.pasteScreenshotButton.addEventListener("click", pasteScreenshotFromClipboard);
document.addEventListener("pointerdown", (event) => {
  if(!event.target.closest('.quick-instructions'))for(const quick of document.querySelectorAll('.quick-instructions[open]'))quick.open=false;
  if (!event.target.closest("#moreTools")) document.querySelector("#moreTools").open = false;
  if(!event.target.closest('#alignmentHost'))alignmentControls.element.open=false;
  if (!elements.screenshotPasteMenu.contains(event.target)) closeScreenshotMenu();
});
document.addEventListener("keydown", (event) => {
  if(renderingScreenshot||workflowBusy||loadingScreenshot||restoringHistory){event.preventDefault();event.stopImmediatePropagation();return;}
  if (elements.screenshotPasteMenu.hidden) return;
  if (event.key === "Escape") {
    closeScreenshotMenu(true);
    event.preventDefault();
    event.stopImmediatePropagation();
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    const items = [...elements.screenshotPasteMenu.querySelectorAll('button')].filter(item => !item.hidden && !item.disabled);
    const current = items.indexOf(document.activeElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[index]?.focus();
    event.preventDefault();
    event.stopImmediatePropagation();
  }
});
window.addEventListener("focus", announceActiveEditor);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flushDraft();
  else announceActiveEditor();
});
window.desktop.onAppendCapture(async ({ requestId, captureId: incomingId }) => {
  let accepted = false;
  try { accepted = await appendStoredCapture(incomingId); } catch {}
  await window.desktop.appendCaptureResult(requestId, accepted);
});
document.addEventListener("paste", (event) => {
  if (document.querySelector("dialog[open]")) return;
  const images = [...(event.clipboardData?.items || [])]
    .filter((item) => item.type.startsWith("image/"))
    .map((item) => item.getAsFile()).filter(Boolean);
  if (!images.length) return;
  event.preventDefault();
  addScreenshots(images);
});
window.addEventListener("pagehide", () => { void flushDraft();imageSource.clear();thumbnailUrls.forEach((url) => URL.revokeObjectURL(url)); });
document.querySelector('#draftStatus').addEventListener('click',()=>{
  if(savedNote)clearEditorDraft().then(()=>draftStatus('Annotation saved')).catch(()=>draftStatus('Recovery cleanup failed — retry',true));
  else flushDraft();
});
document.querySelector('#retryDraftButton').addEventListener('click',()=>location.reload());
document.querySelector('#canvasStage').addEventListener('scroll',scheduleDraftSave);
elements.addToListButton.addEventListener("click", openAddDialog);
elements.completeButton.addEventListener("click", completeCurrent);
elements.discardButton.addEventListener("click", askDiscard);
elements.activeListSelect.addEventListener("change", event => {
  chooseList(event.target.value).catch(error => { showToast(error.message); return refreshLists(); });
});
elements.manageListsButton.addEventListener("click", openQueue);
elements.addForm.addEventListener("submit", addFromDialog);
elements.cancelAddButton.addEventListener("click", () => elements.addDialog.close());
elements.completeSavedListButton.addEventListener("click", completeSaved);
elements.sameListAndCloseButton.addEventListener("click", closeWithSameList);
elements.newListAndCloseButton.addEventListener("click", openNewListDialog);
elements.closeAfterSaveButton.addEventListener("click", closeCurrentTab);
elements.newListForm.addEventListener("submit", createListAndClose);
elements.cancelNewListButton.addEventListener("click", () => elements.newListDialog.close());
elements.errorQueueButton.addEventListener("click", openQueue);
elements.generalComment.addEventListener("input", () => {
  scheduleDraftSave();
  generalComment = elements.generalComment.value;
  elements.generalCommentCount.textContent = String(generalComment.length);
  elements.generalComment.parentElement.classList.toggle("near-limit", generalComment.length >= 1800);
  elements.generalComment.removeAttribute("aria-invalid");
});
elements.generalComment.addEventListener("keydown", (event) => {
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey
  ) {
    event.preventDefault();
    elements.generalComment.blur();
  }
});

document.addEventListener("keydown", (event) => {
  if (workflowBusy || savedNote || event.defaultPrevented || document.querySelector('dialog[open]')) return;
  const modifier = event.ctrlKey || event.metaKey;
  const editingText = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (modifier && event.key.toLowerCase() === "f") {
    event.preventDefault();
    openFinder();
    return;
  }
  if (modifier && event.key.toLowerCase() === "z" && !editingText) {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  }
  if (modifier && event.shiftKey && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    if (!event.repeat) void sendContext('image');
    return;
  }
  if (modifier && event.key === "Enter" && !editingText) {
    event.preventDefault();
    completeCurrent();
  }
  if (event.key === 'Escape' && currentTool === 'measure') {
    if (interaction?.mode === 'measure') { interaction = null; measurementTool.cancel(); }
    else selectTool(measurementPreviousTool);
    return;
  }
  if (event.key === 'Escape' && interaction?.mode === 'grid-divider') {
    for (const [id, options] of interaction.originalOptions) regionOptions[id] = options;
    interaction = null; renderUi(); return;
  }
  if (event.key === "Escape" && repeatDraft) { selectTool("select"); return; }
  if (event.key === "Escape" && cropRect) {
    cancelCrop();
  } else if (event.key === "Escape" && currentTool === "move" && moveDraft) {
    const converted = !!moveDraft.groupId;
    moveDraft = null;
    moveStep = "source";
    interaction = null;
    pushHistory();
    renderUi();
    showToast(converted ? "Move cancelled. Your original box is kept." : "Move source cleared.");
  } else if (event.key === "Escape" && currentTool === "redraw") {
    redrawTarget = null;
    currentTool = "select";
    interaction = null;
    renderUi();
  } else if (event.key === "Escape" && selectedShapeIndices.size) {
    selectedShapeIndices = new Set();
    renderUi();
  }
  if (
    !editingText &&
    selectedShapeIndices.size &&
    (event.key === "Delete" || event.key === "Backspace")
  ) {
    event.preventDefault();
    deleteSelectedAnnotations();
  }
});

iconButton(alignmentControls.element.querySelector('summary'), 'align', 'Alignment and snapping', 'Align and snap');
elements.canvas.hidden = true;
initialize();

async function exportImage(mode) {
  if (renderingScreenshot || loadingScreenshot || workflowBusy || restoringHistory || interaction) { showToast('Finish the current operation first.'); return; }
  try {
    const bytes = await (await annotatedScreenshotBlob(activeScreenshot())).arrayBuffer();
    if (mode === 'copy') { await window.desktop.copyImage(bytes); showToast('Annotated image copied.'); }
    else { const savedPath = await window.desktop.saveImage(bytes); if (savedPath) showToast('Image saved.'); }
  } catch (error) { showToast(error.message); }
}
document.querySelector('#copyImageButton').addEventListener('click', () => exportImage('copy'));
document.querySelector('#saveImageButton').addEventListener('click', () => exportImage('save'));
document.querySelector('#captureAnotherButton').addEventListener('click', () => window.desktop.captureHome(true));

import { registerReplacementEditor } from './replace-current.js';
registerReplacementEditor({ captureId,
  prepare: async () => {
    if (!draftReady || workflowBusy || renderingScreenshot || loadingScreenshot || restoringHistory || interaction || document.querySelector('dialog[open]')) throw new Error('Finish the current editor operation before replacing reviews.');
    draftStopped = true; clearTimeout(draftTimer); elements.app.inert = true;
    await draftWriteChain;
  },
  resume: () => { draftStopped = false; elements.app.inert = false; scheduleDraftSave(); }
});
