import { createId, openDatabase } from './db.js';
import { deleteEditorDraft, saveEditorDraft } from './editor-drafts.js';

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 100_000_000;
const decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, number) => {
  for (let bit = 0; bit < 8; bit++) number = number & 1 ? 0xedb88320 ^ (number >>> 1) : number >>> 1;
  return number >>> 0;
});
function crc32(bytes) { let crc = 0xffffffff; for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
function reject(message) { throw new Error(message); }
function safePath(name) {
  if (typeof name !== 'string' || !name || name.length > 1024 || /[\\\x00-\x1f]/.test(name) || name.startsWith('/') || /^[a-z]:/i.test(name)) reject('The ZIP contains an unsafe file path.');
  const parts = name.replace(/\/$/, '').split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) reject('The ZIP contains an unsafe file path.');
  return name;
}

// Read central-directory sizes first, then verify each requested file's decoded
// size and CRC. Data descriptors and normal deflated ZIPs are supported.
export async function readAnnotatorZip(blob) {
  if (!(blob instanceof Blob) || blob.size > MAX_ARCHIVE_BYTES) reject('Choose an Annotator ZIP smaller than 256 MiB.');
  const bytes = new Uint8Array(await blob.arrayBuffer()), view = new DataView(bytes.buffer);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) { end = offset; break; }
  }
  if (end < 0) reject('This file is not a complete ZIP archive.');
  const count = view.getUint16(end + 10, true), start = view.getUint32(end + 16, true), centralSize = view.getUint32(end + 12, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count || count < 1 || count > 2000 || start + centralSize > end) reject('This ZIP layout is unsupported or exceeds the import limits.');
  const entries = new Map(), ranges = []; let offset = start, expanded = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) reject('The ZIP file directory is damaged.');
    const flags = view.getUint16(offset + 8, true), method = view.getUint16(offset + 10, true), crc = view.getUint32(offset + 16, true);
    const compressed = view.getUint32(offset + 20, true), size = view.getUint32(offset + 24, true), nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true), commentLength = view.getUint16(offset + 32, true), local = view.getUint32(offset + 42, true);
    if (offset + 46 + nameLength + extraLength + commentLength > start + centralSize) reject('The ZIP file directory is damaged.');
    const name = safePath(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)));
    if (flags & 1 || ![0, 8].includes(method) || size > MAX_ENTRY_BYTES || (expanded += size) > MAX_EXPANDED_BYTES || entries.has(name) || local + 30 > start) reject('The ZIP contains unsupported, duplicate or oversized files.');
    if (view.getUint32(local, true) !== 0x04034b50 || view.getUint16(local + 8, true) !== method || view.getUint16(local + 6, true) !== flags) reject('The ZIP file headers do not match.');
    const localNameLength = view.getUint16(local + 26, true), localExtraLength = view.getUint16(local + 28, true), dataStart = local + 30 + localNameLength + localExtraLength;
    if (dataStart + compressed > start || decoder.decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name) reject('The ZIP file headers do not match.');
    entries.set(name, { method, crc, size, compressed, dataStart }); ranges.push([local, dataStart + compressed]);
    offset += 46 + nameLength + extraLength + commentLength;
  }
  if (offset !== start + centralSize) reject('The ZIP file directory size is invalid.');
  ranges.sort((a,b) => a[0]-b[0]); if (ranges.some((range,i) => i && range[0] < ranges[i-1][1])) reject('The ZIP contains overlapping files.');
  const cache = new Map();
  return {
    has: path => entries.has(safePath(path)),
    async read(path) {
      safePath(path); if (cache.has(path)) return cache.get(path);
      const entry = entries.get(path); if (!entry) reject(`The package is missing ${path}.`);
      let content = bytes.slice(entry.dataStart, entry.dataStart + entry.compressed);
      if (entry.method === 8) {
        const reader = new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const chunks = []; let total = 0;
        try { while (true) { const {done,value} = await reader.read(); if (done) break; total += value.byteLength; if (total > entry.size || total > MAX_ENTRY_BYTES) { await reader.cancel(); reject('A ZIP file expanded beyond its declared size.'); } chunks.push(value); } }
        finally { reader.releaseLock(); }
        content = new Uint8Array(total); let cursor = 0; for (const chunk of chunks) { content.set(chunk,cursor); cursor += chunk.length; }
      }
      if (content.length !== entry.size || crc32(content) !== entry.crc) reject('A ZIP file failed its integrity check.');
      cache.set(path, content); return content;
    }
  };
}

