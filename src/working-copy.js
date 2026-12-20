import {createId} from './db.js';
import {saveEditorDraft} from './editor-drafts.js';

// A working copy is an independent recovery draft. It never updates the saved
// note, takes ownership of an existing capture or needs an intermediate ZIP.
export async function startDraft(sessionId, screenshots, fields = {}) {
  const captureId = createId('capture');
  const first = screenshots[0];
  const capture = {
    id:captureId, sessionId, pageTitle:fields.title || first.pageTitle, capturedAt:first.capturedAt,
    originalBlob:first.originalBlob, url:first.url,
    importedReviews:fields.reviews, importedReviewEvidence:fields.evidence
  };
  const state = {
    screenshots, activeScreenshotId:first.id, shapes:fields.shapes||[],
    comments:fields.comments||{}, regionOptions:fields.options||{}, nextGroupId:fields.nextGroupId||1,
    currentTool:'rectangle', currentTreatment:'outline', selectedShapeIndices:[], moveDraft:null,
    moveOptions:{}, repeatDraft:null
  };
  await saveEditorDraft(captureId,{capture,state,targetListId:sessionId,generalComment:fields.general||'',views:{}});
  return captureId;
}

export async function openWorkingCopy(note) {
  const sources = note.screenshots?.length ? note.screenshots : [note];
  const ids = new Map(sources.map(shot => [shot.id,createId('screen')]));
  function mapped(id) {
    const result = ids.get(id) || (!id && sources.length===1 ? ids.get(sources[0].id) : null);
    if (!result) throw new Error('This item references a missing screenshot.');
    return result;
  }
  const screenshots = sources.map(shot => {
    if (!shot.originalBlob) throw new Error('This item has no original image.');
    return {
      id:mapped(shot.id),originalBlob:shot.originalBlob,baseBlob:shot.croppedBaseBlob||shot.baseBlob||shot.originalBlob,
      name:shot.name,pageTitle:shot.pageTitle,url:shot.url,capturedAt:shot.capturedAt,
      viewport:shot.viewport,scroll:shot.scroll,devicePixelRatio:shot.devicePixelRatio,
      width:shot.width,height:shot.height,referenceDisplay:shot.referenceDisplay,
      imageRole:shot.imageRole,derivedType:shot.derivedType,sourceImageHash:shot.sourceImageHash,
      sourceScreenshotId:ids.get(shot.sourceScreenshotId)||shot.sourceScreenshotId
    };
  });
  const shapes = (note.annotations||[]).map(shape => ({...shape,screenshotId:mapped(shape.screenshotId)}));
  const comments = {}, options = {};
  for (const item of note.comments||[]) {
    const next = structuredClone(item.options||{});
    if (next.destinationScreenshotId) next.destinationScreenshotId = mapped(next.destinationScreenshotId);
    comments[item.groupId] = item.text||'';
    options[item.groupId] = next;
  }
  const nextGroupId = shapes.reduce((next,shape) => {
    const number = /^region-(\d+)$/.exec(shape.groupId)?.[1];
    return number ? Math.max(next,Number(number)+1) : next;
  },1);
  const reviews = [...(note.importedReviews||[])];
  if (note.review) reviews.push({sourceNote:note.sequence,review:note.review});
  return startDraft(note.sessionId,screenshots,{
    title:(note.pageTitle||'Screenshot')+' · Copy',
    general:note.comments?.length ? note.generalComment : note.comment,
    shapes,comments,options,nextGroupId,reviews,evidence:note.reviewEvidence
  });
}
