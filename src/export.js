import { clearSessionNotes } from "./db.js";
import { ZipArchive } from "./zip.js";
import { intentInstruction, localArchiveStamp } from "./intent.js";
import { normalizeGrid, drawGrid } from './grid.js';

function formatDate(value) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function safeFilename(value) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 54) || "annotator-list"
  );
}

function escapeMarkdown(value) {
  return String(value ?? "").replaceAll("\\", "\\\\").replace(/([*_`[\]])/g, "\\$1");
}

function imageFilename(index, screenshotIndex = 0) {
  return `${String(index + 1).padStart(3, "0")}${screenshotIndex ? `-screenshot-${screenshotIndex + 1}` : ""}-annotation.png`;
}
function evidencePath(index,evidenceIndex){return `reviews/${String(index+1).padStart(3,'0')}-evidence-${String(evidenceIndex+1).padStart(2,'0')}.png`;}
async function evidenceBlob(shot){
  const blob=shot.baseBlob||shot.originalBlob;if(!blob)throw new Error('A review evidence image is missing.');if(blob.type==='image/png')return blob;
  const bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not encode review evidence.')),'image/png'));
}

function noteScreenshots(note) {
  return note.screenshots?.length ? note.screenshots : [{ ...note, id: null }];
}

function shotFor(note, id) {
  const shots = noteScreenshots(note);
  const shot = id == null ? shots[0] : shots.find((item) => item.id === id);
  if (!shot) throw new Error("An annotation references a missing screenshot.");
  return shot;
}

function shotLabel(note, id) {
  const shot=shotFor(note,id);return `Screenshot ${noteScreenshots(note).indexOf(shot)+1}${shot.name?' — '+shot.name:''}`;
}

function itemInstruction(note, comment) {
  const instruction = intentInstruction(comment);
  if (comment.type === "move" && comment.move?.source?.screenshotId !== comment.move?.destination?.screenshotId) {
    return instruction + ' Source: ' + shotLabel(note, comment.move.source.screenshotId) + '; destination: ' + shotLabel(note, comment.move.destination.screenshotId) + '.';
  }
  return instruction;
}

function referenceFilename(itemNumber, kind) {
  return `item-${String(itemNumber).padStart(2, "0")}-${kind}.png`;
}

function shapeRect(shape) {
  if (!shape || !Number.isFinite(shape.x) || !Number.isFinite(shape.y)) return null;
  return {
    x: shape.x,
    y: shape.y,
    width: Math.max(0, shape.width),
    height: Math.max(0, shape.height)
  };
}

function unionRects(shapes) {
  const rects = shapes.map(shapeRect).filter(Boolean).filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function rectsOverlap(first, second) {
  if (!first || !second) return false;
  const horizontal = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const vertical = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
  return horizontal > 0 && vertical > 0;
}

function referenceEntries(note, firstItemNumber) {
  const shapes = Array.isArray(note.annotations) ? note.annotations : [];
  const comments = Array.isArray(note.comments) ? note.comments : [];
  const entries = [];
  let nextItemNumber = firstItemNumber;
  const add = (kind, label, role, rect, groupId, itemNumber, commentText, movePair = null, screenshotId = null, suffix = "") => {
    const normalized = shapeRect(rect);
    if (!normalized || normalized.width <= 0 || normalized.height <= 0) return;
    const grid = normalizeGrid(comments.find(comment => comment.groupId === groupId)?.options?.grid);
    const grids = grid && role !== 'source' ? shapes.filter(shape => shape.groupId === groupId &&
      (shape.screenshotId || null) === screenshotId && shape.moveRole !== 'source')
      .map(shape => ({ ...shapeRect(shape), ...grid })) : [];
    entries.push({
      itemNumber,
      kind,
      label,
      role,
      commentText: commentText || "",
      groupId: groupId || null,
      rect: normalized,
      movePair,
      grids,
      screenshotId,
      screenshotLabel: shotLabel(note, screenshotId),
      path: `screenshots/${referenceFilename(itemNumber, kind + suffix)}`
    });
  };

  if (comments.length) {
    comments.forEach((comment) => {
      const itemNumber = nextItemNumber;
      nextItemNumber += 1;
      if(comment.type==='navigate'){
        const sources=shapes.filter(shape=>shape.groupId===comment.groupId),ids=[...new Set(sources.map(shape=>shape.screenshotId))];
        ids.forEach((id,index)=>add('trigger','Click target','trigger',unionRects(sources.filter(shape=>shape.screenshotId===id)),comment.groupId,itemNumber,itemInstruction(note,comment),null,id,ids.length>1?`-${index+1}`:''));
        const target=shotFor(note,comment.options?.destinationScreenshotId);
        add('screen','Destination screen','destination-screen',{x:0,y:0,width:target.width,height:target.height},comment.groupId,itemNumber,itemInstruction(note,comment),null,target.id);
        return;
      }
      if (comment.type === "move" && comment.move) {
        const source = shapeRect(comment.move.source);
        const destination = shapeRect(comment.move.destination);
        const sourceId = comment.move.source?.screenshotId || null;
        const destinationId = comment.move.destination?.screenshotId || null;
        const instruction = itemInstruction(note, comment);
        if (source && destination && (sourceId !== destinationId || rectsOverlap(source, destination))) {
          add("select", "Source selection", "source", source, comment.groupId, itemNumber, instruction, null, sourceId);
          add("destination", "Destination selection", "destination", destination, comment.groupId, itemNumber, instruction, null, destinationId);
        } else if (source && destination) {
          add("move", "Move reference", "move", unionRects([source, destination]), comment.groupId, itemNumber, instruction, { source, destination }, sourceId);
        }
        return;
      }
      const groupShapes = shapes.filter((shape) => shape.groupId === comment.groupId);
      const ids = [...new Set(groupShapes.map((shape) => shape.screenshotId || null))];
      ids.forEach((id, i) => add(
        comment.type === "region" ? "reference" : comment.type || "reference",
        ({ remove: "Remove selection", keep: "Keep unchanged", add: "Add content here", replace: "Replace content here", behavior: "Behavior target" })[comment.type] || "Reference selection",
        comment.type === "region" ? "reference" : comment.type || "reference",
        unionRects(groupShapes.filter((shape) => (shape.screenshotId || null) === id)),
        comment.groupId, itemNumber, itemInstruction(note, comment), null, id,
        ids.length > 1 ? `-${i + 1}` : ""
      ));
    });
  } else {
    const groupIds = [];
    shapes.forEach((shape) => {
      if (!groupIds.includes(shape.groupId)) groupIds.push(shape.groupId);
    });
    groupIds.forEach((groupId) => {
      const itemNumber = nextItemNumber;
      nextItemNumber += 1;
      const groupShapes = shapes.filter((shape) => shape.groupId === groupId);
      const ids = [...new Set(groupShapes.map((shape) => shape.screenshotId || null))];
      ids.forEach((id, i) => add("reference", "Reference selection", "reference", unionRects(groupShapes.filter((shape) => (shape.screenshotId || null) === id)), groupId, itemNumber, note.comment, null, id, ids.length > 1 ? `-${i + 1}` : ""));
    });
  }
  return { entries, nextItemNumber };
}

function referencesForNotes(notes) {
  let nextItemNumber = 1;
  return notes.map((note) => {
    const result = referenceEntries(note, nextItemNumber);
    nextItemNumber = result.entries.length ? result.nextItemNumber : nextItemNumber + 1;
    return result.entries;
  });
}

function annotationItemCount(notes) {
  return referencesForNotes(notes).reduce((count, entries) =>
    entries.length ? entries.at(-1).itemNumber : count + 1, 0);
}

function referenceLabel(entry) {
  if(entry.kind==='trigger')return 'click target';
  if(entry.kind==='screen')return 'destination screen';
  if (entry.kind === "keep") return "keep unchanged box";
  if (entry.kind === "add") return "add location";
  if (entry.kind === "replace") return "replace box";
  if (entry.kind === "behavior") return "behavior target";
  if (entry.kind === "remove") return "remove box";
  return entry.kind === "select"
    ? "select box"
    : entry.kind === "destination"
      ? "destination box"
      : entry.kind === "move"
        ? "move reference"
        : "reference box";
}

function clampRect(rect, width, height) {
  if (!rect) return null;
  const left = Math.max(0, Math.min(width, rect.x));
  const top = Math.max(0, Math.min(height, rect.y));
  const right = Math.max(left, Math.min(width, rect.x + rect.width));
  const bottom = Math.max(top, Math.min(height, rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function drawFocusBox(context, rect, color, scale) {
  context.save();
  context.strokeStyle = color;
  context.lineWidth = Math.max(3, 3 * scale);
  context.setLineDash([10 * scale, 6 * scale]);
  context.strokeRect(rect.x, rect.y, rect.width, rect.height);
  context.restore();
}

function drawMoveArrow(context, source, destination, scale) {
  const sourceCenter = {
    x: source.x + source.width / 2,
    y: source.y + source.height / 2
  };
  const destinationCenter = {
    x: destination.x + destination.width / 2,
    y: destination.y + destination.height / 2
  };
  const delta = {
    x: destinationCenter.x - sourceCenter.x,
    y: destinationCenter.y - sourceCenter.y
  };
  const angle = Math.atan2(delta.y, delta.x);
  const sourceDistance = Math.min(
    Math.abs(delta.x) > 0 ? source.width / 2 / Math.abs(delta.x) : Infinity,
    Math.abs(delta.y) > 0 ? source.height / 2 / Math.abs(delta.y) : Infinity
  );
  const destinationDistance = Math.min(
    Math.abs(delta.x) > 0 ? destination.width / 2 / Math.abs(delta.x) : Infinity,
    Math.abs(delta.y) > 0 ? destination.height / 2 / Math.abs(delta.y) : Infinity
  );
  const start = {
    x: sourceCenter.x + delta.x * sourceDistance,
    y: sourceCenter.y + delta.y * sourceDistance
  };
  const end = {
    x: destinationCenter.x - delta.x * destinationDistance,
    y: destinationCenter.y - delta.y * destinationDistance
  };
  const arrowSize = Math.max(12, 13 * scale);
  context.save();
  context.strokeStyle = "rgba(151, 164, 255, 0.95)";
  context.fillStyle = "rgba(151, 164, 255, 0.95)";
  context.lineWidth = Math.max(3, 3 * scale);
  context.setLineDash([12 * scale, 8 * scale]);
  context.beginPath();
  context.moveTo(start.x, start.y);
  context.lineTo(end.x, end.y);
  context.stroke();
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(end.x, end.y);
  context.lineTo(
    end.x - arrowSize * Math.cos(angle - Math.PI / 6),
    end.y - arrowSize * Math.sin(angle - Math.PI / 6)
  );
  context.lineTo(
    end.x - arrowSize * Math.cos(angle + Math.PI / 6),
    end.y - arrowSize * Math.sin(angle + Math.PI / 6)
  );
  context.closePath();
  context.fill();
  context.restore();
}

function wrapText(context, text, maxWidth) {
  const lines = [];
  String(text)
    .split(/\r?\n/)
    .forEach((paragraph, paragraphIndex, paragraphs) => {
      const words = paragraph.split(/\s+/).filter(Boolean);
      if (!words.length) {
        lines.push("");
      } else {
        let line = "";
        words.forEach((word) => {
          const candidate = line ? `${line} ${word}` : word;
          if (context.measureText(candidate).width <= maxWidth || !line) {
            line = candidate;
          } else {
            lines.push(line);
            line = word;
          }
        });
        if (line) lines.push(line);
      }
      if (paragraphIndex < paragraphs.length - 1) lines.push("");
    });
  return lines;
}


async function createSelfContainedImage(note, index, total) {
  const bitmap = await createImageBitmap(note.annotatedBlob);
  const imageWidth = bitmap.width;
  const imageHeight = bitmap.height;
  const scale = Math.max(1, imageWidth / 1280);
  const padding = Math.min(Math.round(24 * scale), Math.floor(imageWidth/10));
  const contentWidth = Math.max(1,imageWidth - padding * 2);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  context.font = `500 ${Math.round(20 * scale)}px "Segoe UI", Arial, sans-serif`;
  const bodyLines = wrapText(context, note.comment, contentWidth);
  const bodyLineHeight = Math.round(29 * scale);
  const footerHeight =
    padding +
    Math.round(25 * scale) +
    Math.round(18 * scale) +
    bodyLines.length * bodyLineHeight +
    padding;

  canvas.width = imageWidth;
  canvas.height = imageHeight + footerHeight;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();

  context.fillStyle = "#191a1e";
  context.fillRect(0, imageHeight, canvas.width, footerHeight);
  context.fillStyle = "#ff794f";
  context.fillRect(0, imageHeight, canvas.width, Math.max(5, Math.round(5 * scale)));

  let y = imageHeight + padding;
  context.fillStyle = "#ff976f";
  context.font = `700 ${Math.round(17 * scale)}px "Segoe UI", Arial, sans-serif`;
  context.textBaseline = "top";
  context.fillText("Annotator Desk   /   " + (index + 1) + " of " + total, padding, y, contentWidth);

  y += Math.round(38 * scale);
  context.fillStyle = "#f6f5f3";
  context.font = `500 ${Math.round(20 * scale)}px "Segoe UI", Arial, sans-serif`;
  bodyLines.forEach((line) => {
    context.fillText(line, padding, y, contentWidth);
    y += bodyLineHeight;
  });

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not build exported screenshot."))),
      "image/png"
    );
  });
}

async function createFocusedReference(note, entry) {
  const shot = shotFor(note, entry.screenshotId);
  const sourceBlob = shot.croppedBaseBlob || shot.baseBlob || shot.originalBlob;
  if (!sourceBlob) throw new Error("Could not build a focused reference without the original screenshot.");
  const bitmap = await createImageBitmap(sourceBlob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  const originalCanvas = document.createElement("canvas");
  originalCanvas.width = bitmap.width;
  originalCanvas.height = bitmap.height;
  originalCanvas.getContext("2d").drawImage(bitmap, 0, 0);
  context.drawImage(originalCanvas, 0, 0);
  bitmap.close();

  const focusRect = clampRect(entry.rect, canvas.width, canvas.height);
  const dim = "rgba(4, 7, 14, 0.62)";
  context.fillStyle = dim;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const focusRects = entry.kind === "move" && entry.movePair
    ? [
        clampRect(entry.movePair.source, canvas.width, canvas.height),
        clampRect(entry.movePair.destination, canvas.width, canvas.height)
      ].filter(Boolean)
    : [focusRect];
  context.save();
  context.beginPath();
  focusRects.forEach((rect) => context.rect(rect.x, rect.y, rect.width, rect.height));
  context.clip();
  context.drawImage(originalCanvas, 0, 0);
  context.restore();

  const scale = Math.max(1, Math.min(canvas.width, canvas.height) / 720);
  if (entry.kind === "move" && entry.movePair) {
    const source = clampRect(entry.movePair.source, canvas.width, canvas.height);
    const destination = clampRect(entry.movePair.destination, canvas.width, canvas.height);
    if (source && destination) {
      drawMoveArrow(context, source, destination, scale);
      drawFocusBox(context, source, "#ff5c3b", scale);
      drawFocusBox(context, destination, "#6f9cff", scale);
    }
  } else {
    drawFocusBox(context, focusRect, entry.kind === "keep" ? "#e4bc52" : entry.role === "destination" ? "#6f9cff" : "#ff5c3b", scale);
    if (entry.kind === "remove") {
      context.save();
      context.strokeStyle = "#ff5c3b";
      context.lineWidth = 3 * scale;
      context.beginPath();
      context.moveTo(focusRect.x, focusRect.y);
      context.lineTo(focusRect.x + focusRect.width, focusRect.y + focusRect.height);
      context.moveTo(focusRect.x + focusRect.width, focusRect.y);
      context.lineTo(focusRect.x, focusRect.y + focusRect.height);
      context.stroke();
      context.restore();
    }
  }

  for (const grid of entry.grids || []) {
    drawGrid(context, grid, grid, { color: entry.role === 'destination' || entry.kind === 'move' ? '#6f9cff' : '#ff5c3b', scale });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not build focused reference image."))),
      "image/png"
    );
  });
}

function createStartHere(list, noteCount) {
  return [
    '# ' + list.name,
    '',
    'A review from Annotator Desk with ' + noteCount + (noteCount === 1 ? ' change.' : ' changes.'),
    '',
    'Open annotations.md for the numbered requests. Each number points to an image in screenshots/. A move can start and end on different screens.',
    '',
    'To keep editing, open this ZIP from Lists in Annotator Desk. It creates a separate draft.',
    '',
    '## Before you share',
    '',
    'This archive contains the original images, including anything outside a crop or under a blur. It also includes page titles, web addresses, comments, review history and any comparison images. Only send it to someone who can see all of that material.',
    '',
    '## Files',
    '',
    '- annotations.md pairs requests with images.',
    '- screenshots/ contains marked views and focused references.',
    '- originals/ and bases/ hold the source images and cropped versions.',
    '- manifest.json stores box coordinates, linked notes, screen flows and review decisions.',
    '- reviews/ contains any saved comparison evidence.',
    '',
    'Proposals are mockups. Review decisions record what the reviewer saw at the time.',
    ''
  ].join('\n');
}

// A shared summary should be portable across machines. Strip local directories,
// browser-only URLs, embedded credentials, query parameters and fragments.
export function sharedLocation(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.origin + url.pathname : '';
  } catch { return ''; }
}

export function archiveName(filePath) {
  return String(filePath || '').split(/[\\/]/).at(-1) || 'review.zip';
}

function sharedNotes(notes) {
  return notes.map(note => ({
    ...note, url:sharedLocation(note.url),
    screenshots:note.screenshots?.map(shot => ({...shot,url:sharedLocation(shot.url)}))
  }));
}

function createAnnotationsMarkdown(list, notes) {
  const referencesByNote = referencesForNotes(notes);
  const itemCount = annotationItemCount(notes);
  const sections = notes.map((note, index) => {
    const references = referencesByNote[index];
    const reviewLines=Object.entries(note.review||{}).map(([groupId,decision])=>{
      const number=references.find(entry=>entry.groupId===groupId)?.itemNumber||(note.comments||[]).find(comment=>comment.groupId===groupId)?.number||groupId;
      return `- Item ${number}: **${escapeMarkdown(decision.status||'pending')}**${decision.stale?' (review again)':''}${decision.note?' — '+escapeMarkdown(decision.note):''}`;
    });
    const reviewSection=reviewLines.length?`### Manual implementation review\n\n${reviewLines.join('\n')}\n\n${(note.reviewEvidence||[]).map((shot,i)=>`- Evidence ${escapeMarkdown(shot.name||shot.pageTitle||shot.id)}: [${evidencePath(index,i)}](${evidencePath(index,i)})`).join('\n')}\n`:'';
    const metrics = [];
    if (note.viewport) metrics.push(`${note.viewport.width}×${note.viewport.height} viewport`);
    if (note.scroll) metrics.push(`scroll ${Math.round(note.scroll.x)}, ${Math.round(note.scroll.y)}`);

    const commentBody =
      Array.isArray(note.comments) && note.comments.length
        ? [
            note.generalComment,
            note.comments
              .map((comment) => `${references.find((entry) => entry.groupId === comment.groupId)?.itemNumber || comment.number}. ${itemInstruction(note, comment)}`)
              .join("\n\n")
          ]
            .filter(Boolean)
            .join("\n\n")
        : note.comment;

    return `## ${index + 1}. Annotation

- **Page:** [${escapeMarkdown(note.pageTitle || note.url || "Captured page")}](${note.url || "#"})
- **Captured:** ${formatDate(note.capturedAt)}
${metrics.length ? `- **Context:** ${metrics.join("; ")}\n` : ""}
${commentBody}

${reviewSection}

${noteScreenshots(note).map((shot, shotIndex) => {
  const filename = imageFilename(index, shotIndex);
  return `### Screenshot ${shotIndex + 1}: ${escapeMarkdown(shot.name||shot.pageTitle || "Captured image")}${shot.imageRole==='proposed'?' (Proposed layout mockup)':''}\n\n![Screenshot ${shotIndex + 1}](screenshots/${filename})\n\nOriginal: [originals/${filename}](originals/${filename})`;
}).join("\n\n")}
${references.length ? `
${references.map((entry) => `- **Item ${entry.itemNumber} · ${entry.label} · ${entry.screenshotLabel}:** [${entry.path}](${entry.path})`).join("\n")}
` : ""}
`;
  });

  return `# ${list.name}

- **Created:** ${formatDate(list.createdAt)}
- **Exported:** ${formatDate(new Date().toISOString())}
- **Items:** ${itemCount || notes.length}

${sections.join("\n---\n\n")}
`;
}

function createStructuredManifest(list, notes) {
  const referencesByNote = referencesForNotes(notes);
  const itemCount = annotationItemCount(notes);
  return JSON.stringify(
    {
      schemaVersion: 9,
      exportedAt: new Date().toISOString(),
      list: {
        id: list.id,
        name: list.name,
        createdAt: list.createdAt
      },
      annotationItemCount: itemCount,
      items: notes.map((note, index) => ({
        references: referencesByNote[index].map((entry) => ({
          itemNumber: entry.itemNumber,
          label: entry.label,
          role: entry.role,
          path: entry.path,
          groupId: entry.groupId,
          rect: entry.rect,
          screenshotId: entry.screenshotId,
          screenshotLabel: entry.screenshotLabel,
          movePair: entry.movePair || null,
          ...(entry.grids?.length ? { grids: entry.grids } : {})
        })),
        number: index + 1,
        id: note.id,
        instruction: note.comment,
        generalComment: note.generalComment || null,
        ...(note.review?{review:note.review}:{}),...(note.importedReviews?{importedReviews:note.importedReviews}:{}),
        reviewEvidence:(note.reviewEvidence||[]).map((shot,evidenceIndex)=>({id:shot.id,name:shot.name||'',title:shot.pageTitle||'',width:shot.width,height:shot.height,imageRole:shot.imageRole||'captured',path:evidencePath(index,evidenceIndex)})),
        comments:
          Array.isArray(note.comments) && note.comments.length
            ? note.comments.map((comment) => ({
                number: comment.number,
                text: comment.text,
                instruction: itemInstruction(note, comment),
                groupId: comment.groupId,
                boxCount: comment.boxCount,
                type: comment.type || "region",
                options: comment.options || null,
                move: comment.move || null
              }))
            : null,
        annotations: Array.isArray(note.annotations) ? note.annotations : [],
        screenFlows:(note.comments||[]).filter(comment=>comment.type==='navigate').map(comment=>({groupId:comment.groupId,sourceScreenshotIds:[...new Set((note.annotations||[]).filter(shape=>shape.groupId===comment.groupId).map(shape=>shape.screenshotId))],destinationScreenshotId:comment.options.destinationScreenshotId})),
        screenshots: noteScreenshots(note).map((shot, shotIndex) => ({
          id: shot.id, number: shotIndex + 1, title: shot.pageTitle,
          ...(shot.name?{name:shot.name}:{}),...(shot.imageRole?{imageRole:shot.imageRole}:{}),...(shot.sourceScreenshotId?{sourceScreenshotId:shot.sourceScreenshotId}:{}),
          ...(shot.sourceImageHash?{sourceImageHash:shot.sourceImageHash}:{}),...(shot.derivedType?{derivedType:shot.derivedType}:{}),
          url: shot.url, capturedAt: shot.capturedAt,
          width: shot.width, height: shot.height,
          ...(shot.referenceDisplay ? { referenceDisplay: shot.referenceDisplay } : {}),
          screenshot: `screenshots/${imageFilename(index, shotIndex)}`,
          original: `originals/${imageFilename(index, shotIndex)}`,
          base:`bases/${imageFilename(index,shotIndex)}`
        })),
        page: {
          title: note.pageTitle,
          url: note.url
        },
        capture: {
          capturedAt: note.capturedAt,
          viewport: note.viewport,
          scroll: note.scroll,
          devicePixelRatio: note.devicePixelRatio
        },
        screenshot: `screenshots/${imageFilename(index)}`,
        original: `originals/${imageFilename(index)}`
      }))
    },
    null,
    2
  );
}

export function reviewSummary(list, notesOrCount, filePath) {
  filePath = archiveName(filePath);
  const notes = Array.isArray(notesOrCount) ? notesOrCount : [];
  const referencesByNote = referencesForNotes(notes);
  let number = 0;
  const lines = [];
  notes.forEach((note, index) => {
    const entries = referencesByNote[index];
    if (!entries.length) {
      lines.push([
        'Item ' + (++number) + ' - ' + (note.comment || note.generalComment || 'Review this screenshot.'),
        ...noteScreenshots(note).map((shot, i) =>
          '  screenshot: "' + filePath + '" → "screenshots/' + imageFilename(index, i) + '" (' + shotLabel(note, shot.id) + ')')
      ].join("\n"));
      return;
    }
    for (const entry of entries) {
      if (entry.itemNumber !== number) {
        number = entry.itemNumber;
        const context = entry === entries[0] && note.generalComment ? note.generalComment + '\n' : '';
        lines.push('Item ' + number + ' - ' + context + (entry.commentText || "Review the marked area."));
      }
      lines[lines.length - 1] += '\n  ' + referenceLabel(entry) + ': "' + filePath + '" → "' + entry.path + '" (' + entry.screenshotLabel + ')';
    }
  });
  return lines.join("\n\n");
}

function archiveSubject(list, notes) {
  if (list.name.toLowerCase() !== "general") return safeFilename(list.name);
  const urls = [...new Set(notes.flatMap(note => noteScreenshots(note).map(shot => shot.url || note.url)).filter(Boolean))];
  if (urls.length !== 1) return safeFilename(list.name);
  try {
    const url = new URL(urls[0]);
    return safeFilename(url.pathname.split("/").filter(Boolean).pop() || list.name);
  } catch { return safeFilename(list.name); }
}

export async function buildListArchive(list, notes) {
  notes = sharedNotes(notes);
  const referencesByNote = referencesForNotes(notes);
  const archive = new ZipArchive();
  await archive.add("START-HERE.md", createStartHere(list, annotationItemCount(notes) || notes.length));
  await archive.add("annotations.md", createAnnotationsMarkdown(list, notes));
  await archive.add("manifest.json", createStructuredManifest(list, notes));

  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    const shots = noteScreenshots(note);
    for (let shotIndex = 0; shotIndex < shots.length; shotIndex += 1) {
      const shot = shots[shotIndex];
      const filename = imageFilename(index, shotIndex);
      const caption = note.comments?.length
        ? [note.generalComment, ...note.comments.map(comment => `${comment.number}. ${itemInstruction(note, comment)}`)].filter(Boolean).join("\n\n")
        : note.comment;
      const annotatedWithFooter = await createSelfContainedImage({ ...note, comment: caption, annotatedBlob: shot.annotatedBlob }, index, notes.length);
      await archive.add(`screenshots/${filename}`, annotatedWithFooter, new Date(shot.capturedAt));
      await archive.add(`originals/${filename}`, shot.originalBlob, new Date(shot.capturedAt));
      await archive.add(`bases/${filename}`,shot.croppedBaseBlob||shot.baseBlob||shot.originalBlob,new Date(shot.capturedAt));
    }
    for (const entry of referencesByNote[index]) {
      await archive.add(entry.path, await createFocusedReference(note, entry), new Date(note.capturedAt));
    }
    for(const [evidenceIndex,shot]of (note.reviewEvidence||[]).entries())await archive.add(evidencePath(index,evidenceIndex),await evidenceBlob(shot),new Date(note.capturedAt));
  }

  return {
    blob: archive.build(),
    filename: `Annotator Desk/${archiveSubject(list, notes)}-${localArchiveStamp()}.zip`
  };
}

// Both editor and library use one list snapshot for all three steps.
export async function exportList(list, notes, copySummary) {
  if (!notes.length) throw new Error("This list is empty.");
  const archive = await buildListArchive(list, notes);
  const filePath = await downloadArchive(archive.blob, archive.filename);
  if (!filePath) throw new Error("Export canceled. List kept.");
  if (!copySummary) return filePath;
  // A managed download may return an opaque identifier instead of a display name.
  const label = /\.zip$/i.test(archiveName(filePath)) ? filePath : archive.filename;
  try { await copySummary(reviewSummary(list, notes, label)); }
  catch { throw new Error("ZIP saved. Clipboard unavailable. List kept."); }
  if (!await clearSessionNotes(list.id, notes)) {
    throw new Error("ZIP saved and summary copied. List changed during export, so all current items were kept.");
  }
  return filePath;
}

function waitForDownload(downloadId) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, filename) => {
      if (settled) return;
      settled = true;
      chrome.downloads.onChanged.removeListener(listener);
      if (error) reject(error);
      else resolve(filename);
    };
    const check = async () => {
      try {
        const [item] = await chrome.downloads.search({ id: downloadId });
        if (!item || item.error || item.state === "interrupted") {
          finish(new Error(item?.error || "Download interrupted. List kept."));
        } else if (item.state === "complete") {
          if (item.filename) finish(null, item.filename);
          else finish(new Error("Chrome did not return the saved file path."));
        }
      } catch (error) { finish(error); }
    };
    const listener = delta => {
      if (delta.id !== downloadId) return;
      if (delta.error || delta.state?.current === "interrupted") {
        finish(new Error(delta.error?.current || "Download interrupted. List kept."));
      } else if (delta.state?.current === "complete") void check();
    };
    chrome.downloads.onChanged.addListener(listener);
    void check();
  });
}

export async function downloadArchive(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    const downloadId = await chrome.downloads.download({
      url,
      filename,
      conflictAction: "uniquify",
      saveAs: false
    });
    return await waitForDownload(downloadId);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