function safeJson(value, depth = 0) {
  if (depth > 24) reject('The package metadata is too deeply nested.');
  if (Array.isArray(value)) { if (value.length > 5000) reject('The package contains too many metadata entries.'); for (const item of value) safeJson(item, depth + 1); }
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { if (['__proto__','prototype','constructor'].includes(key)) reject('The package contains unsafe metadata.'); safeJson(child,depth+1); }
  else if (typeof value === 'string' && value.length > 100000) reject('A package text field is too large.');
}
function cleanText(text, max = 2000) { return String(text || '').slice(0, max); }
function instructionText(value) {
  if (value != null && typeof value !== 'string') reject('A package instruction is not text.');
  const text = value || ''; if (text.length > 2000) reject('A package instruction exceeds the editor’s 2000-character limit.');
  return text;
}
function sourceUrl(value) {
  if (!value) return '';
  if (typeof value !== 'string' || value.length > 20000) reject('A package source URL is invalid.');
  try { if (value!=='about:blank' && !['http:','https:','file:','chrome-extension:','blob:'].includes(new URL(value).protocol)) reject('A package source URL uses an unsupported scheme.'); }
  catch { reject('A package source URL is invalid or uses an unsupported scheme.'); }
  return value;
}
function dateOrNow(value) { return Number.isFinite(Date.parse(value)) ? value : new Date().toISOString(); }
async function imageBlob(zip, path) {
  const bytes = await zip.read(path);
  const png = bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71;
  const jpeg = bytes[0]===255&&bytes[1]===216;
  const webp = [82,73,70,70].every((n,i)=>bytes[i]===n) && [87,69,66,80].every((n,i)=>bytes[i+8]===n);
  if (!png && !jpeg && !webp) reject(`The source image ${path} is not a supported PNG, JPEG or WebP.`);
  const blob = new Blob([bytes], { type: png?'image/png':jpeg?'image/jpeg':'image/webp' });
  let bitmap;
  try { bitmap = await createImageBitmap(blob); } catch { reject(`The source image ${path} could not be read.`); }
  const size = { width: bitmap.width, height: bitmap.height }; bitmap.close();
  if (!size.width || !size.height || size.width * size.height > MAX_IMAGE_PIXELS) reject('A source image exceeds the import size limits.');
  return { blob, ...size };
}

