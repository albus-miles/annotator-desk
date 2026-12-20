import {
  createId,
  getActiveSession,
  getSession,
  getSetting,
  countNotes,
  saveCapture,
  setSetting
} from "./db.js";
import { startSectionalCapture, cancelSectionalCapture } from './sectional-capture.js';
import { captureReferenceView } from './reference-capture.js';
import { captureSelectedElement } from './element-capture.js';

const capturingWindows = new Set();
async function withCaptureWindow(tab, operation) {
  if (!tab?.windowId) throw new Error('No active browser window is available.');
  if (capturingWindows.has(tab.windowId)) throw new Error('A capture is already running in this window. Wait for it to finish.');
  capturingWindows.add(tab.windowId);
  try { return await operation(); } finally { capturingWindows.delete(tab.windowId); }
}

function dataUrlToBlob(dataUrl) {
  const [header, encoded] = dataUrl.split(",");
  const mimeType = header.match(/data:([^;]+)/)?.[1] || "image/png";
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

async function updateBadge() {
  const activeSessionId = await getSetting("activeSessionId");
  const session = activeSessionId ? await getSession(activeSessionId) : null;
  if (!session) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const count = await countNotes(session.id);
  await chrome.action.setBadgeBackgroundColor({ color: "#b33b19" });
  await chrome.action.setBadgeText({ text: count ? String(Math.min(count, 99)) : "" });
}

async function collectPageMetadata(tab) {
  const fallback = {
    url: tab.url || "",
    pageTitle: tab.title || "Untitled page",
    viewport: null,
    scroll: null,
    devicePixelRatio: null
  };

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        url: window.location.href,
        pageTitle: document.title || "Untitled page",
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight
        },
        scroll: {
          x: window.scrollX,
          y: window.scrollY
        },
        devicePixelRatio: window.devicePixelRatio
      })
    });
    return { ...fallback, ...result.result };
  } catch {
    return fallback;
  }
}

async function openCaptureError(message) {
  const url = new URL(chrome.runtime.getURL("pages/editor.html"));
  url.searchParams.set("error", message);
  await chrome.tabs.create({ url: url.toString() });
}

async function captureTab(tab, { forceNew = false, fullHdView = false, elementView = false } = {}) {
  if (!tab?.id || !tab.windowId) {
    throw new Error("No active browser tab is available.");
  }

  const payload = await withCaptureWindow(tab, async () => {
    if(elementView)return captureSelectedElement(tab);
    if (fullHdView) return captureReferenceView(tab);
    const [dataUrl, metadata] = await Promise.all([
      chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }), collectPageMetadata(tab)
    ]);
    return { dataUrl, metadata };
  });
  if(!payload)return;
  const {dataUrl,metadata}=payload;
  const session = await getActiveSession();
  const capture = {
    id: createId("capture"),
    sessionId: session.id,
    originalBlob: dataUrlToBlob(dataUrl),
    capturedAt: new Date().toISOString(),
    ...metadata
  };

  await saveCapture(capture);
  if (!forceNew) {
    const destination = await getSetting("activeCaptureEditor");
    if (destination && destination.tabId !== tab.id) {
      try {
        const result = await chrome.runtime.sendMessage({
          type: "append-capture",
          editorCaptureId: destination.captureId,
          editorTabId: destination.tabId,
          captureId: capture.id
        });
        if (result?.accepted) {
          const editorTab = await chrome.tabs.update(destination.tabId, { active: true });
          await chrome.windows.update(editorTab.windowId, { focused: true });
          return;
        }
      } catch {
        // Closed or unavailable editors fall back to a new tab; the capture remains saved.
      }
    }
  }
  const editorUrl = new URL(chrome.runtime.getURL("pages/editor.html"));
  editorUrl.searchParams.set("capture", capture.id);
  await chrome.tabs.create({ url: editorUrl.toString() });
}

async function captureActiveTab(options) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await captureTab(tab, options);
  } catch (error) {
    await openCaptureError(
      error?.message ||
        "Chrome could not capture this page. Try a normal website tab instead of a protected browser page."
    );
  }
}

function openQueue() {
  return chrome.tabs.create({ url: chrome.runtime.getURL("pages/queue.html") });
}

function openWelcome() {
  return chrome.tabs.create({ url: chrome.runtime.getURL("pages/welcome.html") });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: "capture-new-annotation",
    title: "Capture into a new annotation",
    contexts: ["action"]
  });
  chrome.contextMenus.create({
    id: 'capture-full-hd-view',
    title: 'Capture at 1920 × 1080',
    contexts: ['action']
  });
  chrome.contextMenus.create({id:'capture-page-element',title:'Select page element to annotate',contexts:['action']});
  chrome.contextMenus.create({
    id: "capture-page",
    title: "Annotate this page",
    contexts: ["page", "selection", "image"]
  });
  chrome.contextMenus.create({
    id: "sectionalizer",
    title: "Sectionalizer — cut page into screenshots",
    contexts: ["action"]
  });
  chrome.contextMenus.create({
    id: "open-lists",
    title: "Open annotation lists",
    contexts: ["action"]
  });
  await updateBadge();

  if (reason === "install") {
    await openWelcome();
  }
});

chrome.runtime.onStartup.addListener(updateBadge);
chrome.action.onClicked.addListener((tab) => {
  captureTab(tab).catch((error) => openCaptureError(error.message));
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if(info.menuItemId==='capture-page-element')captureTab(tab,{elementView:true}).catch(error=>openCaptureError(error.message));
  if (info.menuItemId === "sectionalizer") {
    withCaptureWindow(tab, () => startSectionalCapture(tab)).catch(error => openCaptureError(error.message));
  }
  if (info.menuItemId === 'capture-full-hd-view') {
    captureTab(tab, { fullHdView: true }).catch(error => openCaptureError(error.message));
  }
  if (info.menuItemId === "capture-new-annotation") {
    captureTab(tab, { forceNew: true }).catch((error) => openCaptureError(error.message));
  }
  if (info.menuItemId === "capture-page") {
    captureTab(tab).catch((error) => openCaptureError(error.message));
  }
  if (info.menuItemId === "open-lists") {
    openQueue();
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "capture-page") {
    captureActiveTab();
  }
  if (command === "open-lists") {
    openQueue();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'cancel-sectionalizer' && sender.id === chrome.runtime.id &&
      sender.url?.startsWith(chrome.runtime.getURL('pages/sectionalizer.html?')) &&
      new URL(sender.url).searchParams.get('capture') === message.captureId) {
    cancelSectionalCapture(message.captureId);
    sendResponse({ ok: true });
    return false;
  }
  if (message?.type === "capture-editor-active") {
    const editorUrl = chrome.runtime.getURL("pages/editor.html");
    if (sender.tab?.id && sender.url?.startsWith(`${editorUrl}?`) &&
        new URL(sender.url).searchParams.get("capture") === message.captureId) {
      setSetting("activeCaptureEditor", { tabId: sender.tab.id, captureId: message.captureId })
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }
  }
  if (message?.type === "notes-changed") {
    updateBadge()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "capture-active-tab") {
    captureActiveTab({ forceNew: message.forceNew === true })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  return false;
});