export async function parseAnnotatorArchive(blob) {
  const zip = await readAnnotatorZip(blob);
  const manifestBytes = await zip.read('manifest.json'); if (manifestBytes.length > 4 * 1024 * 1024) reject('The package manifest is too large.');
  let manifest; try { manifest = JSON.parse(decoder.decode(manifestBytes)); } catch { reject('The package manifest is not valid JSON.'); }
  safeJson(manifest);
  if (!Number.isInteger(manifest.schemaVersion) || manifest.schemaVersion < 1 || manifest.schemaVersion > 9 || !Array.isArray(manifest.items) || !manifest.items.length || manifest.items.length > 500) reject('This is not a supported Annotator package.');
  if (manifest.items.some(note=>!note || typeof note!=='object' || Array.isArray(note))) reject('The package item metadata is invalid.');
  const screenshots = [], shapes = [], comments = Object.create(null), regionOptions = Object.create(null), general = [], importedReviews=[],importedReviewEvidence=[];
  let nextGroupId = 1, imagePixels = 0;
  const orderedNotes = [...manifest.items].sort((a,b) => (Number(a.number)||0)-(Number(b.number)||0));
  for (const [noteIndex, note] of orderedNotes.entries()) {
    for (const key of ['screenshots','annotations','comments']) if (note[key]!=null && !Array.isArray(note[key])) reject('The package item metadata is invalid.');
    const shotEntries = note.screenshots?.length ? [...note.screenshots].sort((a,b)=>(Number(a.number)||0)-(Number(b.number)||0)) : [{ id: null, original: note.original, title: note.page?.title, url: note.page?.url }];
    if (screenshots.length + shotEntries.length > 200) reject('This package has too many screenshots to reopen at once.');
    const shotMap = new Map(), groupMap = new Map(), changeMap = new Map();
    for (const [shotIndex, shot] of shotEntries.entries()) {
      if (!shot || typeof shot!=='object' || Array.isArray(shot) || (shot.id!=null && typeof shot.id!=='string')) reject('A package screenshot identifier is invalid.');
      if (shotMap.has(shot.id || null)) reject('A package note contains duplicate screenshot identifiers.');
      const original = await imageBlob(zip, shot.original || note.original);
      const base = shot.base && shot.base !== shot.original ? await imageBlob(zip, shot.base) : original;
      if ((imagePixels += original.width * original.height + (base === original ? 0 : base.width * base.height)) > 200_000_000) reject('The package contains too many image pixels to reopen at once.');
      if ((shot.width!=null && (!Number.isInteger(shot.width)||shot.width!==base.width)) || (shot.height!=null && (!Number.isInteger(shot.height)||shot.height!==base.height))) reject('This older cropped package does not contain a matching editable base image. Re-export it with the latest Annotator.');
      const id = `import-shot-${noteIndex+1}-${shotIndex+1}-${crypto.randomUUID().slice(0,8)}`;
      if(shot.name!=null&&typeof shot.name!=='string')reject('A screenshot name must be text.');
      if(shot.imageRole!=null&&!['captured','original','proposed','updated'].includes(shot.imageRole))reject('A screenshot role is invalid.');
      screenshots.push({ id, originalBlob: original.blob, baseBlob: base.blob, width: base.width, height: base.height,
        ...(shot.name?{name:[...shot.name.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()].slice(0,120).join('')}:{}),
        ...(shot.imageRole?{imageRole:shot.imageRole}:{}),...(typeof shot.sourceScreenshotId==='string'?{sourceScreenshotId:shot.sourceScreenshotId}:{}),
        ...(typeof shot.sourceImageHash==='string'?{sourceImageHash:shot.sourceImageHash.slice(0,128)}:{}),...(typeof shot.derivedType==='string'?{derivedType:shot.derivedType.slice(0,100)}:{}),
        pageTitle: cleanText(shot.title || note.page?.title || `Screenshot ${screenshots.length+1}`, 500), url: sourceUrl(shot.url || note.page?.url),
        capturedAt: dateOrNow(shot.capturedAt || note.capture?.capturedAt), devicePixelRatio: Number(note.capture?.devicePixelRatio) || 1,
        ...(shot.referenceDisplay ? { referenceDisplay: structuredClone(shot.referenceDisplay) } : {}) });
      shotMap.set(shot.id || null, screenshots.at(-1));
    }
    for(const shot of shotMap.values())if(shot.sourceScreenshotId&&shotMap.has(shot.sourceScreenshotId))shot.sourceScreenshotId=shotMap.get(shot.sourceScreenshotId).id;
    const evidenceMap=new Map();
    if(note.reviewEvidence!=null&&!Array.isArray(note.reviewEvidence))reject('Review evidence metadata is invalid.');
    for(const[evidenceIndex,entry]of(note.reviewEvidence||[]).entries()){
      if(!entry||typeof entry.id!=='string'||!entry.id||evidenceMap.has(entry.id)||shotMap.has(entry.id))reject('A review evidence identifier is invalid.');
      const image=await imageBlob(zip,entry.path);if((imagePixels+=image.width*image.height)>200_000_000)reject('The package contains too many image pixels.');
      if((entry.width!=null&&entry.width!==image.width)||(entry.height!=null&&entry.height!==image.height))reject('A review evidence image does not match its metadata.');
      const evidence={id:`import-evidence-${noteIndex+1}-${evidenceIndex+1}-${crypto.randomUUID().slice(0,8)}`,baseBlob:image.blob,originalBlob:image.blob,width:image.width,height:image.height,name:cleanText(entry.name,120),pageTitle:cleanText(entry.title,500),imageRole:['captured','original','proposed','updated'].includes(entry.imageRole)?entry.imageRole:'captured',capturedAt:dateOrNow(note.capture?.capturedAt)};
      evidenceMap.set(entry.id,evidence);importedReviewEvidence.push(evidence);
    }
    const noteShapes = Array.isArray(note.annotations) ? note.annotations : [];
    const noteComments = Array.isArray(note.comments) ? [...note.comments].sort((a,b)=>(Number(a.number)||0)-(Number(b.number)||0)) : [];
    if (new Set(noteComments.map(comment=>comment.groupId)).size !== noteComments.length) reject('A package note contains duplicate instruction identifiers.');
    const groupIds = [...new Set([...noteComments.map(comment=>comment.groupId), ...noteShapes.map(shape=>shape.groupId)])];
    for (const id of groupIds) if (typeof id !== 'string' || !id) reject('An annotation is missing its box identifier.');
    for (const id of groupIds) groupMap.set(id, `region-${nextGroupId++}`);
    for (const id of groupIds) {
      const comment = noteComments.find(comment=>comment.groupId===id), group = groupMap.get(id);
      const members = noteShapes.filter(shape=>shape.groupId===id); if (!members.length) reject('A package instruction is missing its box geometry.');
      comments[group] = instructionText(comment?.text);
      if (comment?.options!=null && (typeof comment.options!=='object'||Array.isArray(comment.options))) reject('An annotation’s options are invalid.');
      const options = structuredClone(comment?.options || {}), change = options.changeId || id;
      if (typeof change !== 'string') reject('A linked instruction identifier is invalid.');
      if (!changeMap.has(change)) changeMap.set(change, `import-change-${noteIndex+1}-${group}`);
      options.changeId = changeMap.get(change); regionOptions[group] = options;
      if(comment?.type==='navigate'||members[0]?.action==='navigate'){
        const target=shotMap.get(options.destinationScreenshotId);if(!target)reject('A screen flow refers to an unknown destination screenshot.');
        options.destinationScreenshotId=target.id;delete options.destinationLabel;
      }
      let sourceCount=0,destinationCount=0;
      for (const shape of members) {
        const shot = shotMap.get(shape.screenshotId || null) || (shotEntries.length===1 ? shotMap.values().next().value : null);
        if (!shot) reject('A box refers to an unknown screenshot.');
        if(shape.action==='navigate'&&options.destinationScreenshotId===shot.id)reject('A screen flow cannot point back to its own source screenshot.');
        if (![shape.x,shape.y,shape.width,shape.height].every(Number.isFinite) || shape.width<=0 || shape.height<=0 || shape.x < -.01 || shape.y < -.01 || shape.x+shape.width>shot.width+.01 || shape.y+shape.height>shot.height+.01) reject('An annotation box lies outside its source image.');
        if (!['region','rectangle'].includes(shape.type)) reject('This package contains an unsupported annotation shape.');
        if (shape.treatment && !['outline','highlight','blur'].includes(shape.treatment)) reject('A package box has an unsupported visual treatment.');
        if (shape.moveRole && !['source','destination'].includes(shape.moveRole)) reject('A Move annotation has an unknown role.');
        if (shape.moveRole && shape.action) reject('A Move box cannot also carry a different action.');
        if (shape.action && !['remove','add','replace','behavior','keep','navigate'].includes(shape.action)) reject('A package annotation has an unknown action.');
        if (shape.boxConstraints!=null && (typeof shape.boxConstraints!=='object'||Array.isArray(shape.boxConstraints)||['aspectLocked','sizeLocked'].some(key=>shape.boxConstraints[key]!=null&&typeof shape.boxConstraints[key]!=='boolean'))) reject('A box has invalid resize locks.');
        if (shape.moveRole==='source')sourceCount++; if(shape.moveRole==='destination')destinationCount++;
        const left=Math.max(0,shape.x),top=Math.max(0,shape.y);
        shapes.push({ ...structuredClone(shape), type:'region', x:left,y:top,width:Math.min(shot.width,shape.x+shape.width)-left,height:Math.min(shot.height,shape.y+shape.height)-top, screenshotId:shot.id,groupId:group });
      }
      if ((sourceCount || destinationCount || comment?.type==='move') && (sourceCount!==1 || destinationCount!==1)) reject('A Move item is missing its source or destination box.');
      const expectedType=sourceCount?'move':members[0].action||'region';
      if ((comment?.type && comment.type!==expectedType) || members.some(shape=>(shape.action||'region')!==(members[0].action||'region'))) reject('An annotation’s instruction type does not match its boxes.');
    }
    const frozenMainEvidence=new Map();
    const remapReport=report=>{
      if(!report||typeof report!=='object'||Array.isArray(report))reject('A review report is invalid.');
      return Object.fromEntries(Object.entries(report).map(([key,value])=>{
        if(!value||typeof value!=='object'||!['pending','done','wrong','missing'].includes(value.status))reject('A manual review decision is invalid.');
        const decision=structuredClone(value);
        for(const field of ['originalScreenshotId','updatedScreenshotId'])if(decision[field]){
          const source=shotMap.get(decision[field]);let image=evidenceMap.get(decision[field]);
          if(source){
            image=frozenMainEvidence.get(source.id);
            if(!image){image={...source,id:`import-history-${crypto.randomUUID()}`,sourceScreenshotId:source.id};frozenMainEvidence.set(source.id,image);}
          }
          if(!image)reject('A review refers to an evidence image missing from this package.');decision[field]=image.id;
          if(!importedReviewEvidence.some(own=>own.id===image.id))importedReviewEvidence.push(image);
        }
        return[groupMap.get(key)||`history-${noteIndex+1}-${key}`,decision];
      }));
    };
    if(note.review)importedReviews.push({sourceNote:note.number||noteIndex+1,review:remapReport(note.review)});
    if(note.importedReviews){if(!Array.isArray(note.importedReviews))reject('Historical review reports are invalid.');for(const report of note.importedReviews)importedReviews.push({...report,review:remapReport(report.review)});}
    if (!groupIds.length) {
      const text=instructionText(note.generalComment || note.instruction);
      if (!text) reject('A package item has no editable instruction.');
      // A whole-image instruction becomes one full-image box so its place among
      // ordered region instructions remains explicit after combining notes.
      const shot=shotMap.values().next().value,group=`region-${nextGroupId++}`;
      shapes.push({type:'region',x:0,y:0,width:shot.width,height:shot.height,screenshotId:shot.id,groupId:group,treatment:'outline'});
      comments[group]=text;regionOptions[group]={changeId:group};
    } else if (note.generalComment) general.push(`${cleanText(note.page?.title || `Original item ${noteIndex+1}`,200)}: ${instructionText(note.generalComment)}`);
  }
  return { listName: cleanText(manifest.list?.name || 'Imported annotations', 80), state: { screenshots,activeScreenshotId:screenshots[0].id,shapes,comments,regionOptions,
    moveDraft:null,moveOptions:{},repeatDraft:null,selectedShapeIndices:[],currentTool:'select',nextGroupId }, generalComment:general.join('\n\n'), importedReviews,importedReviewEvidence,itemCount:nextGroupId-1 };
}

export async function importAnnotatorArchive(blob, { filename = '' } = {}) {
  const imported = await parseAnnotatorArchive(blob); // Validate everything before mutating storage.
  const now = new Date().toISOString();
  const list = { id:createId('list'),name:`${imported.listName} (reopened)`,createdAt:now,updatedAt:now };
  const first = imported.state.screenshots[0];
  const capture = { ...first, id:createId('capture'), sessionId:list.id, originalBlob:first.baseBlob,
    pageTitle: `${imported.listName} — reopened package`, initialScreenshots:imported.state.screenshots,
    importedFrom:cleanText(filename || 'Annotator ZIP',200),importedReviews:imported.importedReviews,importedReviewEvidence:imported.importedReviewEvidence,capturedAt:now };
  const db=await openDatabase(); let previousActive,committed=false;
  try {
    // Create the list, capture and active-list preference atomically. A quota or
    // storage failure cannot leave a half-created session before draft storage.
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(['sessions','captures','settings'],'readwrite');
      tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||new Error('The imported package could not be saved.'));
      try{
        tx.objectStore('sessions').put(list);tx.objectStore('captures').put(capture);
        const settings=tx.objectStore('settings'),request=settings.get('activeSessionId');
        request.onsuccess=()=>{try{previousActive=request.result?.value;settings.put({key:'activeSessionId',value:list.id});}catch(error){tx.abort();reject(error);}};
      }catch(error){tx.abort();reject(error);}
    });
    committed=true;
    await saveEditorDraft(capture.id,{capture,state:imported.state,generalComment:imported.generalComment,targetListId:list.id,views:[]});
    return {captureId:capture.id,listId:list.id,listName:list.name,screenshotCount:imported.state.screenshots.length,itemCount:imported.itemCount};
  } catch(error) {
    if(committed){
      await deleteEditorDraft(capture.id).catch(()=>{});
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(['sessions','captures','settings'],'readwrite');tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error);
        tx.objectStore('sessions').delete(list.id);tx.objectStore('captures').delete(capture.id);
        const settings=tx.objectStore('settings'),request=settings.get('activeSessionId');
        request.onsuccess=()=>{try{if(request.result?.value===list.id)settings.put({key:'activeSessionId',value:previousActive||null});}catch(error){tx.abort();reject(error);}};
      }).catch(()=>{});
    }
    throw error;
  }
}
